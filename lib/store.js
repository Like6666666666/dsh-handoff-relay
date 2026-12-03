/**
 * 接力档案的落盘层：`.relay/relay.json`、接力包目录、原子写入与简易文件锁。
 *
 * 数据放在项目里（而不是 DSH 的私有目录）是刻意的：Cursor、Claude Code、
 * Codex CLI 这些「外部 AI 软件」往往只有项目目录的读写权限，把接力档案放在
 * 仓库里，它们不用安装任何东西也能读到最新进度。
 *
 * @module dsh-handoff-relay/store
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { emptyDoc, normalizeDoc, nowIso, slugify, str } from './model.js'

/** 默认档案目录名。 */
export const RELAY_DIR = '.relay'
const LOCK_STALE_MS = 30_000
const LOCK_RETRIES = 40
const LOCK_SLEEP_MS = 25

/** 可预期的使用错误（区别于真正的程序 bug）。 */
export class RelayError extends Error {
  /**
   * @param {string} code 机器可读的错误码
   * @param {string} message 给人和模型看的中文说明
   */
  constructor(code, message) {
    super(message)
    this.name = 'RelayError'
    this.code = code
  }
}

/** 项目结构变化后，所有路径集中在这里推导，避免各处拼字符串。 */
export function relayPaths(root, dirName = RELAY_DIR) {
  const base = resolve(root)
  const dir = resolve(base, dirName)
  return {
    root: base,
    dir,
    state: join(dir, 'relay.json'),
    packages: join(dir, 'packages'),
    readme: join(dir, 'README.md'),
    lock: join(dir, '.lock')
  }
}

/** 项目名：优先 package.json，其次目录名。 */
export function projectName(root) {
  try {
    const raw = readFileSync(join(root, 'package.json'), 'utf8')
    const pkg = JSON.parse(raw)
    if (typeof pkg.name === 'string' && pkg.name.trim() !== '') return pkg.name.trim()
  } catch {
    // 没有 package.json 或不是 JSON：退回目录名。
  }
  return basename(resolve(root)) || 'project'
}

function ensureDir(path) {
  mkdirSync(path, { recursive: true })
}

function atomicWrite(path, content) {
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, content, 'utf8')
  renameSync(temp, path)
}

/** 读档案；文件缺失返回 null，文件损坏抛 RelayError（附备份路径）。 */
export function readDoc(paths) {
  if (!existsSync(paths.state)) return null
  let raw
  try {
    raw = readFileSync(paths.state, 'utf8')
  } catch (error) {
    throw new RelayError('read_failed', `读不到接力档案 ${paths.state}：${error.message}`)
  }
  try {
    const parsed = JSON.parse(raw)
    return normalizeDoc(parsed, { name: projectName(paths.root), root: paths.root })
  } catch (error) {
    const backup = `${paths.state}.corrupt-${Date.now()}`
    try {
      renameSync(paths.state, backup)
    } catch {
      // 备份失败不影响报错。
    }
    throw new RelayError(
      'corrupt_state',
      `接力档案不是合法 JSON，已备份到 ${backup}，请用 relay_capture 重新建立：${error.message}`
    )
  }
}

/** 保存档案（原子写）。 */
export function saveDoc(paths, doc) {
  ensureDir(paths.dir)
  const payload = { ...doc, schema: doc.schema ?? 'dsh.handoff-relay/1', savedAt: nowIso() }
  atomicWrite(paths.state, `${JSON.stringify(payload, null, 2)}\n`)
  return paths.state
}

/** 首次使用时建立档案目录与说明文件。 */
export function initRelay(paths, options = {}) {
  ensureDir(paths.dir)
  ensureDir(paths.packages)
  if (!existsSync(paths.readme)) {
    writeFileSync(paths.readme, renderRelayReadme(options), 'utf8')
  }
  if (!existsSync(paths.state)) {
    const doc = emptyDoc({ name: str(options.name) || projectName(paths.root), root: paths.root, goal: str(options.goal) }, nowIso(options.at))
    saveDoc(paths, doc)
    return { doc, created: true }
  }
  return { doc: readDoc(paths), created: false }
}

function renderRelayReadme() {
  return `# .relay —— AI 开发接力档案

这个目录由 dsh-handoff-relay 维护，用纯文本记录「开发到哪儿了、为什么这么做、
下一步做什么」，让不同的 AI 软件（DeepSeek Harness / Claude Code / Cursor /
Codex / ChatGPT …）可以接着上一个人继续干活。

## 给外部 AI 的读法

1. 先读 \`relay.json\`：\`goal\`、\`phase\`、\`state.next\`、\`state.handoffNote\` 是必读项。
2. 读 \`packages/latest.md\`：人类可读的完整接力包，含「续作指令」。
3. 动手前先跑一遍 \`state.commands\` 里的验证命令，确认基线通过。

## 给外部 AI 的写法

- 有 shell：\`node .relay/tools/relay.mjs capture --done "..." --next "..." --note "..."\`，
  或者在 dsh-handoff-relay 插件里调用 \`relay_capture\` 工具。
- 没有 shell：把你的进度按 \`packages/latest.md\` 的章节格式写回来，粘贴给接力方导入。

## 约定

- 档案只增不删：已完成/已决策的内容会被后续检查点保留。
- 不要手改 \`relay.json\` 的结构，用工具或 CLI 写入。
- \`packages/\` 里的文件可以随仓库提交，方便换机器继续。
`
}

/** 简单的目录锁：mkdir 原子性足够，锁超时自动清理。 */
export function withLock(paths, fn) {
  ensureDir(paths.dir)
  const deadline = Date.now() + LOCK_RETRIES * LOCK_SLEEP_MS
  let acquired = false
  while (!acquired) {
    try {
      mkdirSync(paths.lock)
      writeFileSync(join(paths.lock, 'owner'), `${process.pid} ${new Date().toISOString()}\n`, 'utf8')
      acquired = true
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      let age = 0
      try {
        age = Date.now() - statSync(paths.lock).mtimeMs
      } catch {
        age = 0
      }
      if (age > LOCK_STALE_MS) {
        try {
          rmSync(paths.lock, { recursive: true, force: true })
        } catch {
          // 抢锁失败就让下一轮重试。
        }
        continue
      }
      if (Date.now() > deadline) {
        throw new RelayError('locked', `接力档案被另一个进程占用（${paths.lock}），稍后重试；如果确认没有其它进程，删掉该目录即可。`)
      }
      sleep(LOCK_SLEEP_MS)
    }
  }
  try {
    return fn()
  } finally {
    try {
      rmSync(paths.lock, { recursive: true, force: true })
    } catch {
      // 清理失败不影响结果。
    }
  }
}

function sleep(ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    // 同步忙等：锁窗口只有毫秒级，避免引入异步复杂度。
  }
}

/**
 * 写接力包：同时落 `.md`（给人/外部 AI 粘贴）、`.json`（给导入）、`latest.md`（固定入口）。
 * @returns {{markdownPath: string, jsonPath: string, latestPath: string}}
 */
export function writePackageFiles(paths, { seq, slug, markdown, json, at = nowIso() }) {
  ensureDir(paths.packages)
  const stamp = at.replace(/[:.]/g, '-')
  const base = `${String(seq).padStart(3, '0')}-${slugify(slug, 'relay')}-${stamp}`
  const markdownPath = join(paths.packages, `${base}.md`)
  const jsonPath = join(paths.packages, `${base}.json`)
  atomicWrite(markdownPath, markdown)
  atomicWrite(jsonPath, `${JSON.stringify(json, null, 2)}\n`)
  const latestPath = join(paths.packages, 'latest.md')
  atomicWrite(latestPath, markdown)
  atomicWrite(join(paths.packages, 'latest.json'), `${JSON.stringify(json, null, 2)}\n`)
  return { markdownPath, jsonPath, latestPath }
}

/** 列出历史接力包（按文件名排序，最新的在最后）。 */
export function listPackages(paths, limit = 20) {
  if (!existsSync(paths.packages)) return []
  return readdirSync(paths.packages)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .slice(-limit)
    .map((name) => ({
      name,
      path: join(paths.packages, name),
      size: (() => {
        try {
          return statSync(join(paths.packages, name)).size
        } catch {
          return 0
        }
      })()
    }))
}

/** 读取一个接力包文件（支持相对 `.relay/packages` 的文件名）。 */
export function readPackageText(paths, nameOrPath) {
  const candidates = [
    resolve(paths.root, nameOrPath),
    join(paths.packages, nameOrPath),
    join(paths.dir, nameOrPath)
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return readFileSync(candidate, 'utf8')
  }
  throw new RelayError('package_not_found', `找不到接力包：${nameOrPath}（已尝试 ${candidates.join('、')}）`)
}

export { atomicWrite }
