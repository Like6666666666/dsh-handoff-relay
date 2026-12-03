/**
 * 注册给模型的 11 个工具：查看、采集、导出、导入、续作指令、一步交接、
 * 想法、下一步、决策、历史、写规则文件。
 *
 * 工具名统一以 `relay_` 开头；返回统一为 `{ok, text, ...data}`，`text`
 * 是给人/模型直接读的中文摘要，结构化字段供后续工具或 UI 使用。
 *
 * @module dsh-handoff-relay/tools
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { IDEA_KINDS, ITEM_STATUSES, PHASES, PRIORITIES } from './model.js'
import { TARGETS } from './render.js'
import { DOC_TARGETS, RelayService } from './service.js'
import { RelayError } from './store.js'

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [
    {
      type: 'text',
      text: typeof value?.text === 'string' ? value.text : JSON.stringify(value, null, 2)
    }
  ]
}

function ok(text, data = {}) {
  return { ok: true, text, ...data }
}

function fail(code, text, extra = {}) {
  return { ok: false, code, text, ...extra }
}

async function guard(fn) {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof RelayError) return fail(error.code, error.message)
    return fail('error', error instanceof Error ? error.message : String(error))
  }
}

/** 一次工具调用的项目根：优先插件配置，其次会话工作区。 */
export function resolveRoot(exec, settings = {}) {
  const configured = typeof settings.root === 'string' ? settings.root.trim() : ''
  if (configured !== '') return configured
  const cwd = exec?.agent?.session?.header?.cwd
  if (typeof cwd === 'string' && cwd.trim() !== '') return cwd
  return process.cwd()
}

function present(title, args) {
  return () => ({ card: 'generic', title, kind: 'other', rawInput: args })
}

/**
 * @param {{settings: object, logger?: object}} deps
 */
export function createRelayTools({ settings = {}, logger = null }) {
  const serviceFor = (exec) =>
    new RelayService({
      root: resolveRoot(exec, settings),
      dirName: settings.relayDir || '.relay',
      logger,
      config: settings
    })

  const tools = []

  tools.push(defineTool({
    name: 'relay_status',
    description:
      'Inspect the AI development handoff ledger (.relay/relay.json) of the current project: phase, goal, progress counts, open next steps, high-priority ideas/risks, pending questions, last export/import, and the standalone CLI path. Call this first whenever the user mentions 接力/交接/handoff/continue from another AI, or before capturing or exporting.',
    parameters: {
      includeGit: { type: 'boolean', description: 'Also show the current git branch/HEAD/dirty file count (default true)' }
    },
    output: OUTPUT,
    presentCall: present('查看接力状态'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const result = service.status()
      const text = args.includeGit === false
        ? result.text.split('\n').filter((line) => !line.startsWith('当前 git：')).join('\n')
        : result.text
      return ok(text, {
        summary: result.summary,
        paths: result.paths,
        cli: result.cli,
        packages: result.packages,
        lastExport: result.doc?.lastExport ?? null,
        lastImport: result.doc?.lastImport ?? null
      })
    })
  }))

  tools.push(defineTool({
    name: 'relay_capture',
    description:
      'Record a handoff checkpoint into the project ledger: merge progress (done/doing/todo/blocked), decisions, ideas, risks, open questions, next steps with acceptance criteria, constraints, key files, commands and a note for the next AI. Merges by text/id, never wipes existing history, and snapshots the git state. Use it at every meaningful milestone, before answering "where are we", and always before switching to another AI tool. Inputs are plain strings; "text — 验收: ..." is parsed into acceptance criteria.',
    parameters: {
      title: { type: 'string', description: '标题，例如「接通登录接口」。省略时自动命名为「检查点 N」' },
      goal: { type: 'string', description: '项目目标（一句话），会更新档案目标' },
      phase: { type: 'string', enum: PHASES, description: '当前阶段' },
      done: { type: 'array', items: { type: 'string' }, description: '已完成的事项，可带证据' },
      doing: { type: 'array', items: { type: 'string' }, description: '正在做的事项' },
      todo: { type: 'array', items: { type: 'string' }, description: '待办事项' },
      blocked: { type: 'array', items: { type: 'string' }, description: '被阻塞的事项' },
      decisions: { type: 'array', items: { type: 'string' }, description: '关键决策，格式「标题：决定与理由」' },
      ideas: { type: 'array', items: { type: 'string' }, description: '想法/增强' },
      risks: { type: 'array', items: { type: 'string' }, description: '风险/坑' },
      questions: { type: 'array', items: { type: 'string' }, description: '需要人或其他 AI 拍板的问题' },
      next: { type: 'array', items: { type: 'string' }, description: '下一步，格式「做什么 — 验收: 怎么算完成」' },
      constraints: { type: 'array', items: { type: 'string' }, description: '约束/已知坑，例如「不要改 auth.js 的结构」' },
      files: { type: 'array', items: { type: 'string' }, description: '关键文件，格式「路径 — 作用」' },
      deps: { type: 'array', items: { type: 'string' }, description: '关键依赖' },
      commands: { type: 'string', description: '可选，测试/构建命令速记，例如「test: npm test; build: npm run build」' },
      handoffNote: { type: 'string', description: '给下一个 AI 的叮嘱（语气像同事交接）' },
      includeDiff: { type: 'boolean', description: '是否把 git diff 一并存进快照（默认 false）' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: args.title ? `记录检查点：${args.title}` : '记录接力检查点', kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const input = { ...args }
      if (typeof args.commands === 'string' && args.commands.trim() !== '') {
        const commands = {}
        for (const part of args.commands.split(/[;；\n]/)) {
          const match = /^\s*(test|build|run|lint|install|测试|构建|运行|检查|安装)\s*[:：]\s*(.+)$/i.exec(part)
          if (match === null) continue
          const key = { 测试: 'test', 构建: 'build', 运行: 'run', 检查: 'lint', 安装: 'install' }[match[1]] ?? match[1].toLowerCase()
          commands[key] = match[2].trim()
        }
        input.commands = commands
      }
      const result = service.capture(input, { author: authorOf(exec) })
      return ok(result.text, { seq: result.seq, snapshot: result.snapshot, changed: result.changed })
    })
  }))

  tools.push(defineTool({
    name: 'relay_export',
    description:
      'Generate a portable handoff package for another AI tool: writes .relay/packages/<seq>-<slug>.md (human/AI pasteable, with a JSON appendix) plus .json and updates latest.md. Choose to=claude-code|cursor|codex|chatgpt|generic|windsurf|copilot so the resume instructions match the receiver. Use flavor=full and includeDiff=true only when the receiver cannot read the repo.',
    parameters: {
      to: { type: 'string', enum: TARGETS, description: '接收方工具，影响续作指令的写法' },
      flavor: { type: 'string', enum: ['compact', 'full'], description: 'compact 只给结论与下一步；full 带文件地图与 git 细节' },
      includeDiff: { type: 'boolean', description: '把 git diff 写进包（默认 false）' },
      title: { type: 'string', description: '自定义标题' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: `导出接力包${args.to ? ` → ${args.to}` : ''}`, kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const result = service.exportPackage({ ...args, author: authorOf(exec) })
      const preview = result.brief.length > 1600 ? `${result.brief.slice(0, 1600)}…` : result.brief
      return ok(`${result.text}\n\n— §0 续作指令预览 —\n${preview}`, {
        seq: result.package.seq,
        to: result.package.to,
        paths: result.paths,
        summary: result.package.summary,
        briefPreview: preview
      })
    })
  }))

  tools.push(defineTool({
    name: 'relay_import',
    description:
      'Import a handoff package produced by another AI tool back into the ledger: accepts raw JSON, a Markdown package with the relay JSON appendix, or a plain Markdown progress report (heuristic parse), or a file path inside the project. Merges by id/text with newest-wins, keeps both sides on id collisions, and reports added/updated/conflicts. Use dryRun=true to preview first.',
    parameters: {
      source: { type: 'string', description: '接力包文本，或项目内文件路径（如 .relay/packages/latest.md）；与 file 二选一' },
      file: { type: 'string', description: '项目内的汇报文件路径，适合用户把对方的回复存成文件的情况' },
      mode: { type: 'string', enum: ['merge', 'replace'], description: 'merge 只增改不删除；replace 用对方的档案整体覆盖本地状态' },
      dryRun: { type: 'boolean', description: '只预演不写入' }
    },
    output: OUTPUT,
    presentCall: present('导入接力包'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const source = typeof args.source === 'string' && args.source.trim() !== '' ? args.source : args.file
      if (typeof source !== 'string' || source.trim() === '') {
        return fail('missing_source', '需要 source（文本）或 file（项目内文件路径）')
      }
      const result = service.importPackage({ source, mode: args.mode, dryRun: args.dryRun, author: authorOf(exec) })
      return ok(result.text, { report: result.report, dryRun: result.dryRun === true })
    })
  }))

  tools.push(defineTool({
    name: 'relay_exploit',
    description:
      'Universal rescue entry for "that AI cannot export its progress" (any web assistant, a tool on someone else\'s machine, a closed session, a model with no repo access). Returns a paste-ready "receipt prompt" to send to the source AI, optionally imports the report the user already has (text or file), and optionally infers a minimal ledger from the code + git state labelled "unconfirmed". Use this instead of guessing when the user says 导出不了/拿不到记录/只在对话里/换电脑了.',
    parameters: {
      from: { type: 'string', description: '来源工具名，例如「某网页版助手」「另一个电脑上的 AI」' },
      goal: { type: 'string', description: '项目目标（会写进提示词与档案）' },
      text: { type: 'string', description: '用户手上已有的汇报原文（可选，给了就直接解析合并）' },
      file: { type: 'string', description: '汇报文件路径（可选，与 text 二选一）' },
      infer: { type: 'boolean', description: '从代码与 git 现场反推一版最小档案（默认：没有原文时自动反推）' },
      lang: { type: 'string', enum: ['zh', 'en'], description: '回执提示词语言，默认 zh' },
      dryRun: { type: 'boolean', description: '导入部分只预演' }
    },
    output: OUTPUT,
    presentCall: present('抢救外部 AI 的进度'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const result = service.exploit({ ...args, author: authorOf(exec) })
      return ok(result.text, {
        prompt: result.prompt,
        report: result.report,
        unparsed: result.unparsed,
        inferred: result.inferred
      })
    })
  }))

  tools.push(defineTool({
    name: 'relay_brief',
    description:
      'Build the resume prompt ("续作指令") for another AI from the current ledger, without exporting files. Fits a character budget by dropping low-value sections. With write=claude|agents|cursor|copilot|gemini it also injects the prompt into that tool\'s rule file as a managed block (idempotent). Use when the user wants to paste a prompt into Cursor/Claude/ChatGPT or keep AI rule files in sync.',
    parameters: {
      target: { type: 'string', enum: TARGETS, description: '接收方工具' },
      budget: { type: 'integer', description: '字符预算，默认 6000' },
      write: { type: 'string', enum: [...Object.keys(DOC_TARGETS), 'none'], description: '同时写入哪个规则文件' }
    },
    output: OUTPUT,
    presentCall: present('生成续作指令'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const write = args.write === 'none' ? '' : args.write
      const result = service.brief({ ...args, write, author: authorOf(exec) })
      return ok(result.written ? `${result.text}\n\n已写入：${result.written.path}（${result.written.action}）` : result.text, {
        target: args.target ?? 'generic',
        written: result.written ?? null
      })
    })
  }))

  tools.push(defineTool({
    name: 'relay_handoff',
    description:
      'One-shot handoff: capture the given progress as a checkpoint, export the package for the target tool, and optionally inject the resume prompt into a rule file (doc=claude|agents|cursor|copilot|gemini). This is the tool to call when the user says "把这个项目交给 Cursor/Claude Code 继续" or "我先换工具了".',
    parameters: {
      to: { type: 'string', enum: TARGETS, description: '接收方工具' },
      title: { type: 'string', description: '本次交接标题' },
      goal: { type: 'string', description: '项目目标' },
      phase: { type: 'string', enum: PHASES, description: '当前阶段' },
      done: { type: 'array', items: { type: 'string' } },
      doing: { type: 'array', items: { type: 'string' } },
      todo: { type: 'array', items: { type: 'string' } },
      blocked: { type: 'array', items: { type: 'string' } },
      decisions: { type: 'array', items: { type: 'string' } },
      ideas: { type: 'array', items: { type: 'string' } },
      risks: { type: 'array', items: { type: 'string' } },
      questions: { type: 'array', items: { type: 'string' } },
      next: { type: 'array', items: { type: 'string' } },
      constraints: { type: 'array', items: { type: 'string' } },
      files: { type: 'array', items: { type: 'string' } },
      handoffNote: { type: 'string' },
      doc: { type: 'string', enum: [...Object.keys(DOC_TARGETS), 'none'], description: '同时把续作指令写进哪个规则文件' },
      includeDiff: { type: 'boolean' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: `交接${args.to ? ` → ${args.to}` : ''}`, kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const result = service.handoff({ ...args, author: authorOf(exec) })
      return ok(result.text, {
        seq: result.export.package.seq,
        to: result.export.package.to,
        paths: result.export.paths,
        written: result.written,
        changed: result.capture.changed
      })
    })
  }))

  tools.push(defineTool({
    name: 'relay_idea',
    description:
      'Track ideas, risks, questions and enhancements that must survive the handoff but are not yet tasks. action=add requires text; promote turns an idea into an accepted next step with optional acceptance criteria; list/update/drop manage existing items. Priority P0 (must not lose) to P3 (someday).',
    parameters: {
      action: { type: 'string', required: true, enum: ['add', 'list', 'update', 'drop', 'promote'] },
      id: { type: 'string', description: '想法 id，例如 i3（update/drop/promote 必填）' },
      text: { type: 'string', description: '想法内容' },
      kind: { type: 'string', enum: IDEA_KINDS },
      priority: { type: 'string', enum: PRIORITIES },
      status: { type: 'string', enum: ITEM_STATUSES },
      acceptance: { type: 'string', description: 'promote 时新下一步的验收标准' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: args.action === 'add' ? '记录想法' : `想法：${args.action}`, kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      if (args.action === 'add' && (typeof args.text !== 'string' || args.text.trim() === '')) {
        return fail('missing_text', 'idea add 需要 text')
      }
      return service.idea({ ...args, author: authorOf(exec) })
    })
  }))

  tools.push(defineTool({
    name: 'relay_next',
    description:
      'Manage the next-step queue with acceptance criteria: add/list/update/complete/drop. complete also appends a done progress entry so the handoff reflects it. This is the list the next AI is told to work through, so keep it small and concrete.',
    parameters: {
      action: { type: 'string', required: true, enum: ['add', 'list', 'update', 'complete', 'drop'] },
      id: { type: 'string', description: '下一步 id，例如 n2' },
      text: { type: 'string', description: '要做什么（结果导向，一句话）' },
      acceptance: { type: 'string', description: '怎么算完成' },
      priority: { type: 'string', enum: PRIORITIES },
      evidence: { type: 'string', description: 'complete 时的完成证据' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: `下一步：${args.action}`, kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      return service.next({ ...args, author: authorOf(exec) })
    })
  }))

  tools.push(defineTool({
    name: 'relay_decide',
    description:
      'Record an architecture/implementation decision with why/alternatives/consequences so the next AI does not silently undo it. Prefer this over stuffing decisions into relay_capture when the tradeoff matters.',
    parameters: {
      title: { type: 'string', description: '决策标题（省略时取 decision 前 40 字）' },
      decision: { type: 'string', required: true, description: '决定了什么' },
      why: { type: 'string', description: '为什么这样定' },
      alternatives: { type: 'string', description: '考虑过但没选的方案' },
      consequences: { type: 'string', description: '代价/后续影响' }
    },
    output: OUTPUT,
    presentCall: present('记录关键决策'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      return service.decide({ ...args, author: authorOf(exec) })
    })
  }))

  tools.push(defineTool({
    name: 'relay_log',
    description:
      'Inspect handoff history: timeline (checkpoints + operation log), show one checkpoint by id, or search across progress/decisions/ideas/questions/next. Use it to answer "上次做到哪儿了 / 我们为什么这么改".',
    parameters: {
      action: { type: 'string', enum: ['timeline', 'show', 'search'], description: '默认 timeline' },
      id: { type: 'string', description: 'show 时的检查点 id，例如 cp-3' },
      query: { type: 'string', description: 'search 关键词' },
      limit: { type: 'integer', description: '返回条数，默认 12' }
    },
    output: OUTPUT,
    presentCall: present('查看接力历史'),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      return service.log(args)
    })
  }))

  tools.push(defineTool({
    name: 'relay_doc',
    description:
      'Write or remove the managed resume-prompt block in an AI rule file: claude→CLAUDE.md, agents→AGENTS.md, cursor→.cursor/rules/relay.mdc, copilot→.github/copilot-instructions.md, gemini→GEMINI.md, or a custom relative path. Idempotent (markers dsh-relay:begin/end); the rest of the file is untouched. Use it so tools that auto-read rule files always have fresh context.',
    parameters: {
      target: { type: 'string', required: true, enum: [...Object.keys(DOC_TARGETS), 'custom'], description: '规则文件目标' },
      path: { type: 'string', description: 'target=custom 时的相对路径' },
      refresh: { type: 'boolean', description: 'true=按最新档案重新生成续作指令（默认复用已生成的指令）' },
      remove: { type: 'boolean', description: '移除托管区块' }
    },
    output: OUTPUT,
    presentCall: (args) => ({ card: 'generic', title: `同步规则文件：${args.target}`, kind: 'other', rawInput: args }),
    execute: (args, exec) => guard(async () => {
      const service = serviceFor(exec)
      const target = args.target === 'custom' ? (args.path ?? '') : args.target
      if (target === '') return fail('missing_target', 'target=custom 时需要 path')
      const brief = args.refresh === true ? service.brief({ target: 'generic' }).brief : ''
      const written = service.writeDocTarget(target, { brief, remove: args.remove === true })
      return ok(`规则文件${written.action === 'created' ? '已创建' : written.action === 'removed' ? '已移除' : written.action === 'block-removed' ? '已移除托管区块' : '已更新'}：${written.path}`, { written })
    })
  }))

  return tools
}

function authorOf(exec) {
  const model = exec?.agent?.model?.id ?? exec?.agent?.session?.header?.model
  const session = exec?.agent?.session?.header?.id
  return {
    tool: 'dsh',
    agent: typeof model === 'string' ? model : '',
    session: typeof session === 'string' ? session : ''
  }
}
