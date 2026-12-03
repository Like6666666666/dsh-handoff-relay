/**
 * 编排层：把「采集 → 检查点 → 导出接力包 → 另一个 AI 续作 → 导入合并」
 * 串成一组方法。DSH 工具（tools.js）和独立 CLI（relay.mjs）都只调这一层，
 * 保证两边行为完全一致。
 *
 * @module dsh-handoff-relay/service
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanProject } from './capture.js'
import {
  applyCapture,
  authorLabel,
  clip,
  IDEA_KINDS,
  extractPriority,
  ITEM_STATUSES,
  mergePackage,
  nowIso,
  packageFromDoc,
  PHASE_LABELS,
  PRIORITIES,
  PROGRESS_STATES,
  slugify,
  str,
  summaryOf,
  validatePackage
} from './model.js'
import {
  parsePackageText,
  renderBrief,
  renderPackageMarkdown,
  renderReceiptPrompt,
  summaryLine,
  TARGET_LABELS,
  TARGETS,
  upsertManagedBlock
} from './render.js'
import {
  initRelay,
  listPackages,
  projectName,
  readDoc,
  readPackageText,
  RelayError,
  relayPaths,
  saveDoc,
  withLock,
  writePackageFiles
} from './store.js'

/** 托管区块能写入的目标文件。 */
export const DOC_TARGETS = {
  agents: 'AGENTS.md',
  claude: 'CLAUDE.md',
  cursor: '.cursor/rules/relay.mdc',
  copilot: '.github/copilot-instructions.md',
  gemini: 'GEMINI.md'
}

const PORTABLE_FILES = ['relay.mjs', 'lib/model.js', 'lib/store.js', 'lib/capture.js', 'lib/render.js', 'lib/service.js']

export class RelayService {
  /**
   * @param {{root: string, dirName?: string, logger?: object, config?: object}} options
   */
  constructor(options = {}) {
    this.root = resolve(str(options.root) || process.cwd())
    this.dirName = str(options.dirName) || '.relay'
    this.logger = options.logger ?? null
    this.config = options.config ?? {}
    this.paths = relayPaths(this.root, this.dirName)
  }

  /** 把插件包里的 CLI 复制进项目，让没有 DSH 的外部 AI 也能直接跑。 */
  installTools(force = false) {
    const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const target = join(this.paths.dir, 'tools')
    const written = []
    for (const relative of PORTABLE_FILES) {
      const source = join(packageRoot, relative)
      const destination = join(target, relative)
      try {
        if (!existsSync(source)) continue
        const sourceText = readFileSync(source, 'utf8')
        if (!force && existsSync(destination) && readFileSync(destination, 'utf8') === sourceText) continue
        mkdirSync(dirname(destination), { recursive: true })
        writeFileSync(destination, sourceText, 'utf8')
        written.push(destination)
      } catch (error) {
        this.logger?.warn?.(`install relay tools failed for ${relative}:`, error)
      }
    }
    return { dir: target, files: written }
  }

  /** 读档案；不存在则建立。 */
  ensure() {
    if (!existsSync(this.paths.dir)) {
      const { doc } = initRelay(this.paths, { name: projectName(this.root) })
      this.installTools()
      return { doc, created: true }
    }
    let doc = readDoc(this.paths)
    if (doc === null) {
      const created = initRelay(this.paths, { name: projectName(this.root) })
      doc = created.doc
    }
    if (!existsSync(join(this.paths.dir, 'tools', 'relay.mjs'))) this.installTools()
    return { doc, created: false }
  }

  save(doc) {
    return saveDoc(this.paths, doc)
  }

  /** 采集现场（只读），供状态与导出使用。 */
  scan(options = {}) {
    try {
      return scanProject(this.root, options)
    } catch (error) {
      this.logger?.warn?.('scan project failed:', error)
      return { project: { name: projectName(this.root), root: this.root }, git: null, changedFiles: [], commands: {}, deps: [], topLevel: [] }
    }
  }

  /** 状态概览：文本 + 结构化数据。 */
  status() {
    const { doc, created } = this.ensure()
    const summary = summaryOf(doc)
    const cli = `node ${join(this.dirName, 'tools', 'relay.mjs')}`
    const packages = listPackages(this.paths, 5)
    const lines = []
    lines.push(
      created
        ? `首次使用：已在 ${this.paths.dir} 建立接力档案。`
        : `接力档案：${this.paths.state}（第 ${doc.sequence} 次采集，最近更新 ${doc.updatedAt}）`
    )
    lines.push(`阶段：${PHASE_LABELS[doc.phase] ?? doc.phase}${doc.goal === '' ? '（尚未填写目标）' : ` · 目标：${clip(doc.goal, 100)}`}`)
    lines.push(summaryLine(summary))
    const open = (doc.state.next ?? []).filter((item) => item.status === 'open' || item.status === 'doing')
    if (open.length > 0) {
      lines.push('下一步：')
      for (const item of open.slice(0, 5)) lines.push(`  - ${item.id}（${item.priority}）${clip(item.text, 90)}${str(item.acceptance) ? ` — 验收：${clip(item.acceptance, 60)}` : ''}`)
    }
    const ideas = (doc.state.ideas ?? []).filter((item) => item.status === 'open' && (item.priority === 'P0' || item.priority === 'P1'))
    if (ideas.length > 0) {
      lines.push(`高优先想法/风险：${ideas.slice(0, 5).map((item) => `${item.id} ${clip(item.text, 40)}`).join('；')}`)
    }
    if ((doc.state.questions ?? []).some((item) => item.status === 'open')) {
      lines.push(`未决问题：${doc.state.questions.filter((item) => item.status === 'open').length} 条（需要人拍板）`)
    }
    if (doc.lastExport !== null) {
      lines.push(`最近导出：第 ${doc.lastExport.seq} 次 → ${TARGET_LABELS[doc.lastExport.to] ?? doc.lastExport.to}（${doc.lastExport.at}）${doc.lastExport.path ? `\n  ${doc.lastExport.path}` : ''}`)
    }
    if (doc.lastImport !== null) {
      lines.push(`最近导入：${doc.lastImport.pkgId ?? '(无 id)'}，新增 ${doc.lastImport.added}、更新 ${doc.lastImport.updated}、冲突 ${doc.lastImport.conflicts}（${doc.lastImport.at}）`)
    }
    if (packages.length > 0) lines.push(`历史接力包：${packages.length} 个，最新 ${packages[packages.length - 1].name}`)
    lines.push(`外部 AI 可用：${cli} status（无需安装 DSH）`)
    const scan = this.scan({ includeDiff: false })
    if (scan.git !== null && scan.git !== undefined) {
      lines.push(`当前 git：${scan.git.branch}@${scan.git.head}${scan.git.dirtyCount > 0 ? ` · ${scan.git.dirtyCount} 个未提交文件` : ' · 工作区干净'}`)
    }
    return { ok: true, text: lines.join('\n'), doc, summary, paths: this.paths, cli, packages }
  }

  /** 记录检查点（增量合并 + 快照）。 */
  capture(input = {}, options = {}) {
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const at = nowIso(options.at)
      const scan = this.scan({ includeDiff: false })
      const merged = { ...input }
      if (!isFilled(merged.commands) && isFilled(scan.commands)) merged.commands = scan.commands
      if (!Array.isArray(merged.deps) || merged.deps.length === 0) {
        merged.deps = scan.deps ?? []
      }
      if (str(merged.goal) === '') merged.goal = doc.goal
      const result = applyCapture(doc, merged, { at, author: options.author, title: input.title })
      result.doc.project.name = str(result.doc.project.name) || scan.project?.name || projectName(this.root)
      result.doc.project.root = this.root
      if (scan.git !== null && scan.git !== undefined) {
        result.snapshot.git = {
          branch: scan.git.branch,
          head: scan.git.head,
          commits: scan.git.commits,
          dirtyCount: scan.git.dirtyCount,
          dirtyFiles: scan.git.dirtyFiles.map((file) => file.path).slice(0, 40)
        }
      }
      this.save(result.doc)
      const lines = [
        `已记录检查点 ${result.snapshot.id}（第 ${result.seq} 次采集）`,
        `阶段：${PHASE_LABELS[result.doc.phase] ?? result.doc.phase} · ${summaryLine(summaryOf(result.doc))}`
      ]
      if (result.changed.length > 0) {
        lines.push('本次变化：')
        for (const change of result.changed.slice(0, 20)) lines.push(`  - ${change}`)
        if (result.changed.length > 20) lines.push(`  - …另有 ${result.changed.length - 20} 条`)
      } else {
        lines.push('（没有新增内容，但快照已记录，可用于之后对比）')
      }
      if (result.doc.snapshots.length > 1) {
        const previous = result.doc.snapshots[result.doc.snapshots.length - 2]
        if (previous.git !== null && previous.git !== undefined && result.snapshot.git !== null && result.snapshot.git !== undefined && previous.git.head !== result.snapshot.git.head) {
          lines.push(`git 变化：${previous.git.head} → ${result.snapshot.git.head}`)
        }
      }
      return { ok: true, text: lines.join('\n'), doc: result.doc, seq: result.seq, snapshot: result.snapshot, changed: result.changed }
    })
  }

  /**
   * 生成接力包与续作指令。
   * @param {{to?: string, flavor?: 'compact'|'full', includeDiff?: boolean, title?: string, brief?: string, budget?: number}} options
   */
  exportPackage(options = {}) {
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const to = TARGETS.includes(options.to) ? options.to : TARGETS.includes(this.config.defaultTarget) ? this.config.defaultTarget : 'generic'
      const includeDiff = options.includeDiff === true || (options.flavor === 'full' && options.includeDiff !== false)
      const scan = this.scan({ includeDiff, maxDiffBytes: this.config.maxDiffBytes ?? 24_000 })
      const project = {
        ...(scan.project ?? {}),
        name: str(doc.project.name) || projectName(this.root),
        root: this.root
      }
      const from = { tool: 'dsh', agent: str(options.agent), session: str(options.session) }
      const base = packageFromDoc(doc, { to, exportedAt: nowIso(options.at), git: scan.git ?? null, from, project })
      const brief = str(options.brief) || renderBrief(base, { target: to, budget: options.budget ?? this.config.briefBudget ?? 6000 })
      const pkg = { ...base, brief }
      const markdown = renderPackageMarkdown(pkg, { title: options.title, brief })
      const files = writePackageFiles(this.paths, {
        seq: Math.max(1, doc.sequence),
        slug: project.name,
        markdown,
        json: pkg,
        at: pkg.exportedAt
      })
      doc.lastExport = {
        at: pkg.exportedAt,
        seq: pkg.seq,
        to,
        path: files.markdownPath,
        bytes: Buffer.byteLength(markdown, 'utf8')
      }
      doc.updatedAt = pkg.exportedAt
      doc.history = [
        ...doc.history,
        { at: pkg.exportedAt, action: 'export', by: from.agent ? `${from.tool}:${from.agent}` : from.tool, note: `→ ${to} ${files.markdownPath}` }
      ].slice(-500)
      this.save(doc)
      const lines = [
        `接力包已生成（第 ${pkg.seq} 次采集 → ${TARGET_LABELS[to] ?? to}）`,
        `Markdown：${files.markdownPath}`,
        `JSON：    ${files.jsonPath}`,
        `固定入口：${files.latestPath}`,
        `大小：${(Buffer.byteLength(markdown, 'utf8') / 1024).toFixed(1)} KB · 摘要：${summaryLine(pkg.summary)}`,
        '',
        '把 Markdown 里的「§0 续作指令」或整个文件交给下一个 AI 即可。导入时用 relay_import（或 CLI import）合并回档案。'
      ]
      return { ok: true, text: lines.join('\n'), package: pkg, paths: files, markdown, brief, doc }
    })
  }

  /** 导入另一个 AI 交回来的接力包。 */
  importPackage(options = {}) {
    const source = str(options.source)
    if (source === '') throw new RelayError('missing_source', '需要提供接力包内容（文本）或文件路径（source）')
    const text = this.readSource(source)
    let parsed
    try {
      parsed = parsePackageText(text, { at: nowIso(options.at) })
    } catch (error) {
      throw new RelayError('parse_failed', `接力包解析失败：${error.message}`)
    }
    const issues = validatePackage(parsed.pkg)
    const fatal = issues.filter((issue) => !/kind 不是/.test(issue))
    if (fatal.length > 0) {
      throw new RelayError('invalid_package', `接力包不可导入：${fatal.join('；')}（解析方式：${parsed.format}）`)
    }
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const at = nowIso(options.at)
      const merged = mergePackage(doc, parsed.pkg, { at, author: options.author, mode: options.mode === 'replace' ? 'replace' : 'merge' })
      if (options.dryRun === true) {
        return {
          ok: true,
          text: renderImportReport(merged.report, parsed, true),
          report: merged.report,
          doc: merged.doc,
          dryRun: true
        }
      }
      merged.doc.history = [
        ...merged.doc.history,
        { at, action: 'import-note', by: authorLabel(options.author), note: `格式 ${parsed.format}${parsed.warnings.length > 0 ? `；告警：${parsed.warnings.join('；')}` : ''}` }
      ].slice(-500)
      this.save(merged.doc)
      return { ok: true, text: renderImportReport(merged.report, parsed, false), report: merged.report, doc: merged.doc, dryRun: false }
    })
  }

  /**
   * 通用入口：从「任何来源」把进度抢救进档案。
   *
   * 一次调用三件事：
   * 1. 给你一段「回执提示词」——可以原样发给任何 AI（网页版 / 别的电脑 / 已关掉的会话），
   *    让它按固定格式把进度吐出来；
   * 2. 若你手上有原文（text / file），立刻解析并合并（dryRun 可预演）；
   * 3. 若什么都拿不到，从代码现场反推一版最小档案，并标注「推断、未经确认」。
   *
   * @param {{source?: string, text?: string, file?: string, projectName?: string, goal?: string,
   *          from?: string, lang?: 'zh'|'en', infer?: boolean, dryRun?: boolean}} options
   */
  exploit(options = {}) {
    const from = str(options.from)
    const project = str(options.projectName) || str(this.status().doc.project.name) || projectName(this.root)
    const goal = str(options.goal)
    const prompt = renderReceiptPrompt({ project, goal, source: from, lang: options.lang === 'en' ? 'en' : 'zh' })
    const parts = []
    const result = { ok: true, prompt, imported: null, inferred: null, report: null, unparsed: [] }

    const payload = str(options.text) || str(options.file)
    if (payload !== '') {
      const imported = this.importPackage({
        source: payload,
        dryRun: options.dryRun === true,
        author: { tool: str(options.from, 'external'), agent: '' }
      })
      result.imported = { dryRun: imported.dryRun === true, report: imported.report, doc: imported.doc }
      result.report = imported.report
      result.unparsed = imported.doc?.unparsed ?? imported.report?.unparsed ?? []
      parts.push(imported.text)
    }

    if (options.infer === true || (payload === '' && options.infer !== false)) {
      const scan = this.scan({ includeDiff: false })
      const git = scan.git ?? null
      const inferred = []
      if (git !== null && Array.isArray(git.dirtyFiles)) {
        for (const file of git.dirtyFiles.slice(0, 5)) {
          inferred.push(`${file.path}（未提交改动，{来源}改过）`)
        }
      }
      const captureInput = {
        title: `接手：按代码反推（来源：${from || '未知 AI'}）`,
        phase: 'implementing',
        doing: inferred.map((line) => line.replace('{来源}', from || '上一个 AI')),
        constraints: [`以下进度由代码与 git 现场推断，未经 ${from || '原 AI'} 确认`],
        questions: ['哪些功能是「确定做完并有验证」的？（请用户逐条确认）'],
        handoffNote: `本档案由 ${from || '外部 AI'} 的代码现场反推，可信度中；每一步都要先跑验证命令。`
      }
      if (goal !== '') captureInput.goal = goal
      const captured = this.capture(captureInput, { author: { tool: 'dsh', agent: 'infer' } })
      result.inferred = captured.snapshot
      parts.push(captured.text)
    }

    parts.unshift(
      [
        '## 把任意 AI 的进度救回来',
        '',
        '1. 把下面「回执提示词」原样发给那个 AI（任何能对话的地方都行）。',
        '2. 把它的回复整段存成文件，然后：`import --file 汇报.md`（或直接文本 `import`）。',
        '3. 拿不到回复也不要紧：这次已经按代码现场反推了一版，标注了「未经确认」。',
        '',
        '### 回执提示词',
        '',
        '```text',
        prompt,
        '```'
      ].join('\n')
    )

    result.text = parts.join('\n\n')
    return result
  }

  /** 只生成续作指令，不落盘接力包。 */
  brief(options = {}) {
    const { doc } = this.ensure()
    const target = TARGETS.includes(options.target) ? options.target : 'generic'
    const scan = this.scan({ includeDiff: false })
    const pkg = packageFromDoc(doc, {
      to: target,
      exportedAt: nowIso(options.at),
      git: scan.git ?? null,
      project: { ...(scan.project ?? {}), name: str(doc.project.name) || projectName(this.root), root: this.root }
    })
    const text = renderBrief(pkg, { target, budget: options.budget ?? this.config.briefBudget ?? 6000 })
    if (str(options.write) !== '') {
      const written = this.writeDocTarget(str(options.write), { brief: text, mode: 'block' })
      return { ok: true, text: text, brief: text, written, pkg }
    }
    return { ok: true, text, brief: text, pkg }
  }

  /** 一次完成：采集 → 导出 → （可选）写入目标 AI 的规则文件。 */
  handoff(options = {}) {
    const captureInput = pickCaptureFields(options)
    const captured = this.capture(captureInput, { author: options.author })
    const exported = this.exportPackage({ ...options, doc: captured.doc })
    const lines = [captured.text, '', exported.text]
    let written = null
    if (str(options.doc) !== '' && options.doc !== 'none') {
      written = this.writeDocTarget(str(options.doc), { brief: exported.brief, mode: 'block' })
      lines.push('', `已同步续作指令到 ${written.path}（${written.action}）`)
    }
    return { ok: true, text: lines.join('\n'), capture: captured, export: exported, written }
  }

  /** 想法/风险/问题：增删改、采纳为下一步。 */
  idea(options = {}) {
    const action = str(options.action, 'add')
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const at = nowIso(options.at)
      const author = authorLabel(options.author)
      if (action === 'list') {
        const items = (doc.state.ideas ?? []).filter((item) => (options.status ? item.status === options.status : true))
        const lines = items.length === 0 ? ['（没有记录想法）'] : items.map((item) => `- ${item.id} [${item.kind}/${item.priority}/${item.status}] ${item.text}`)
        return { ok: true, text: lines.join('\n'), ideas: items }
      }
      if (action === 'add') {
        const rawText = str(options.text)
        if (rawText === '') throw new RelayError('missing_text', 'idea add 需要 text')
        const parsed = extractPriority(rawText, PRIORITIES.includes(options.priority) ? options.priority : 'P2')
        const key = parsed.text.toLowerCase()
        const item = {
          text: parsed.text,
          kind: IDEA_KINDS.includes(options.kind) ? options.kind : 'idea',
          priority: parsed.priority,
          status: ITEM_STATUSES.includes(options.status) ? options.status : 'open',
          at,
          by: author
        }
        const existing = doc.state.ideas.find((candidate) => candidate.text.toLowerCase() === key)
        if (existing !== undefined) {
          return { ok: true, text: `已存在相同想法 ${existing.id}，未重复添加。`, ideas: doc.state.ideas }
        }
        const withItem = applyCapture(doc, { ideas: [item] }, { at, author: options.author })
        this.save(withItem.doc)
        const created = withItem.doc.state.ideas.find((candidate) => candidate.text.toLowerCase() === key)
        return { ok: true, text: `已记录想法 ${created?.id ?? '?'}（${item.kind}/${item.priority}）：${item.text}`, idea: created, ideas: withItem.doc.state.ideas }
      }
      const target = this.findIdea(doc, str(options.id))
      if (target === null) throw new RelayError('not_found', `找不到想法 ${str(options.id) || '(缺少 id)'}`)
      if (action === 'update') {
        if (str(options.text) !== '') target.text = str(options.text)
        if (IDEA_KINDS.includes(options.kind)) target.kind = options.kind
        if (PRIORITIES.includes(options.priority)) target.priority = options.priority
        if (ITEM_STATUSES.includes(options.status)) target.status = options.status
        target.at = at
        target.by = author
        doc.updatedAt = at
        doc.history = [...doc.history, { at, action: 'idea-update', by: author, note: `${target.id} ${clip(target.text, 60)}` }].slice(-500)
        this.save(doc)
        return { ok: true, text: `已更新 ${target.id}：${target.text}（${target.kind}/${target.priority}/${target.status}）`, idea: target }
      }
      if (action === 'drop') {
        target.status = 'dropped'
        target.at = at
        doc.updatedAt = at
        this.save(doc)
        return { ok: true, text: `已放弃想法 ${target.id}：${target.text}`, idea: target }
      }
      if (action === 'promote') {
        const item = {
          text: str(options.nextText) || target.text,
          acceptance: str(options.acceptance),
          priority: PRIORITIES.includes(options.priority) ? options.priority : target.priority,
          status: 'open',
          at,
          by: author
        }
        const withNext = applyCapture(doc, { next: [item] }, { at, author: options.author })
        const created = withNext.doc.state.next.find((candidate) => candidate.text.toLowerCase() === item.text.toLowerCase())
        const idea = withNext.doc.state.ideas.find((candidate) => candidate.id === target.id)
        if (idea !== undefined) idea.status = 'adopted'
        withNext.doc.updatedAt = at
        this.save(withNext.doc)
        return { ok: true, text: `已把 ${target.id} 提升为下一步 ${created?.id}：${item.text}${item.acceptance ? `（验收：${item.acceptance}）` : ''}`, idea, next: created }
      }
      throw new RelayError('bad_action', `idea 不支持 action=${action}`)
    })
  }

  /** 下一步清单：增删改、完成。 */
  next(options = {}) {
    const action = str(options.action, 'list')
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const at = nowIso(options.at)
      const author = authorLabel(options.author)
      const order = { P0: 0, P1: 1, P2: 2, P3: 3 }
      if (action === 'list') {
        const items = [...(doc.state.next ?? [])].sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9))
        const lines = items.length === 0 ? ['（没有登记的下一步）'] : items.map((item) => `- ${item.id} [${item.priority}/${item.status}] ${item.text}${str(item.acceptance) ? `\n    验收：${item.acceptance}` : ''}`)
        return { ok: true, text: lines.join('\n'), next: items }
      }
      if (action === 'add') {
        const rawText = str(options.text)
        if (rawText === '') throw new RelayError('missing_text', 'next add 需要 text')
        const parsed = extractPriority(rawText, PRIORITIES.includes(options.priority) ? options.priority : 'P1')
        const key = parsed.text.toLowerCase()
        const item = {
          text: parsed.text,
          acceptance: str(options.acceptance),
          priority: parsed.priority,
          status: 'open',
          at,
          by: author
        }
        const existing = doc.state.next.find((candidate) => candidate.text.toLowerCase() === key)
        if (existing !== undefined) {
          return { ok: true, text: `已存在相同下一步 ${existing.id}，未重复添加。`, next: existing }
        }
        const merged = applyCapture(doc, { next: [item] }, { at, author: options.author })
        this.save(merged.doc)
        const created = merged.doc.state.next.find((candidate) => candidate.text.toLowerCase() === key)
        return { ok: true, text: `已添加下一步 ${created?.id ?? '?'}（${item.priority}）：${item.text}`, next: created }
      }
      const target = (doc.state.next ?? []).find((item) => item.id === str(options.id)) ?? null
      if (target === null) throw new RelayError('not_found', `找不到下一步 ${str(options.id) || '(缺少 id)'}`)
      if (action === 'update') {
        if (str(options.text) !== '') target.text = str(options.text)
        if (str(options.acceptance) !== '') target.acceptance = str(options.acceptance)
        if (PRIORITIES.includes(options.priority)) target.priority = options.priority
        if (ITEM_STATUSES.includes(options.status)) target.status = options.status
        target.at = at
        target.by = author
      } else if (action === 'complete') {
        target.status = 'done'
        target.at = at
        target.by = author
        doc.state.progress.push({
          id: nextProgressId(doc.state.progress),
          state: 'done',
          text: target.text,
          evidence: str(options.evidence) || `完成下一步 ${target.id}`,
          at,
          by: author
        })
      } else if (action === 'drop') {
        target.status = 'dropped'
        target.at = at
      } else {
        throw new RelayError('bad_action', `next 不支持 action=${action}`)
      }
      doc.updatedAt = at
      doc.history = [...doc.history, { at, action: `next-${action}`, by: author, note: `${target.id} ${clip(target.text, 60)}` }].slice(-500)
      this.save(doc)
      return { ok: true, text: `下一步 ${target.id} → ${target.status}：${target.text}`, next: target, doc }
    })
  }

  /** 记录架构决策。 */
  decide(options = {}) {
    return withLock(this.paths, () => {
      const { doc } = this.ensure()
      const at = nowIso(options.at)
      const author = authorLabel(options.author)
      const decision = str(options.decision)
      if (decision === '') throw new RelayError('missing_decision', 'decide 需要 decision（决定了什么）')
      const entry = {
        title: str(options.title) || clip(decision, 40),
        decision,
        why: str(options.why),
        alternatives: str(options.alternatives),
        consequences: str(options.consequences)
      }
      const merged = applyCapture(doc, { decisions: [entry] }, { at, author: options.author })
      this.save(merged.doc)
      const created = merged.doc.state.decisions[merged.doc.state.decisions.length - 1]
      return {
        ok: true,
        text: `已记录决策 ${created.id}：${created.title}${str(created.why) ? `（理由：${created.why}）` : ''}`,
        decision: created,
        doc: merged.doc
      }
    })
  }

  /** 历史与检索。 */
  log(options = {}) {
    const { doc } = this.ensure()
    const action = str(options.action, 'timeline')
    const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(100, options.limit)) : 12
    if (action === 'show') {
      const wanted = str(options.id)
      const snapshot = (doc.snapshots ?? []).find((item) => item.id === wanted || String(item.seq) === wanted)
      if (snapshot === undefined) throw new RelayError('not_found', `找不到检查点 ${wanted}`)
      return { ok: true, text: JSON.stringify(snapshot, null, 2), snapshot }
    }
    if (action === 'search') {
      const query = str(options.query).toLowerCase()
      if (query === '') throw new RelayError('missing_query', 'search 需要 query')
      const hits = []
      const collections = [
        ['进度', doc.state.progress, 'text'],
        ['决策', doc.state.decisions, 'decision'],
        ['想法', doc.state.ideas, 'text'],
        ['问题', doc.state.questions, 'text'],
        ['下一步', doc.state.next, 'text']
      ]
      for (const [label, items, field] of collections) {
        for (const item of items) {
          if (String(item[field]).toLowerCase().includes(query)) hits.push(`${label} ${item.id}：${clip(item[field], 120)}`)
        }
      }
      return { ok: true, text: hits.length === 0 ? `没有匹配「${query}」的记录` : hits.slice(0, 50).join('\n'), hits }
    }
    const lines = []
    lines.push(`归档：第 ${doc.sequence} 次采集 · 更新于 ${doc.updatedAt}`)
    const snapshots = (doc.snapshots ?? []).slice(-limit)
    if (snapshots.length > 0) {
      lines.push('检查点：')
      for (const item of snapshots) {
        const git = item.git !== null && item.git !== undefined && item.git.head ? ` · ${item.git.head}` : ''
        lines.push(`  ${item.id} ${item.at} ${item.by}${git} — ${item.title}（${summaryLine(item.summary ?? {})}）`)
      }
    }
    const history = (doc.history ?? []).slice(-limit)
    if (history.length > 0) {
      lines.push('操作流：')
      for (const item of history) lines.push(`  ${item.at} ${item.action} ${item.by} — ${item.note}`)
    }
    return { ok: true, text: lines.join('\n'), snapshots, history }
  }

  /**
   * 把续作指令写进目标 AI 的规则文件（幂等，托管区块）。
   * @param {string} target DOC_TARGETS 的键或显式路径
   * @param {{brief?: string, remove?: boolean, mode?: 'block'|'plain'}} options
   */
  writeDocTarget(target, options = {}) {
    const key = str(target)
    const relative = DOC_TARGETS[key] ?? key
    if (relative === '') throw new RelayError('missing_target', `需要目标文件：${Object.keys(DOC_TARGETS).join('、')} 或一个相对路径`)
    const path = isAbsolute(relative) ? relative : join(this.root, relative)
    const exists = existsSync(path)
    const existing = exists ? readFileSync(path, 'utf8') : ''
    if (options.remove === true) {
      const withoutBlock = existing.replace(/<!-- dsh-relay:begin -->[\s\S]*?<!-- dsh-relay:end -->/, '').replace(/\n{3,}/g, '\n\n').trim()
      if (withoutBlock === '') {
        if (exists) unlinkSync(path)
        return { path, action: 'removed', target: key }
      }
      writeFileSync(path, `${withoutBlock}\n`, 'utf8')
      return { path, action: 'block-removed', target: key }
    }
    let brief = str(options.brief)
    if (brief === '') {
      brief = this.brief({ target: key === 'cursor' ? 'cursor' : key === 'claude' ? 'claude-code' : 'generic' }).brief
    }
    const frontmatter = relative.endsWith('.mdc') && !existing.startsWith('---')
      ? '---\ndescription: 项目接力上下文（由 dsh-handoff-relay 维护）\nalwaysApply: true\n---\n\n'
      : ''
    const body = existing.startsWith('---') || frontmatter === '' ? existing : `${frontmatter}${existing}`
    const next = upsertManagedBlock(body, brief, { label: 'dsh-handoff-relay' })
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, next, 'utf8')
    return { path, action: exists ? 'updated' : 'created', target: key }
  }

  readSource(source) {
    const looksLikePath = !source.includes('\n') && source.length <= 500
    if (looksLikePath) {
      const candidates = [resolve(this.root, source), join(this.paths.packages, source), join(this.paths.dir, source)]
      for (const candidate of candidates) {
        try {
          if (existsSync(candidate) && statSync(candidate).isFile()) return readFileSync(candidate, 'utf8')
        } catch {
          // 继续尝试下一个候选路径。
        }
      }
    }
    return source
  }

  findIdea(doc, id) {
    return (doc.state.ideas ?? []).find((item) => item.id === id) ?? null
  }

  /** 给 CLI/工具用：历史接力包列表。 */
  packages(limit = 20) {
    return listPackages(this.paths, limit)
  }

  /** 读取某个历史接力包。 */
  readPackage(nameOrPath) {
    return readPackageText(this.paths, nameOrPath)
  }
}

function renderImportReport(report, parsed, dryRun) {
  const lines = [
    `${dryRun ? '（预演，未写入）' : ''}导入完成：格式 ${parsed.format}${parsed.pkg?.id ? ` · 包 ${parsed.pkg.id}` : ''}`,
    `新增 ${report.added.length} · 更新 ${report.updated.length} · 冲突 ${report.conflicts.length} · 跳过 ${report.skipped.length}`
  ]
  for (const section of [
    ['新增', report.added],
    ['更新', report.updated],
    ['冲突', report.conflicts],
    ['跳过', report.skipped]
  ]) {
    const [label, items] = section
    if (items.length === 0) continue
    lines.push(`${label}：`)
    for (const item of items.slice(0, 12)) lines.push(`  - ${item}`)
    if (items.length > 12) lines.push(`  - …另有 ${items.length - 12} 条`)
  }
  const unparsed = Array.isArray(parsed.pkg?.unparsed) ? parsed.pkg.unparsed : []
  if (unparsed.length > 0) {
    lines.push(`未能自动归类（${unparsed.length} 行，未写入档案，请核对是否有重要内容）：`)
    for (const line of unparsed.slice(0, 8)) lines.push(`  ? ${line}`)
    if (unparsed.length > 8) lines.push(`  ? …另有 ${unparsed.length - 8} 行`)
    lines.push('  如果有重要的：relay_capture 补 1-3 条即可；不重要的可以忽略。')
  }
  if (parsed.warnings.length > 0) {
    lines.push('告警：')
    for (const warning of parsed.warnings) lines.push(`  - ${warning}`)
  }
  lines.push('', '下一步：用 relay_status 看合并后的档案，或用 relay_brief 生成给下一个 AI 的指令。')
  return lines.join('\n')
}

function isFilled(value) {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

function nextProgressId(progress) {
  let max = 0
  for (const item of progress) {
    const match = /^p(\d+)$/.exec(String(item.id ?? ''))
    if (match !== null) max = Math.max(max, Number(match[1]))
  }
  return `p${max + 1}`
}

const CAPTURE_FIELDS = [
  'title', 'goal', 'phase', 'handoffNote',
  'done', 'doing', 'todo', 'blocked',
  'decisions', 'ideas', 'risks', 'questions', 'next',
  'constraints', 'files', 'commands', 'deps'
]

export function pickCaptureFields(input = {}) {
  const output = {}
  for (const field of CAPTURE_FIELDS) {
    if (input[field] !== undefined) output[field] = input[field]
  }
  return output
}

export { PROGRESS_STATES, slugify }
