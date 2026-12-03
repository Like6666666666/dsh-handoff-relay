/**
 * 项目现场采集：git 状态、改动文件、包管理器与可用命令、语言分布。
 *
 * 采集只读、可失败：任何 git 命令出错都不会让接力中断，只会把原因
 * 记在返回值的 `error` 字段里。这样在非 git 项目、超大仓库、或没有 git
 * 的机器上，接力包依然能生成。
 *
 * @module dsh-handoff-relay/capture
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const GIT_TIMEOUT_MS = 6000
const GIT_MAX_BUFFER = 4 * 1024 * 1024

function git(root, args, options = {}) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_PAGER: 'cat'
    },
    windowsHide: true
  }).trimEnd()
}

function tryGit(root, args, options) {
  try {
    return git(root, args, options)
  } catch {
    return null
  }
}

function clipText(text, max) {
  if (text === null || text === undefined) return ''
  return text.length > max ? `${text.slice(0, max)}\n…（已截断，共 ${text.length} 字符）` : text
}

/**
 * 采集 git 现场。
 * @param {string} root 项目根目录
 * @param {{includeDiff?: boolean, maxDiffBytes?: number, maxCommits?: number, maxFiles?: number}} options
 * @returns {object|null}
 */
export function scanGit(root, options = {}) {
  const includeDiff = options.includeDiff === true
  const maxDiffBytes = options.maxDiffBytes ?? 24_000
  const maxCommits = options.maxCommits ?? 5
  const maxFiles = options.maxFiles ?? 200

  const inside = tryGit(root, ['rev-parse', '--is-inside-work-tree'])
  if (inside !== 'true') return null

  const branch = tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']) ?? ''
  const head = tryGit(root, ['rev-parse', '--short', 'HEAD']) ?? ''
  const headSubject = tryGit(root, ['log', '-1', '--pretty=format:%s']) ?? ''
  const commitCountRaw = tryGit(root, ['rev-list', '--count', 'HEAD'])
  const commitCount = commitCountRaw === null ? 0 : Number(commitCountRaw) || 0

  const logRaw = tryGit(root, ['log', `-n${maxCommits}`, '--pretty=format:%h%x1f%ad%x1f%s', '--date=short'])
  const lastCommits = (logRaw === null ? [] : logRaw.split('\n'))
    .filter((line) => line.includes('\x1f'))
    .map((line) => {
      const [sha, date, subject] = line.split('\x1f')
      return { sha: sha ?? '', date: date ?? '', subject: subject ?? '' }
    })

  const statusRaw = tryGit(root, ['status', '--porcelain=v1', '--untracked-files=normal'])
  const dirty = (statusRaw === null ? [] : statusRaw.split('\n'))
    .filter((line) => line.length > 3)
    .map((line) => ({ code: line.slice(0, 2), path: line.slice(3).trim() }))
    .slice(0, maxFiles)

  const stagedStat = tryGit(root, ['diff', '--cached', '--stat'])
  const worktreeStat = tryGit(root, ['diff', '--stat'])
  const diffStat = [stagedStat, worktreeStat]
    .filter((part) => part !== null && part !== '')
    .join('\n')
    .trim()

  let diff = ''
  if (includeDiff) {
    const staged = tryGit(root, ['diff', '--cached'], { timeoutMs: 10_000 })
    const worktree = tryGit(root, ['diff'], { timeoutMs: 10_000 })
    diff = clipText([staged, worktree].filter((part) => part !== null && part !== '').join('\n'), maxDiffBytes)
  }

  return {
    branch,
    head,
    headSubject,
    commits: commitCount,
    lastCommits,
    dirtyFiles: dirty,
    dirtyCount: dirty.length,
    diffStat,
    diff,
    capturedAt: new Date().toISOString()
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function detectPackageManager(root) {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return { name: 'pnpm', run: 'pnpm run', test: 'pnpm test' }
  if (existsSync(join(root, 'yarn.lock'))) return { name: 'yarn', run: 'yarn', test: 'yarn test' }
  if (existsSync(join(root, 'bun.lockb')) || existsSync(join(root, 'bun.lock'))) return { name: 'bun', run: 'bun run', test: 'bun test' }
  if (existsSync(join(root, 'package-lock.json'))) return { name: 'npm', run: 'npm run', test: 'npm test' }
  return { name: 'npm', run: 'npm run', test: 'npm test' }
}

/**
 * 从项目清单里读可执行命令与主要依赖，让下一个 AI 不必重新摸索怎么跑。
 * @param {string} root
 */
export function scanManifests(root) {
  const commands = {}
  const deps = []
  let name = ''
  const manager = detectPackageManager(root)

  const pkg = readJson(join(root, 'package.json'))
  if (pkg !== null) {
    if (typeof pkg.name === 'string') name = pkg.name
    const scripts = pkg.scripts !== null && typeof pkg.scripts === 'object' ? pkg.scripts : {}
    if (typeof scripts.test === 'string' && !/no test specified/.test(scripts.test)) commands.test = manager.test
    if (typeof scripts.build === 'string') commands.build = `${manager.run} build`
    if (typeof scripts.dev === 'string') commands.run = `${manager.run} dev`
    else if (typeof scripts.start === 'string') commands.run = `${manager.run} start`
    if (typeof scripts.lint === 'string') commands.lint = `${manager.run} lint`
    commands.install = manager.name === 'npm' ? 'npm install' : `${manager.name} install`
    const depNames = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {})
    ]
    deps.push(...depNames.slice(0, 40))
  }

  if (existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'requirements.txt'))) {
    const py = existsSync(join(root, 'pyproject.toml')) ? 'pyproject.toml' : 'requirements.txt'
    commands.install = commands.install ?? 'pip install -r requirements.txt'
    deps.push(py)
  }
  if (existsSync(join(root, 'Cargo.toml'))) {
    commands.build = commands.build ?? 'cargo build'
    commands.test = commands.test ?? 'cargo test'
    deps.push('Cargo.toml')
  }
  if (existsSync(join(root, 'go.mod'))) {
    commands.build = commands.build ?? 'go build ./...'
    commands.test = commands.test ?? 'go test ./...'
    deps.push('go.mod')
  }

  return { name, commands, deps, packageManager: manager.name }
}

const LANGUAGE_BY_EXT = {
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.jsx': 'JavaScript',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
  '.py': 'Python',
  '.rs': 'Rust',
  '.go': 'Go',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.swift': 'Swift',
  '.cs': 'C#',
  '.c': 'C',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.h': 'C/C++ header',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.lua': 'Lua',
  '.gd': 'GDScript',
  '.sh': 'Shell',
  '.sql': 'SQL',
  '.yml': 'YAML',
  '.yaml': 'YAML',
  '.json': 'JSON',
  '.md': 'Markdown',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.html': 'HTML'
}

/**
 * 按 git 跟踪的文件估计语言分布；没有 git 时退化为读顶层目录名的启发式。
 * @param {string} root
 * @param {number} limit 最多统计多少个文件
 */
export function detectLanguages(root, limit = 3000) {
  const counted = new Map()
  const tracked = tryGit(root, ['ls-files'])
  let files = tracked === null ? [] : tracked.split('\n').filter((line) => line !== '')
  if (files.length === 0) {
    try {
      files = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
    } catch {
      files = []
    }
  }
  for (const file of files.slice(0, limit)) {
    const match = /\.[^./]+$/.exec(file)
    if (match === null) continue
    const language = LANGUAGE_BY_EXT[match[0].toLowerCase()]
    if (language === undefined) continue
    counted.set(language, (counted.get(language) ?? 0) + 1)
  }
  return [...counted.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([language, count]) => ({ language, files: count }))
}

/** 顶层结构：给「关键文件」提供不依赖 git 的兜底信息。 */
export function topLevelEntries(root, limit = 40) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => !['.git', 'node_modules', '.relay', 'dist', 'build', '.next', 'target'].includes(entry.name))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`)
  } catch {
    return []
  }
}

/**
 * 一次性采集「换人时对方最需要知道的现场」。
 * @param {string} root
 * @param {{includeDiff?: boolean, maxDiffBytes?: number, maxFiles?: number}} options
 */
export function scanProject(root, options = {}) {
  const manifest = scanManifests(root)
  const git = scanGit(root, options)
  const files = git === null ? [] : git.dirtyFiles.map((file) => file.path).slice(0, options.maxFiles ?? 200)
  return {
    project: {
      name: manifest.name,
      root,
      packageManager: manifest.packageManager,
      vcs: git === null ? 'none' : 'git',
      branch: git?.branch ?? '',
      head: git?.head ?? '',
      languages: detectLanguages(root)
    },
    git,
    changedFiles: files,
    commands: manifest.commands,
    deps: manifest.deps,
    topLevel: topLevelEntries(root)
  }
}
