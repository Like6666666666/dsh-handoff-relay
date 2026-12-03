/**
 * 渲染与反解析：接力包 Markdown、给下一个 AI 的「续作指令」、托管区块。
 *
 * 设计目标是"双读写"：人看着舒服，机器读回来不丢信息。因此正文按固定章节
 * 组织，末尾附一段 JSON 机读区；没有 JSON 区时，正文也能被启发式解析回来。
 *
 * @module dsh-handoff-relay/render
 */

import { clip, extractPriority, KIND_LABELS, PHASE_LABELS, STATUS_LABELS, STATE_LABELS, norm, str } from './model.js'

/** 支持的接收方。 */
/**
 * 接收方工具。前几个是能读仓库的「本地 Agent」，后几个是只有对话窗口的「网页助手」；
 * `generic` / `web` 用于任何没列出来的工具（含自建、内网、新出的），不需要为本工具改代码。
 */
export const TARGETS = [
  'generic', 'web',
  'claude-code', 'cursor', 'codex', 'windsurf', 'copilot', 'trae', 'kiro', 'cline', 'gemini-cli',
  'chatgpt', 'doubao'
]

export const TARGET_LABELS = {
  generic: '通用 AI',
  web: '网页版助手（无仓库权限）',
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex CLI',
  windsurf: 'Windsurf',
  copilot: 'GitHub Copilot',
  trae: 'Trae',
  kiro: 'Kiro',
  cline: 'Cline',
  'gemini-cli': 'Gemini CLI',
  chatgpt: 'ChatGPT 网页版',
  doubao: '豆包'
}

/** 不能读写仓库、只能靠粘贴的接收方：续作指令要写成「请用户贴代码」的口吻。 */
const WEB_TARGETS = new Set(['web', 'chatgpt', 'doubao'])

const JSON_BEGIN = '<!-- relay:json:begin -->'
const JSON_END = '<!-- relay:json:end -->'
const BLOCK_BEGIN = '<!-- dsh-relay:begin -->'
const BLOCK_END = '<!-- dsh-relay:end -->'

const singleLine = (value) => String(value ?? '').replace(/\s*\n\s*/g, ' ⏎ ').trim()
const cell = (value) => singleLine(value).replace(/\|/g, '\\|')
const code = (value) => `\`${String(value ?? '').replace(/`/g, 'ˋ')}\``
const restoreNewline = (value) => String(value ?? '').replace(/\s*⏎\s*/g, '\n').trim()

function awareness(pkg) {
  const git = pkg.git
  const bits = []
  if (git?.branch) bits.push(`分支 \`${git.branch}\``)
  if (git?.head) bits.push(`HEAD \`${git.head}\``)
  if (typeof git?.dirtyCount === 'number') bits.push(`未提交改动 ${git.dirtyCount} 个文件`)
  return bits.join(' · ')
}

function countOpen(collection, statuses = ['open', 'doing']) {
  return (collection ?? []).filter((item) => statuses.includes(item.status)).length
}

/**
 * 渲染完整接力包 Markdown。
 * @param {object} pkg packageFromDoc() 的结果
 * @param {{title?: string, brief?: string}} options
 */
export function renderPackageMarkdown(pkg, options = {}) {
  const seq = String(pkg.seq ?? 0).padStart(3, '0')
  const projectName = pkg.project?.name ?? 'project'
  const title = str(options.title) || `接力包 · ${projectName} · #${seq}`
  const lines = []
  lines.push(`# ${title}`)
  lines.push('')
  lines.push(
    `> 生成：${pkg.exportedAt} · 来自：${pkg.from?.tool ?? 'unknown'}${pkg.from?.agent ? `/${pkg.from.agent}` : ''} · 目标：${TARGET_LABELS[pkg.to] ?? pkg.to}`
  )
  lines.push(`> 读法：先看 §0 续作指令，再看 §5 下一步，最后按 §10 的叮嘱动手。JSON 机读区在文末，可整包导入。`)
  lines.push('')

  lines.push('## 0. 续作指令')
  lines.push('')
  // 续作指令自带标题层级；放进 §0 时统一降为三级，避免把包体的章节结构顶乱。
  const briefBody = (str(options.brief) || str(pkg.brief) || '（未生成，按本文档其余章节继续即可。）')
    .trim()
    .replace(/^#{1,6}\s+/gm, '### ')
  lines.push(briefBody)
  lines.push('')

  lines.push('## 1. 项目与目标')
  lines.push('')
  lines.push(`- 项目：**${projectName}**${pkg.project?.root ? `（\`${pkg.project.root}\`）` : ''}`)
  lines.push(`- 阶段：${PHASE_LABELS[pkg.phase] ?? pkg.phase}（\`${pkg.phase}\`）`)
  if (pkg.summary?.sequence !== undefined) lines.push(`- 检查点：第 ${pkg.summary.sequence} 次采集`)
  const where = awareness(pkg)
  if (where !== '') lines.push(`- 现场：${where}`)
  if (Array.isArray(pkg.project?.languages) && pkg.project.languages.length > 0) {
    lines.push(`- 语言：${pkg.project.languages.map((item) => `${item.language}（${item.files}）`).join('、')}`)
  }
  if (str(pkg.goal) !== '') {
    lines.push(`- 目标：${singleLine(pkg.goal)}`)
  }
  lines.push('')

  const progress = pkg.progress ?? []
  const groups = [
    ['done', '2.1 已完成'],
    ['doing', '2.2 进行中'],
    ['todo', '2.3 待办'],
    ['blocked', '2.4 阻塞']
  ]
  lines.push('## 2. 进度')
  lines.push('')
  if (progress.length === 0) {
    lines.push('（还没有记录进度）')
    lines.push('')
  }
  for (const [state, heading] of groups) {
    const items = progress.filter((item) => item.state === state)
    if (items.length === 0) continue
    lines.push(`### ${heading}（${items.length}）`)
    lines.push('')
    for (const item of items.slice(0, 30)) {
      const marker = state === 'done' ? 'x' : state === 'doing' ? '~' : state === 'blocked' ? '!' : ' '
      const evidence = str(item.evidence) !== '' ? ` — 证据：${singleLine(item.evidence)}` : ''
      lines.push(`- [${marker}] ${singleLine(item.text)}${evidence}`)
    }
    if (items.length > 30) lines.push(`- …另有 ${items.length - 30} 条，见 JSON 机读区`)
    lines.push('')
  }

  const decisions = pkg.decisions ?? []
  if (decisions.length > 0) {
    lines.push('## 3. 关键决策')
    lines.push('')
    for (const item of decisions.slice(0, 20)) {
      const parts = [`**${item.id ?? 'd?'} ${singleLine(item.title)}**`, `决定：${singleLine(item.decision)}`]
      if (str(item.why) !== '') parts.push(`理由：${singleLine(item.why)}`)
      if (str(item.alternatives) !== '') parts.push(`备选：${singleLine(item.alternatives)}`)
      if (str(item.consequences) !== '') parts.push(`代价：${singleLine(item.consequences)}`)
      lines.push(`- ${parts.join('｜')}`)
    }
    if (decisions.length > 20) lines.push(`- …另有 ${decisions.length - 20} 条，见 JSON 机读区`)
    lines.push('')
  }

  const ideas = (pkg.ideas ?? []).filter((item) => item.status !== 'dropped')
  const questions = (pkg.questions ?? []).filter((item) => item.status === 'open')
  if (ideas.length > 0 || questions.length > 0) {
    lines.push('## 4. 想法、风险与未决问题')
    lines.push('')
    lines.push('| 编号 | 类型 | 优先级 | 状态 | 内容 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const item of ideas.slice(0, 40)) {
      lines.push(`| ${item.id ?? 'i?'} | ${KIND_LABELS[item.kind] ?? item.kind} | ${item.priority ?? 'P2'} | ${STATUS_LABELS[item.status] ?? item.status} | ${cell(item.text)} |`)
    }
    for (const item of questions.slice(0, 20)) {
      lines.push(`| ${item.id ?? 'q?'} | 未决问题 | P1 | ${STATUS_LABELS[item.status] ?? item.status} | ${cell(item.text)}（问：${cell(item.owner)}） |`)
    }
    if (ideas.length > 40 || questions.length > 20) lines.push('', '（超出展示上限的条目见 JSON 机读区）')
    lines.push('')
  }

  const next = (pkg.next ?? []).filter((item) => item.status === 'open' || item.status === 'doing')
  lines.push('## 5. 下一步（按优先级）')
  lines.push('')
  if (next.length === 0) {
    lines.push('（没有登记的下一步：请先向用户确认目标，再补一轮 relay_capture）')
    lines.push('')
  } else {
    const order = { P0: 0, P1: 1, P2: 2, P3: 3 }
    const sorted = [...next].sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9))
    for (const item of sorted.slice(0, 12)) {
      lines.push(`- [ ] **${item.id ?? 'n?'}**（${item.priority ?? 'P1'}）${singleLine(item.text)}`)
      if (str(item.acceptance) !== '') lines.push(`  - 验收：${singleLine(item.acceptance)}`)
    }
    if (sorted.length > 12) lines.push(`- …另有 ${sorted.length - 12} 条，见 JSON 机读区`)
    lines.push('')
  }

  const commands = pkg.commands ?? {}
  const commandKeys = Object.keys(commands).filter((key) => str(commands[key]) !== '')
  if (commandKeys.length > 0) {
    lines.push('## 6. 环境与命令')
    lines.push('')
    const labels = { install: '安装', test: '测试', build: '构建', run: '运行', lint: '检查' }
    for (const key of ['install', 'test', 'build', 'lint', 'run']) {
      if (str(commands[key]) !== '') lines.push(`- ${labels[key]}：${code(commands[key])}`)
    }
    lines.push('')
  }

  const files = pkg.files ?? []
  if (files.length > 0) {
    lines.push('## 7. 关键文件地图')
    lines.push('')
    for (const item of files.slice(0, 30)) {
      lines.push(`- ${code(item.path)}${str(item.why) !== '' ? ` — ${singleLine(item.why)}` : ''}`)
    }
    if (files.length > 30) lines.push(`- …另有 ${files.length - 30} 个，见 JSON 机读区`)
    lines.push('')
  }

  if (pkg.git !== null && pkg.git !== undefined) {
    const git = pkg.git
    lines.push('## 8. Git 现场')
    lines.push('')
    const bits = [`分支 \`${git.branch || '?'}\``, `HEAD \`${git.head || '?'}\``]
    if (typeof git.commits === 'number') bits.push(`提交 ${git.commits}`)
    if (git.headSubject) bits.push(`最新提交：${singleLine(git.headSubject)}`)
    lines.push(`- ${bits.join(' · ')}`)
    if (Array.isArray(git.lastCommits) && git.lastCommits.length > 0) {
      lines.push('- 最近提交：')
      for (const commit of git.lastCommits.slice(0, 5)) {
        lines.push(`  - \`${commit.sha}\` ${commit.date} ${singleLine(commit.subject)}`)
      }
    }
    if (Array.isArray(git.dirtyFiles) && git.dirtyFiles.length > 0) {
      lines.push(`- 未提交（${git.dirtyFiles.length}）：`)
      for (const file of git.dirtyFiles.slice(0, 25)) lines.push(`  - \`${file.code.trim()}\` \`${file.path}\``)
    }
    if (str(git.diffStat) !== '') {
      lines.push('- diffstat：')
      lines.push('```text')
      lines.push(git.diffStat.split('\n').slice(0, 40).join('\n'))
      lines.push('```')
    }
    lines.push('')
  }

  const constraints = pkg.constraints ?? []
  if (constraints.length > 0) {
    lines.push('## 9. 约束与已知坑')
    lines.push('')
    for (const item of constraints.slice(0, 20)) lines.push(`- ${singleLine(item)}`)
    lines.push('')
  }

  lines.push('## 10. 给下一个 AI 的叮嘱')
  lines.push('')
  if (str(pkg.handoffNote) !== '') {
    for (const line of String(pkg.handoffNote).split('\n')) lines.push(`> ${line}`)
  } else {
    lines.push('> 先复述目标与现状，再动手；每完成一步立刻用 relay_capture 记一笔。')
  }
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push(`## 附录 A. 机读数据（导入用，请勿手改）`)
  lines.push('')
  lines.push('把本文件整体交回接力方即可导入；也可执行 `node .relay/tools/relay.mjs import .relay/packages/latest.md`。')
  lines.push('')
  lines.push(JSON_BEGIN)
  lines.push('')
  lines.push('```json')
  lines.push(JSON.stringify(pkg, null, 2))
  lines.push('```')
  lines.push('')
  lines.push(JSON_END)
  lines.push('')
  return lines.join('\n')
}

function targetHeader(target, pkg) {
  const name = pkg.project?.name ?? 'project'
  if (WEB_TARGETS.has(target)) {
    return [
      `# 接力说明：${name}`,
      '',
      '你收到的是上一个 AI 整理的交接记录，你在对话窗口里工作，看不到仓库，代码由用户按需粘贴给你。',
      '请先用自己的话复述「目标 / 现状 / 你要先做哪一条」，再给可以直接落地的步骤或代码；',
      '拿不准的地方直接问用户，不要假设仓库里有什么。'
    ].join('\n')
  }
  switch (target) {
    case 'claude-code':
      return [
        `# 接力上下文：${name}`,
        '',
        '你正在接手一个已经开工的项目。**先读完本指令再改代码**：先运行下方「验证命令」确认基线，再按「下一步」推进。',
        '如果仓库根目录有 `CLAUDE.md` 或 `AGENTS.md`，其中的规则优先于本文的通用建议。'
      ].join('\n')
    case 'cursor':
      return [
        `# 接力规则：${name}`,
        '',
        '本文件是上一个 AI 留下的交接规则。开始编辑前先读完，并在第一次回复里复述目标与当前阶段。'
      ].join('\n')
    case 'codex':
      return [
        `# Handoff: ${name}`,
        '',
        'You are continuing work started by another AI. Verify the baseline first, then continue from "下一步". Keep changes small and report progress in the 回执格式 at the end.'
      ].join('\n')
    case 'chatgpt':
      return [
        `# 接力说明：${name}`,
        '',
        '你在网页里，没有仓库访问权限；下面的内容由上一个 AI 整理，仓库代码由用户按需粘贴给你。',
        '回答时请先确认你理解了目标与现状，再给具体步骤或代码。'
      ].join('\n')
    case 'windsurf':
    case 'trae':
    case 'kiro':
    case 'cline':
    case 'gemini-cli':
      return [
        `# 接力：${name}`,
        '',
        '你是接手本项目的下一位开发者。先读完全文，跑一遍「验证命令」确认基线，再从「下一步」按优先级开始。'
      ].join('\n')
    case 'copilot':
      return [`# 接力：${name}`, '', '上下文来自上一个 AI 的交接记录；改动前先跑测试确认基线。'].join('\n')
    default:
      return [
        `# 接力上下文：${name}`,
        '',
        '你是接手本项目的下一个 AI 开发者。上一个 AI 已完成部分工作，并把进度、决策与下一步整理在下面。'
      ].join('\n')
  }
}

/**
 * 生成"续作指令"：一段可以直接投喂给另一个 AI 的提示词。
 * @param {object} pkg 接力包
 * @param {{target?: string, budget?: number}} options
 */
export function renderBrief(pkg, options = {}) {
  const target = TARGETS.includes(options.target) ? options.target : 'generic'
  const budget = Number.isFinite(options.budget) && options.budget > 0 ? options.budget : 6000
  const projectName = pkg.project?.name ?? 'project'
  const summary = pkg.summary ?? {}
  const next = (pkg.next ?? []).filter((item) => item.status === 'open' || item.status === 'doing')
  const order = { P0: 0, P1: 1, P2: 2, P3: 3 }
  const sortedNext = [...next].sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9))
  const done = (pkg.progress ?? []).filter((item) => item.state === 'done').slice(-8)
  const doing = (pkg.progress ?? []).filter((item) => item.state === 'doing')
  const blocked = (pkg.progress ?? []).filter((item) => item.state === 'blocked')
  const ideas = (pkg.ideas ?? []).filter((item) => item.status === 'open' && (item.priority === 'P0' || item.priority === 'P1'))
  const questions = (pkg.questions ?? []).filter((item) => item.status === 'open')
  const commands = pkg.commands ?? {}

  const optional = []
  const required = []

  required.push(targetHeader(target, pkg))
  required.push('')
  required.push(`## 现状`)
  required.push('')
  required.push(`- 阶段：**${PHASE_LABELS[pkg.phase] ?? pkg.phase}**${pkg.goal ? `；目标：${singleLine(pkg.goal)}` : ''}`)
  if (summary.done !== undefined) {
    required.push(`- 进度：已完成 ${summary.done} 项、进行中 ${summary.doing ?? 0} 项、待办 ${summary.todo ?? 0} 项、阻塞 ${summary.blocked ?? 0} 项`)
  }
  if (pkg.git?.branch) required.push(`- 代码：分支 \`${pkg.git.branch}\`，HEAD \`${pkg.git.head || '?'}\`${pkg.git.dirtyCount ? `，${pkg.git.dirtyCount} 个未提交文件` : ''}`)
  const where = awareness(pkg)
  if (where !== '' && !pkg.git?.branch) required.push(`- 现场：${where}`)
  required.push('')

  if (sortedNext.length > 0) {
    required.push('## 下一步（按顺序做，做完标注验收是否通过）')
    required.push('')
    for (const [index, item] of sortedNext.slice(0, 8).entries()) {
      required.push(`${index + 1}. （${item.priority ?? 'P1'}）${singleLine(item.text)}`)
      if (str(item.acceptance) !== '') required.push(`   - 验收：${singleLine(item.acceptance)}`)
    }
    required.push('')
  } else {
    required.push('## 下一步')
    required.push('')
    required.push('接力包里没有登记下一步：先向用户确认目标，再开始动手。')
    required.push('')
  }

  const commandPairs = Object.entries(commands).filter(([, value]) => str(value) !== '')
  if (commandPairs.length > 0) {
    required.push('## 验证命令（动手前先跑一遍）')
    required.push('')
    for (const [key, value] of commandPairs) required.push(`- ${key}：\`${value}\``)
    required.push('')
  }

  const constraints = pkg.constraints ?? []
  if (constraints.length > 0) {
    required.push('## 约束与坑（违反过，别再犯）')
    required.push('')
    for (const item of constraints.slice(0, 10)) required.push(`- ${singleLine(item)}`)
    required.push('')
  }

  if (str(pkg.handoffNote) !== '') {
    required.push('## 交接叮嘱')
    required.push('')
    required.push(`> ${String(pkg.handoffNote).trim().split('\n').join('\n> ')}`)
    required.push('')
  }

  if (blocked.length > 0) {
    required.push('## 当前阻塞')
    required.push('')
    for (const item of blocked.slice(0, 5)) required.push(`- ${singleLine(item.text)}${str(item.evidence) ? `（${singleLine(item.evidence)}）` : ''}`)
    required.push('')
  }

  if (doing.length > 0) {
    optional.push({
      key: 'doing',
      text: ['## 进行中（可能只做了一半，先确认状态再继续）', '', ...doing.slice(0, 6).map((item) => `- ${singleLine(item.text)}`), ''].join('\n')
    })
  }
  if (done.length > 0) {
    optional.push({
      key: 'done',
      text: ['## 已完成（不要重复做）', '', ...done.map((item) => `- ${singleLine(item.text)}${str(item.evidence) ? `（证据：${singleLine(item.evidence)}）` : ''}`), ''].join('\n')
    })
  }
  if ((pkg.decisions ?? []).length > 0) {
    optional.push({
      key: 'decisions',
      text: [
        '## 已定决策（除非有强证据，否则不要推翻）',
        '',
        ...(pkg.decisions ?? []).slice(0, 8).map((item) => `- **${singleLine(item.title)}**：${singleLine(item.decision)}${str(item.why) ? `（理由：${singleLine(item.why)}）` : ''}`),
        ''
      ].join('\n')
    })
  }
  if (ideas.length > 0 || questions.length > 0) {
    optional.push({
      key: 'ideas',
      text: [
        '## 待处理的想法与问题',
        '',
        ...ideas.slice(0, 8).map((item) => `- [${item.priority}] ${KIND_LABELS[item.kind] ?? item.kind}：${singleLine(item.text)}`),
        ...questions.slice(0, 6).map((item) => `- 未决问题：${singleLine(item.text)}`),
        ''
      ].join('\n')
    })
  }
  if ((pkg.files ?? []).length > 0) {
    optional.push({
      key: 'files',
      text: ['## 关键文件', '', ...(pkg.files ?? []).slice(0, 12).map((item) => `- \`${item.path}\`${str(item.why) ? ` — ${singleLine(item.why)}` : ''}`), ''].join('\n')
    })
  }
  if (pkg.git?.lastCommits?.length > 0) {
    optional.push({
      key: 'git',
      text: ['## 最近提交', '', ...pkg.git.lastCommits.slice(0, 3).map((commit) => `- \`${commit.sha}\` ${singleLine(commit.subject)}`), ''].join('\n')
    })
  }

  optional.push({
    key: 'report',
    required: true,
    text: [
      '## 完成后怎么回执',
      '',
      '按下面的格式回复（或写进 `.relay/packages/latest.md` 后交回），方便接力档案继续累积：',
      '',
      '```text',
      '- 完成：<做了什么，证据是什么>',
      '- 进行中：<做到哪一步，下一步动作>',
      '- 阻塞：<缺什么/要谁决策>',
      '- 新想法/风险：<P0-P3 一句话>',
      '- 关键决策：<决定了什么，为什么>',
      '- 下一步：<可验收的具体动作>',
      '```',
      ''
    ].join('\n')
  })

  let body = [required.join('\n'), ...optional.map((section) => section.text)]
  let text = body.join('\n')
  // 超预算时按「信息密度从低到高」砍可选段，直到放得下。
  const dropOrder = ['git', 'files', 'ideas', 'decisions', 'done', 'doing']
  while (text.length > budget && optional.length > 1) {
    const index = optional.findIndex((section) => dropOrder.includes(section.key) && section.required !== true)
    if (index === -1) break
    const [removed] = optional.splice(index, 1)
    void removed
    body = [required.join('\n'), ...optional.map((section) => section.text)]
    text = body.join('\n')
  }
  if (text.length > budget) {
    text = `${text.slice(0, Math.max(0, budget - 40))}\n…（已按预算截断，完整内容见接力包正文）`
  }
  return text.trim()
}

/**
 * 把续作指令包成托管区块，供写入 CLAUDE.md / AGENTS.md / .cursor/rules。
 * @param {string} existing 原文件内容（可为空）
 * @param {string} brief 续作指令
 * @param {{label?: string}} options
 */
export function upsertManagedBlock(existing, brief, options = {}) {
  const label = str(options.label) || 'dsh-handoff-relay'
  const begin = `${BLOCK_BEGIN}\n<!-- 由 ${label} 生成；下次刷新会整体覆盖，请不要在这两行标记之间手写内容。 -->\n`
  const end = `\n${BLOCK_END}`
  const block = `${begin}${brief.trim()}\n${end}`
  const text = typeof existing === 'string' ? existing : ''
  const startIndex = text.indexOf(BLOCK_BEGIN)
  const endIndex = text.indexOf(BLOCK_END)
  if (startIndex !== -1 && endIndex > startIndex) {
    const before = text.slice(0, startIndex).replace(/\s*$/, '\n\n')
    const after = text.slice(endIndex + BLOCK_END.length).replace(/^\s*/, '\n')
    return `${before}${block}${after}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
  }
  if (startIndex !== -1) {
    return `${text.slice(0, startIndex).replace(/\s*$/, '\n\n')}${block}\n`
  }
  const existingTrimmed = text.trimEnd()
  return existingTrimmed === '' ? `${block}\n` : `${existingTrimmed}\n\n${block}\n`
}

/**
 * 解析接力包文本：优先 JSON，其次 JSON 机读区，最后启发式读 Markdown。
 * @param {string} text
 * @param {{at?: string}} options
 * @returns {{pkg: object, format: 'json'|'markdown', warnings: string[]}}
 */
export function parsePackageText(text, options = {}) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === '') throw new Error('接力包内容为空')
  const warnings = []

  if (raw.startsWith('{')) {
    try {
      return { pkg: JSON.parse(raw), format: 'json', warnings }
    } catch (error) {
      warnings.push(`整段不是合法 JSON（${error.message}），改按 Markdown 解析`)
    }
  }

  const jsonBlock = extractJsonBlock(raw)
  if (jsonBlock !== null) {
    try {
      return { pkg: JSON.parse(jsonBlock), format: 'json', warnings }
    } catch (error) {
      warnings.push(`机读区 JSON 解析失败（${error.message}），改按 Markdown 解析`)
    }
  }

  return { pkg: parseMarkdownPackage(raw, options), format: 'markdown', warnings }
}

function extractJsonBlock(text) {
  const start = text.indexOf(JSON_BEGIN)
  if (start === -1) return null
  const end = text.indexOf(JSON_END, start)
  const chunk = end === -1 ? text.slice(start + JSON_BEGIN.length) : text.slice(start + JSON_BEGIN.length, end)
  const fence = /```json\s*\n([\s\S]*?)\n```/.exec(chunk)
  if (fence !== null) return fence[1]
  const trimmed = chunk.replace(/^```(?:json)?/, '').replace(/```$/, '').trim()
  return trimmed === '' ? null : trimmed
}

function sectionOf(heading) {
  const text = heading.trim()
  if (/^0\.|续作指令|handoff instruction/i.test(text)) return 'brief'
  if (/^1\.|项目与目标|goal/i.test(text)) return 'goal'
  if (/^2\.|进度|progress/i.test(text)) return 'progress'
  if (/^3\.|决策|decision/i.test(text)) return 'decisions'
  if (/^4\.|想法|风险|问题|idea/i.test(text)) return 'ideas'
  if (/^5\.|下一步|next/i.test(text)) return 'next'
  if (/^6\.|命令|环境|command/i.test(text)) return 'commands'
  if (/^7\.|文件|file/i.test(text)) return 'files'
  if (/^8\.|git/i.test(text)) return 'git'
  if (/^9\.|约束|坑|constraint/i.test(text)) return 'constraints'
  if (/^10\.|叮嘱|note/i.test(text)) return 'handoffNote'
  if (/附录|机读|appendix/i.test(text)) return 'appendix'
  return 'other'
}

/** 只在拿不到 JSON 时才走的兜底解析：认自家格式，也容忍自由发挥。 */
export function parseMarkdownPackage(text, options = {}) {
  const at = options.at ?? new Date().toISOString()
  const pkg = {
    schema: 'dsh.handoff-relay/1',
    kind: 'handoff-package',
    id: `md-${Date.parse(at).toString(36)}`,
    seq: 0,
    exportedAt: at,
    project: {},
    phase: 'implementing',
    goal: '',
    handoffNote: '',
    progress: [],
    decisions: [],
    ideas: [],
    questions: [],
    next: [],
    constraints: [],
    files: [],
    commands: {},
    deps: []
  }
  let section = 'other'
  let inFence = false
  let codeFenceCount = 0
  let codeLines = 0
  const titleMatch = /^#\s+(?:接力包|接力|handoff|接力上下文)?\s*[·:：-]?\s*([^\n]+)$/im.exec(text)
  if (titleMatch !== null) {
    const name = titleMatch[1].replace(/[#·]/g, '').trim()
    if (name !== '') pkg.project.name = name.split('·')[0].trim()
  }
  let currentNext = null
  let pendingEvidenceFor = null

  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith('```')) {
      inFence = !inFence
      if (inFence) codeFenceCount += 1
      continue
    }
    if (inFence) {
      if (section === 'git') pkg.git = pkg.git ?? { diffStat: '' }
      if (section === 'code') codeLines += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading !== null) {
      // 只有一、二级标题才算章节边界；更深的是章节内部的小标题（例如续作指令里的 ###）。
      if (heading[1].length <= 2) {
        section = sectionOf(heading[2])
        currentNext = null
      }
      continue
    }
    if (trimmed === '') continue

    if (section === 'brief') {
      pkg.brief = pkg.brief === undefined ? trimmed : `${pkg.brief}\n${trimmed}`
      continue
    }
    if (section === 'goal') {
      const goal = /^-\s*目标[：:]\s*(.+)$/.exec(trimmed)
      if (goal !== null) pkg.goal = goal[1].trim()
      const phase = /^-\s*阶段[：:]\s*(.+)$/.exec(trimmed)
      if (phase !== null) {
        const label = phase[1].split('（')[0].trim()
        pkg.phase = Object.entries(PHASE_LABELS).find(([, value]) => value === label)?.[0] ?? pkg.phase
      }
      const name = /^-\s*项目[：:]\s*(.+)$/.exec(trimmed)
      if (name !== null && pkg.project.name === undefined) pkg.project.name = name[1].split('（')[0].replace(/[*`]/g, '').trim()
      continue
    }
    // 先看「键：值」式的小标题（各种对话式 AI 的自由报告最常见），它既能开新章节，
    // 也能在已认出的章节改写当前状态，例如「已完成：」「进行中：xxx」「下一步：…」。
    const indented = /^\s{1,}(?:[-*•]\s*)?(?:验收|证据|acceptance|evidence)[：:]\s*(.+)$/.exec(rawLine)
    if (indented !== null && section === 'next' && currentNext !== null) {
      currentNext.acceptance = currentNext.acceptance === '' ? restoreNewline(indented[1]) : `${currentNext.acceptance}；${restoreNewline(indented[1])}`
      continue
    }
    const inline = parseInlineLabel(trimmed)
    if (inline !== null) {
      if (inline.state !== undefined) {
        section = 'progress'
        for (const value of inline.values) pkg.progress.push({ state: inline.state, text: typeof value === 'string' ? value : value.text, evidence: '' })
        currentNext = null
        continue
      }
      if (inline.key === 'next') {
        section = 'next'
        for (const value of inline.values) {
          const parsed = parseNextLine(typeof value === 'string' ? value : value.text, typeof value === 'string' ? 'P1' : value.priority)
          const item = { priority: parsed.priority, text: parsed.text, acceptance: parsed.acceptance }
          pkg.next.push(item)
          currentNext = item
        }
        continue
      }
      if (inline.key === 'ideas') {
        section = 'ideas'
        for (const value of inline.values) {
          const raw = typeof value === 'string' ? value : value.text
          const parsed = typeof value === 'string' ? extractPriority(raw, 'P2') : { text: raw, priority: value.priority }
          if (inline.kind === 'question') pkg.questions.push({ text: parsed.text, owner: 'next-ai', status: 'open' })
          else pkg.ideas.push({ kind: inline.kind ?? 'idea', priority: parsed.priority, status: 'open', text: parsed.text })
        }
        currentNext = null
        continue
      }
      if (inline.key === 'decisions') {
        section = 'decisions'
        for (const value of inline.values) pkg.decisions.push(parseDecisionFields(typeof value === 'string' ? value : value.text))
        currentNext = null
        continue
      }
      if (inline.key === 'constraints') {
        section = 'constraints'
        for (const value of inline.values) {
          const text = typeof value === 'string' ? value : value.text
          // 「token 刷新没测」这种口头备注，剥掉未验证说明后就是一条已知坑。
          const cleaned = text.replace(/[，,]?\s*(?:（[^）]*）|\([^)]*\))?\s*(?:没测|待验证|未验证|没验证)/g, '').trim()
          if (cleaned !== '') pkg.constraints.push(cleaned)
        }
        currentNext = null
        continue
      }
      if (inline.key === 'goal') {
        const first = inline.values[0]
        pkg.goal = typeof first === 'string' ? first : first.text
        continue
      }
      if (inline.key === 'note') {
        const joined = inline.values.map((value) => (typeof value === 'string' ? value : value.text)).join('\n')
        pkg.handoffNote = pkg.handoffNote === '' ? joined : `${pkg.handoffNote}\n${joined}`
        continue
      }
      if (inline.key === 'code' || inline.key === 'problem') {
        section = 'other'
        pkg.unparsed = [...(pkg.unparsed ?? []), ...inline.values.map((value) => `${inline.key === 'problem' ? '问题' : '代码'}：${typeof value === 'string' ? value : value.text}`)]
        continue
      }
      if (inline.key === 'skip') continue
    }

    if (section === 'progress') {
      // 自由格式里常见的纯项目符号：`- 做完了某件事`
      const bare = /^[-*•]\s+(.+)$/.exec(trimmed)
      const match = /^[-*•]\s*\[([ x~!])\]\s*(.+)$/.exec(trimmed) ?? (bare === null ? null : ['', defaultProgressMarker(pkg.progress), bare[1]])
      if (match !== null) {
        const state = match[1] === 'x' ? 'done' : match[1] === '~' ? 'doing' : match[1] === '!' ? 'blocked' : match[1] === ' ' ? 'todo' : defaultProgressMarker(pkg.progress)
        let body = match[2]
        let evidence = ''
        const dashed = /—\s*证据[：:]\s*([\s\S]+)$/.exec(body)
        if (dashed !== null) {
          evidence = dashed[1]
          body = body.slice(0, dashed.index)
        } else {
          const parenthetical = /[（(]\s*证据[：:]\s*([^）)]*)[）)]\s*$/.exec(body)
          if (parenthetical !== null) {
            evidence = parenthetical[1]
            body = body.slice(0, parenthetical.index)
          }
        }
        pkg.progress.push({ state, text: restoreNewline(body), evidence: restoreNewline(evidence) })
      }
      continue
    }
    if (section === 'decisions') {
      const match = /^[-*•]\s*\*\*(.+?)\*\*(.*)$/.exec(trimmed) ?? /^[-*•]\s*(d\d+)?\s*(.+)$/.exec(trimmed)
      if (match !== null) {
        const head = match[1] ?? ''
        const rest = match[2] ?? ''
        const fields = parseDecisionFields(head === '' ? rest : `${head}${rest}`)
        pkg.decisions.push(fields)
      }
      continue
    }
    if (section === 'ideas') {
      const ideaBullet = /^[-*•]\s*(?:\[(P[0-3])\]\s*)?([\u4e00-\u9fa5a-zA-Z]+)?[：:]\s*(.+)$/.exec(trimmed)
      if (ideaBullet !== null && !/^\|/.test(trimmed)) {
        const KIND_WORDS = {
          想法: 'idea', 风险: 'risk', 问题: 'question', 决策: 'decision', 缺陷: 'bug', 增强: 'enhancement',
          idea: 'idea', risk: 'risk', question: 'question', decision: 'decision', bug: 'bug'
        }
        const kind = KIND_WORDS[ideaBullet[2] ?? ''] ?? 'idea'
        const priority = ideaBullet[1] ?? 'P2'
        const textValue = restoreNewline(ideaBullet[3])
        if (kind === 'question') pkg.questions.push({ text: textValue, owner: 'next-ai', status: 'open' })
        else pkg.ideas.push({ kind, priority, status: 'open', text: textValue })
        continue
      }
      const plainIdea = /^[-*•]\s*(?:\[(P[0-3])\]\s*)?(.+)$/.exec(trimmed)
      if (plainIdea !== null && !/^\|/.test(trimmed)) {
        pkg.ideas.push({ kind: 'idea', priority: plainIdea[1] ?? 'P2', status: 'open', text: restoreNewline(plainIdea[2]) })
        continue
      }
      if (/^\|/.test(trimmed) && !/^\|\s*---/.test(trimmed) && !/编号/.test(trimmed)) {
        const cells = trimmed.replace(/^\||\|$/g, '').split('|').map((value) => value.trim())
        if (cells.length >= 5) {
          const [id, kindLabel, priority, statusLabel, ...rest] = cells
          const kind = Object.entries(KIND_LABELS).find(([, value]) => value === kindLabel)?.[0] ?? 'idea'
          const status = Object.entries(STATUS_LABELS).find(([, value]) => value === statusLabel)?.[0] ?? 'open'
          const textValue = rest.join('|').replace(/\\\|/g, '|')
          if (kind === 'question' || /未决问题/.test(kindLabel)) {
            pkg.questions.push({ id: /^q\d+$/.test(id) ? id : undefined, text: restoreNewline(textValue.replace(/（问：.*?）$/, '')), owner: 'next-ai' })
          } else {
            pkg.ideas.push({ id: /^i\d+$/.test(id) ? id : undefined, kind, priority: /^P[0-3]$/.test(priority) ? priority : 'P2', status, text: restoreNewline(textValue) })
          }
        }
      }
      continue
    }
    if (section === 'next') {
      const match = /^[-*•]\s*\[?\s?\]?\s*(?:\*\*)?([a-z]?\d*)?(?:\*\*)?\s*(?:[（(]\s*(P[0-3])\s*[）)])?\s*(.+)$/.exec(trimmed)
      if (match !== null && (/^[-*•]\s*\[/.test(trimmed) || /^[-*•]/.test(trimmed))) {
        const parsed = parseNextLine(match[3], match[2] && /^P[0-3]$/.test(match[2]) ? match[2] : 'P1')
        const item = { priority: parsed.priority, text: parsed.text, acceptance: parsed.acceptance }
        pkg.next.push(item)
        currentNext = item
        continue
      }
      const acceptance = /^[-*•]?\s*验收[：:]\s*(.+)$/.exec(trimmed)
      if (acceptance !== null && currentNext !== null) {
        currentNext.acceptance = restoreNewline(acceptance[1])
        continue
      }
      continue
    }
    if (section === 'commands') {
      const match = /^[-*•]\s*(安装|测试|构建|检查|运行|install|test|build|lint|run)[：:]\s*(.+)$/i.exec(trimmed)
      if (match !== null) {
        const map = { 安装: 'install', 测试: 'test', 构建: 'build', 检查: 'lint', 运行: 'run' }
        const key = map[match[1]] ?? match[1].toLowerCase()
        pkg.commands[key] = match[2].replace(/^`|`$/g, '').trim()
      }
      continue
    }
    if (section === 'files') {
      const match = /^[-*•]\s*`?([^`\s]+)`?\s*(?:—|--|::)?\s*(.*)$/.exec(trimmed)
      if (match !== null) pkg.files.push({ path: match[1], why: restoreNewline(match[2]) })
      continue
    }
    if (section === 'constraints') {
      const match = /^[-*•]\s*(.+)$/.exec(trimmed)
      if (match !== null) pkg.constraints.push(restoreNewline(match[1]))
      continue
    }
    if (section === 'handoffNote') {
      const match = /^>\s*(.+)$/.exec(trimmed) ?? /^[-*•]\s*(.+)$/.exec(trimmed)
      if (match !== null) pkg.handoffNote = pkg.handoffNote === '' ? restoreNewline(match[1]) : `${pkg.handoffNote}\n${restoreNewline(match[1])}`
      continue
    }
    if (pendingEvidenceFor !== null && /^-\s*证据/.test(trimmed)) {
      pendingEvidenceFor.evidence = restoreNewline(trimmed.replace(/^-\s*证据[：:]\s*/, ''))
      pendingEvidenceFor = null
    }
  }

  // 自由格式兜底：不是章节标题、但以「标签：」开头的整行，按标签归类；
  // 归类不出来但像一句话的，记进「未能自动归类」而不是悄悄丢掉。
  const leftover = []
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim()
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('|') || trimmed.startsWith('```')) continue
    const value = stripBullet(trimmed)
    if (value === '') continue
    if (INLINE_LABELS.some((label) => value.startsWith(label))) continue
    if (/^(?:验收|证据|acceptance|evidence)[：:]/.test(value)) continue
    // 「完成：xxx」这类已经被认出来的行（可能因正文太短被当纯章节开头）也不能重复列出。
    if (parseInlineLabel(value) !== null) continue
    if (value.length < 4 || value.length > 400) continue
    const already = pkg.progress.some((item) => item.text === restoreNewline(value)) ||
      pkg.next.some((item) => item.text === restoreNewline(value)) ||
      pkg.ideas.some((item) => item.text === restoreNewline(value))
    if (already) continue
    leftover.push(value)
  }
  if (leftover.length > 0) pkg.unparsed = [...(pkg.unparsed ?? []), ...leftover]

  if (codeFenceCount > 0) {
    pkg.unparsed = [...(pkg.unparsed ?? []), `代码：正文含 ${codeFenceCount} 段代码（${codeLines} 行），未搬进档案，请让用户放回仓库`]
  }
  if (pkg.project.name === '') delete pkg.project.name
  pkg.summary = {
    done: pkg.progress.filter((item) => item.state === 'done').length,
    doing: pkg.progress.filter((item) => item.state === 'doing').length,
    todo: pkg.progress.filter((item) => item.state === 'todo').length,
    blocked: pkg.progress.filter((item) => item.state === 'blocked').length,
    decisions: pkg.decisions.length,
    ideas: pkg.ideas.length,
    questions: pkg.questions.length,
    next: pkg.next.length
  }
  return pkg
}

/** 去掉行首的项目符号、编号、勾选框、引用符和加粗标记。 */
function stripBullet(line) {
  return line
    .replace(/^[-*•>]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^\[\s?[xX~!]?\s?\]\s*/, '')
    .replace(/^\*\*(.+?)\*\*$/, '$1')
    .trim()
}

/**
 * 自由格式报告里「标签：值」的认法。
 * 对话式 AI（网页版 ChatGPT / 豆包 / 各家助手）的进度汇报几乎都是这个形状：
 *   「已完成：xxx」「进行中：yyy」「下一步：zzz（P1）」
 * 返回 null 表示这一行不是已知标签。
 */
const INLINE_LABEL_RULES = [
  { state: 'done', test: /^(?:已完成|完成了|完成|已完成的工作|搞定了|已实现|done|completed)[：:]\s*([\s\S]*)$/i },
  { state: 'todo', test: /^(?:待办|还没做|未开始|还没开始|todo|to do)[：:]\s*([\s\S]*)$/i },
  { state: 'doing', test: /^(?:进行中|正在做|在做|做到一半|doing|in progress|wip)[：:]?\s*([\s\S]*)$/i },
  { state: 'blocked', test: /^(?:阻塞|卡住|卡在|被阻塞|blocked)[：:]?\s*([\s\S]*)$/i },

  { key: 'next', test: /^(?:下一步|接下来|再下一步|后续计划|next steps?)[：:]?\s*([\s\S]*)$/i },
  { key: 'ideas', kind: 'risk', test: /^(?:新风险|风险|坑|隐患|risks?)[：:]?\s*([\s\S]*)$/i },
  { key: 'ideas', kind: 'question', test: /^(?:待确认|待决定|疑问|需要你确认|questions?)[：:]?\s*([\s\S]*)$/i },
  { key: 'ideas', kind: 'bug', test: /^(?:bug|报错|缺陷)[：:]?\s*([\s\S]*)$/i },
  { key: 'ideas', kind: 'idea', test: /^(?:新想法|想法|思路|点子|可优化|建议|ideas?)[：:]?\s*([\s\S]*)$/i },
  { key: 'decisions', test: /^(?:关键决策|决策|决定)[：:]?\s*([\s\S]*)$/i },
  { key: 'constraints', test: /^(?:约束|限制|注意|注意事项|别动|constraints?)[：:]?\s*([\s\S]*)$/i },
  { key: 'goal', test: /^(?:项目目标|目标|goal)[：:]?\s*([\s\S]*)$/i },
  { key: 'note', test: /^(?:叮嘱|交接说明|备注|note)[：:]?\s*([\s\S]*)$/i },
  { key: 'code', test: /^(?:代码|源码|code)[：:]?\s*([\s\S]*)$/i },
  // 「哥哥好～这段帮你做完了：」这类寒暄/章节句：认出来但不产出内容。
  { key: 'skip', test: /^[^：:]{0,40}(?:帮你|我帮你|哥哥|姐姐|主人|做完|搞定)[^：:]{0,20}[：:]\s*$|^(?:以下是|总结如下|汇报如下|大致如下)[：:]?\s*$|^[^：:]{0,30}(?:交接汇报|进度汇报|工作总结|交接文档)[：:]?\s*$|^(?:好的|收到|了解|明白|没问题|当然)[，,。!！~\s]|^(?:你好|hi|hello|谢谢)[！!]?$/i }
]

const INLINE_LABELS = [
  '已完成', '完成了', '进行中', '正在做', '待办', '阻塞', '卡住', '下一步', '接下来', '新想法', '想法',
  '新风险', '风险', '待确认', '待决定', '疑问', '问题', '关键决策', '决策', '决定', '约束', '限制', '注意',
  '项目目标', '目标', '叮嘱', '备注', '代码', '源码', 'bug', '报错', '以下是', '总结如下', 'done', 'doing',
  'todo', 'next', 'idea', 'ideas', 'risk', 'risks', 'question', 'decision', 'note', 'code', 'goal'
]

function parseInlineLabel(rawLine) {
  let value = stripBullet(rawLine)
  if (value === '') return null
  if (/^(#|\||```)/.test(value)) return null
  // 「新想法/风险：xxx」「想法与问题：xxx」这种复合标签，按第一个词归类，避免落成 " /风险" 这种脏文本。
  const compound = /^([\u4e00-\u9fa5A-Za-z]+)\s*[/／与和]\s*[\u4e00-\u9fa5A-Za-z]+\s*[：:](?!\/)/.exec(value)
  if (compound !== null) value = `${compound[1]}：${value.slice(compound[0].length)}`
  for (const rule of INLINE_LABEL_RULES) {
    const match = rule.test.exec(value)
    if (match === null) continue
    const rest = (match[1] ?? '').trim()
    // 只拿冒号前的半句做标签，冒号前的缓冲最多 30 字，避免把正文里带冒号的长句吃掉。
    if (rest === '' && !/[：:]|^[^：:]{1,30}$/.test(value)) continue
    let values = rest === '' ? [] : rest.split(/[；;]/).map((part) => part.trim()).filter((part) => part !== '')
    if (values.length === 1 && values[0].length <= 12 && /[：:]$/.test(value)) {
      values = [] // 「已完成：」这种纯章节开头，后续靠列表行承接
    }
    // 「把 token 改成刷新机制（P1），现在过期要重新登录」：优先级在内嵌括号里，不属于 priority() 认的结尾形式。
    values = values.map((item) => item.replace(/[，,]\s*(?:下一步动作|证据是什么|怎么算完成|原因)\s*$/, '').trim()).filter((item) => item !== '')
    values = values.map((item) => {
      const inner = /[（(]\s*(P[0-3])\s*[）)]/.exec(item)
      if (inner === null) return item
      const cleaned = item.replace(inner[0], ' ').replace(/\s+/g, ' ').replace(/\s*([，,。；])/g, '$1').trim()
      return { text: cleaned, priority: inner[1] }
    })
    return { state: rule.state, key: rule.key, kind: rule.kind, values }
  }
  return null
}

/** 自由格式里没有状态标记的项目符号，默认归到「进行中」最近的状态。 */
function defaultProgressMarker(progress) {
  for (let index = progress.length - 1; index >= 0; index -= 1) {
    const state = progress[index].state
    return state === 'done' ? 'x' : state === 'doing' ? '~' : state === 'blocked' ? '!' : ' '
  }
  return 'x'
}

/** 解析「（P0）做某事 — 验收: …」这一行。 */
function parseNextLine(text, fallback = 'P1') {
  const priorityMatch = /^(?:[（(]\s*(P[0-3])\s*[）)]|\[(P[0-3])\])\s*/.exec(text)
  let priority = fallback
  let rest = text
  if (priorityMatch !== null) {
    priority = priorityMatch[1] ?? priorityMatch[2]
    rest = text.slice(priorityMatch[0].length)
  }
  let acceptance = ''
  const acceptanceMatch = /(?:—|-{1,2}\s*)?验收[：:]\s*([\s\S]+)$/.exec(rest)
  if (acceptanceMatch !== null) {
    acceptance = acceptanceMatch[1].trim()
    rest = rest.slice(0, acceptanceMatch.index).replace(/\s*[—|-]+\s*$/, '').trim()
  }
  const trailing = /[（(]\s*(P[0-3])\s*[）)]\s*$/.exec(rest)
  if (trailing !== null) {
    priority = trailing[1]
    rest = rest.slice(0, trailing.index).trim()
  }
  return { text: restoreNewline(rest), acceptance: restoreNewline(acceptance), priority }
}

function parseDecisionFields(line) {
  const parts = line.split(/｜|\|/).map((value) => value.trim()).filter((value) => value !== '')
  const out = { title: '', decision: '', why: '', alternatives: '', consequences: '' }
  for (const part of parts) {
    const match = /^(决定|理由|备选|代价|title|decision|why|alternatives|consequences)[：:]\s*([\s\S]*)$/i.exec(part)
    if (match === null) {
      if (out.title === '') out.title = part.replace(/^\*\*|\*\*$/g, '').replace(/^(d\d+)\s*/, '').trim()
      else if (out.decision === '') out.decision = part
      continue
    }
    const key = { 决定: 'decision', 理由: 'why', 备选: 'alternatives', 代价: 'consequences' }[match[1]] ?? match[1].toLowerCase()
    if (key === 'decision') out.decision = restoreNewline(match[2])
    else out[key] = restoreNewline(match[2])
  }
  if (out.decision === '') out.decision = out.title
  if (out.title === '') out.title = clip(out.decision, 40)
  return out
}

/**
 * 生成一段可以直接发给「任何 AI」的回执提示词。
 *
 * 场景：来源 AI 没有导出能力（网页版、只在别人电脑上跑的助手、临时会话已关闭）。
 * 用户把这段话原样发过去，拿回固定格式的汇报，再 relay_import 解析。
 *
 * @param {{project?: string, goal?: string, source?: string, lang?: 'zh'|'en'}} options
 * @returns {string}
 */
export function renderReceiptPrompt(options = {}) {
  const project = str(options.project) || '这个项目'
  const source = str(options.source)
  const goal = str(options.goal)
  if (options.lang === 'en') {
    return [
      `I'm handing "${project}" over to another AI development tool that cannot read our chat.`,
      'Report the work so far in exactly this format — no greetings, no apologies, no full source dumps:',
      '',
      '- Done: <what is finished + how it was verified (command / test name / where to look)>',
      '- In progress: <how far, what the next action is>',
      '- Blocked: <what is missing / who must decide>',
      '- Ideas/Risks: <one line each, P0-P3>',
      '- Key decisions: <what was decided | why | what it cost>',
      '- Next: <a concrete next action — acceptance: how we know it is done>',
      '- Notes: <things the next AI must not break>',
      '',
      'One per line. Say "unsure" when unsure. Do not invent progress.'
    ].join('\n')
  }
  return [
    `我要把「${project}」交接给另一个 AI 开发工具，它读不到我们的对话。`,
    source !== '' ? `（来源：${source}）` : '',
    goal !== '' ? `（项目目标：${goal}）` : '',
    '请严格按下面格式，把这次工作如实汇报一遍：不要寒暄、不要道歉、不要贴整段源码，每条一行：',
    '',
    '- 完成：<做完了什么 + 怎么验证的（命令 / 测试名 / 去哪里看）>',
    '- 进行中：<做到哪一步，下一步动作是什么>',
    '- 阻塞：<缺什么 / 等谁确认>',
    '- 新想法/风险：<P0-P3 一句话>',
    '- 关键决策：<决定了什么 ｜理由：… ｜代价：…>',
    '- 下一步：<可验收的具体动作 — 验收: 怎么算完成>',
    '- 叮嘱：<下一个 AI 必须知道的事，比如某个文件别动>',
    '',
    '不确定的写「不确定」；没做的不要写成已完成。'
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/** 供 CLI 展示：把摘要压成一行。 */
export function summaryLine(summary) {
  return `已完成 ${summary.done} · 进行中 ${summary.doing} · 待办 ${summary.todo} · 阻塞 ${summary.blocked} · 决策 ${summary.decisions} · 想法 ${summary.ideas} · 下一步 ${summary.next}`
}

export { JSON_BEGIN, JSON_END, BLOCK_BEGIN, BLOCK_END, norm }
