#!/usr/bin/env node
/**
 * dsh-handoff-relay 的独立命令行：不需要 DSH、不需要安装依赖，任何能跑
 * `node` 的 AI 软件（Claude Code / Cursor / Codex CLI / Windsurf …）都可以
 * 直接用它读写项目的接力档案。
 *
 * 用法：
 *   node relay.mjs status
 *   node relay.mjs capture --done "登录接口完成" --next "补错误处理 — 验收: 401 有提示"
 *   node relay.mjs export --to cursor --diff
 *   node relay.mjs import .relay/packages/latest.md
 *   node relay.mjs brief --target claude-code --write claude
 *
 * 约定：数据都在 <root>/.relay/ 下，纯文本、可提交、可 diff。
 */

import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { RelayService, DOC_TARGETS } from './lib/service.js'
import { IDEA_KINDS, ITEM_STATUSES, PHASES, PRIORITIES, VERSION } from './lib/model.js'

const REPEATABLE = new Set([
  'done', 'doing', 'todo', 'blocked',
  'decision', 'idea', 'risk', 'question', 'next',
  'constraint', 'file', 'dep'
])

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const body = arg.slice(2)
    const eq = body.indexOf('=')
    let name = eq === -1 ? body : body.slice(0, eq)
    let value = eq === -1 ? undefined : body.slice(eq + 1)
    if (value === undefined) {
      const nextArg = argv[index + 1]
      if (nextArg !== undefined && !nextArg.startsWith('--')) {
        value = nextArg
        index += 1
      } else {
        value = true
      }
    }
    const key = name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    if (REPEATABLE.has(key)) {
      flags[key] = flags[key] ?? []
      flags[key].push(value)
    } else if (flags[key] !== undefined) {
      // 非数组型参数重复出现时以最后一次为准（与多数 CLI 一致），避免 pickFlag 取到数组。
      flags[key] = Array.isArray(flags[key]) ? [...flags[key], value] : value
    } else {
      flags[key] = value
    }
  }
  return { flags, positional }
}

function help() {
  return `dsh-handoff-relay ${VERSION} —— 让开发进度与想法在 AI 软件之间接力

用法：node relay.mjs [--root <项目目录>] [--json] <命令> [选项]

命令：
  init                       建立 .relay 档案（一般不用手动跑）
  status                     看当前接力状态（阶段/进度/下一步/最近交接）
  capture                    记录一个检查点（增量合并，不覆盖已有内容）
      --title "…"  本次标题        --goal "…"     项目目标
      --phase implementing        阶段：${PHASES.join('/')}
      --done "…" --doing "…" --todo "…" --blocked "…"   进度（可重复）
      --decision "标题：决定+理由"  --idea "…" --risk "…" --question "…"（可重复）
      --next "做什么 — 验收: 怎么算完成"（可重复）
      --constraint "…" --file "路径 — 作用" --test "命令" --build "命令" --run "命令"
      --note "给下一个 AI 的叮嘱"   --diff        同时把 git diff 写进快照
  export                     生成接力包（.relay/packages/*.md + latest.md）
      --to claude-code|cursor|codex|chatgpt|generic|windsurf|copilot
      --flavor compact|full    --diff 附带 diff    --stdout 只把 Markdown 打到标准输出
  import <文件|->            导入另一个 AI 交回来的接力包（JSON 或 Markdown）
      --file <路径>            同上，但可以配合 --text / 只有文件时使用
      --text "…"               直接导入粘贴过来的原文
      --mode merge|replace     --dry-run 只预演
  exploit                    通用抢救入口：给出「回执提示词」+ 可选直接导入原文 + 可从代码反推
      --from "某网页版助手"    --goal "…"  --text "…" --file <路径>
      --infer / --no-infer     是否从代码现场反推一版（默认：没有原文时自动反推）
      --lang en               英文提示词
      --dry-run
  brief                      只生成"续作指令"
      --target <同上> --budget 6000 --write claude|agents|cursor|copilot|gemini|<相对路径>
  handoff                    一步完成：capture + export（+ --doc 写入目标文件）
  idea add|list|update|drop|promote   想法/风险/问题
      --text "…" --kind idea|risk|question|decision|bug|enhancement
      --priority P0|P1|P2|P3 --id i1 --status open|adopted|dropped
      promote 时用 --acceptance "…" 变成带验收的下一步
  next add|list|update|complete|drop  下一步清单
      --text "…" --acceptance "…" --priority P0-P3 --id n1 --evidence "…"
  decide --decision "…" [--title] [--why] [--alternatives] [--consequences]
  log [--limit 12] [--show cp-3] [--search 关键词]
  doc <claude|agents|cursor|copilot|gemini|路径> [--remove]  写入/移除托管区块
  packages [--limit 10]      列出历史接力包
  version                    版本

示例：
  # 在 Cursor / Claude Code 里接手上一个 AI 的活
  node .relay/tools/relay.mjs status
  node .relay/tools/relay.mjs brief --target cursor --stdout

  # 做完一段，把进度和想法交回去
  node .relay/tools/relay.mjs capture --title "接通登录" \\
    --done "登录接口 + 单元测试" --idea "把 token 存 keychain（P1）" \\
    --next "补 401 提示 — 验收: 错误码映射用例通过" --note "别再改 auth.js 的结构"
  node .relay/tools/relay.mjs export --to claude-code

环境变量：RELAY_ROOT 指定项目根目录（等价 --root）。`
}

function buildService(flags) {
  const root = typeof flags.root === 'string' ? resolve(flags.root) : process.env.RELAY_ROOT ? resolve(process.env.RELAY_ROOT) : process.cwd()
  return new RelayService({ root, dirName: typeof flags.dir === 'string' ? flags.dir : '.relay' })
}

function toArray(value) {
  if (value === undefined || value === true) return []
  return Array.isArray(value) ? value.filter((item) => item !== true) : [value]
}

/**
 * 读 --file 指定的文件：先按当前目录找，再按项目根找。
 * 用户常常在别的目录敲命令，而汇报文件放在项目里，两种都要能读。
 */
function readInputFile(fileArg, projectRoot) {
  const candidates = isAbsolute(fileArg) ? [fileArg] : [resolve(fileArg), resolve(projectRoot, fileArg)]
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, 'utf8')
    } catch {
      // 继续尝试下一个候选路径。
    }
  }
  throw Object.assign(new Error(`读不到文件：${fileArg}（已尝试 ${candidates.join('、')}）`), { code: 'file_not_found' })
}

function pickFlag(flags, key) {
  const value = flags[key]
  if (value === undefined || value === true) return ''
  return Array.isArray(value) ? String(value[value.length - 1]) : String(value)
}

function captureInput(flags) {
  const input = {}
  const title = pickFlag(flags, 'title')
  if (title !== '') input.title = title
  const goal = pickFlag(flags, 'goal')
  if (goal !== '') input.goal = goal
  const phase = pickFlag(flags, 'phase')
  if (PHASES.includes(phase)) input.phase = phase
  const FIELD_MAP = {
    done: 'done',
    doing: 'doing',
    todo: 'todo',
    blocked: 'blocked',
    decision: 'decisions',
    idea: 'ideas',
    risk: 'risks',
    question: 'questions',
    next: 'next',
    constraint: 'constraints',
    file: 'files',
    dep: 'deps'
  }
  for (const [key, field] of Object.entries(FIELD_MAP)) {
    const values = toArray(flags[key])
    if (values.length > 0) input[field] = values
  }
  const commands = {}
  for (const key of ['test', 'build', 'run', 'lint', 'install']) {
    const value = pickFlag(flags, key)
    if (value !== '') commands[key] = value
  }
  if (Object.keys(commands).length > 0) input.commands = commands
  const note = pickFlag(flags, 'note')
  if (note !== '') input.handoffNote = note
  if (typeof flags.fromJson === 'string') {
    const raw = flags.fromJson === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(flags.fromJson), 'utf8')
    Object.assign(input, JSON.parse(raw))
  }
  return input
}

function print(value, json) {
  if (json) {
    const { text, ok, ...rest } = value
    process.stdout.write(`${JSON.stringify({ ok: ok !== false, ...rest }, null, 2)}\n`)
    return
  }
  process.stdout.write(`${value.text ?? ''}\n`)
}

function fail(error, json) {
  const code = error?.code ?? 'error'
  const message = error instanceof Error ? error.message : String(error)
  if (json) process.stderr.write(`${JSON.stringify({ ok: false, code, message }, null, 2)}\n`)
  else process.stderr.write(`✗ ${code}: ${message}\n`)
  process.exitCode = 1
}

async function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2))
  const json = flags.json === true
  const command = positional[0] ?? (flags.help === true || flags.h === true ? 'help' : 'status')
  const service = buildService(flags)

  switch (command) {
    case 'help': {
      process.stdout.write(`${help()}\n`)
      return
    }
    case 'version': {
      process.stdout.write(`${VERSION}\n`)
      return
    }
    case 'init': {
      const { doc, created } = service.ensure()
      const tools = service.installTools(true)
      print({
        ok: true,
        text: created ? `已建立接力档案：${service.paths.state}` : `接力档案已存在：${service.paths.state}`,
        doc,
        tools
      }, json)
      return
    }
    case 'status': {
      print(service.status(), json)
      return
    }
    case 'capture': {
      print(service.capture(captureInput(flags), { author: { tool: 'cli', agent: pickFlag(flags, 'agent') } }), json)
      return
    }
    case 'export': {
      const result = service.exportPackage({
        to: pickFlag(flags, 'to') || 'generic',
        flavor: pickFlag(flags, 'flavor') || 'compact',
        includeDiff: flags.diff === true,
        title: pickFlag(flags, 'title'),
        agent: pickFlag(flags, 'agent')
      })
      if (flags.stdout === true) {
        process.stdout.write(result.markdown)
        return
      }
      print(result, json)
      return
    }
    case 'import': {
      let source = positional[1] ?? ''
      if (source === '-') source = readFileSync(0, 'utf8')
      const fileArg = pickFlag(flags, 'file')
      if (source === '' && fileArg !== '') source = readInputFile(fileArg, service.root)
      const textArg = pickFlag(flags, 'text')
      if (source === '' && textArg !== '') source = textArg
      print(
        service.importPackage({
          source,
          mode: pickFlag(flags, 'mode') || 'merge',
          dryRun: flags.dryRun === true,
          author: { tool: 'cli', agent: pickFlag(flags, 'agent') }
        }),
        json
      )
      return
    }
    case 'exploit': {
      const result = service.exploit({
        text: pickFlag(flags, 'text'),
        file: pickFlag(flags, 'file'),
        from: pickFlag(flags, 'from'),
        goal: pickFlag(flags, 'goal'),
        projectName: pickFlag(flags, 'project-name'),
        lang: pickFlag(flags, 'lang') === 'en' ? 'en' : 'zh',
        infer: flags.infer === true ? true : flags.noInfer === true ? false : undefined,
        dryRun: flags.dryRun === true
      })
      process.stdout.write(`${result.text}\n`)
      return
    }
    case 'brief': {
      const result = service.brief({
        target: pickFlag(flags, 'target') || pickFlag(flags, 'to') || 'generic',
        budget: Number(pickFlag(flags, 'budget')) || undefined,
        write: pickFlag(flags, 'write')
      })
      if (flags.stdout === true || result.written === undefined || result.written === null) {
        process.stdout.write(`${result.brief}\n`)
        return
      }
      print(result, json)
      return
    }
    case 'handoff': {
      print(
        service.handoff({
          ...captureInput(flags),
          to: pickFlag(flags, 'to') || 'generic',
          includeDiff: flags.diff === true,
          doc: pickFlag(flags, 'doc'),
          agent: pickFlag(flags, 'agent'),
          author: { tool: 'cli', agent: pickFlag(flags, 'agent') }
        }),
        json
      )
      return
    }
    case 'idea': {
      const action = positional[1] ?? 'list'
      print(
        service.idea({
          action,
          id: pickFlag(flags, 'id'),
          text: pickFlag(flags, 'text'),
          kind: IDEA_KINDS.includes(pickFlag(flags, 'kind')) ? pickFlag(flags, 'kind') : undefined,
          priority: PRIORITIES.includes(pickFlag(flags, 'priority')) ? pickFlag(flags, 'priority') : undefined,
          status: ITEM_STATUSES.includes(pickFlag(flags, 'status')) ? pickFlag(flags, 'status') : undefined,
          acceptance: pickFlag(flags, 'acceptance'),
          nextText: pickFlag(flags, 'next-text'),
          author: { tool: 'cli', agent: pickFlag(flags, 'agent') }
        }),
        json
      )
      return
    }
    case 'next': {
      const action = positional[1] ?? 'list'
      print(
        service.next({
          action,
          id: pickFlag(flags, 'id'),
          text: pickFlag(flags, 'text'),
          acceptance: pickFlag(flags, 'acceptance'),
          evidence: pickFlag(flags, 'evidence'),
          priority: PRIORITIES.includes(pickFlag(flags, 'priority')) ? pickFlag(flags, 'priority') : undefined,
          status: ITEM_STATUSES.includes(pickFlag(flags, 'status')) ? pickFlag(flags, 'status') : undefined,
          author: { tool: 'cli', agent: pickFlag(flags, 'agent') }
        }),
        json
      )
      return
    }
    case 'decide': {
      print(
        service.decide({
          title: pickFlag(flags, 'title'),
          decision: pickFlag(flags, 'decision'),
          why: pickFlag(flags, 'why'),
          alternatives: pickFlag(flags, 'alternatives'),
          consequences: pickFlag(flags, 'consequences'),
          author: { tool: 'cli', agent: pickFlag(flags, 'agent') }
        }),
        json
      )
      return
    }
    case 'log': {
      print(
        service.log({
          action: flags.show !== undefined ? 'show' : flags.search !== undefined ? 'search' : 'timeline',
          id: pickFlag(flags, 'show'),
          query: pickFlag(flags, 'search'),
          limit: Number(pickFlag(flags, 'limit')) || undefined
        }),
        json
      )
      return
    }
    case 'doc': {
      const target = positional[1] ?? ''
      if (target === '') throw Object.assign(new Error(`需要目标：${Object.keys(DOC_TARGETS).join('、')} 或一个相对路径`), { code: 'missing_target' })
      const brief = pickFlag(flags, 'brief') || (flags.refresh === true ? service.brief({ target: 'generic' }).brief : '')
      const result = service.writeDocTarget(target, { brief, remove: flags.remove === true })
      const labels = { created: '已创建', updated: '已更新', removed: '已移除', 'block-removed': '已移除托管区块' }
      print({ ok: true, text: `${labels[result.action] ?? result.action}：${result.path}`, ...result }, json)
      return
    }
    case 'packages': {
      const items = service.packages(Number(pickFlag(flags, 'limit')) || 10)
      const lines = items.length === 0 ? ['（还没有导出过接力包）'] : items.map((item) => `- ${item.name}（${(item.size / 1024).toFixed(1)} KB）`)
      print({ ok: true, text: lines.join('\n'), packages: items }, json)
      return
    }
    default: {
      process.stderr.write(`未知命令：${command}\n\n${help()}\n`)
      process.exitCode = 2
    }
  }
}

main().catch((error) => fail(error, parseArgs(process.argv.slice(2)).flags.json === true))
