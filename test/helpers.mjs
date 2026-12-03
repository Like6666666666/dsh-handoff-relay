/**
 * 测试辅助：建临时项目、跑 git、清理。
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function tempDir(prefix = 'relay-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function canRun(command, args = ['--version']) {
  try {
    execFileSync(command, args, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export const HAS_GIT = canRun('git')

export function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options })
}

/**
 * 建一个最小可接力项目。
 * @param {{name?: string, scripts?: object, git?: boolean}} options
 */
export function makeProject(options = {}) {
  const root = tempDir()
  const name = options.name ?? 'demo-app'
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name, scripts: options.scripts ?? { test: 'node --test' } }, null, 2)}\n`)
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'app.js'), 'export const value = 1\n')
  if (options.git !== false && HAS_GIT) {
    run('git', ['init', '-q', '.'], { cwd: root })
    run('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
    run('git', ['config', 'user.name', 'Test'], { cwd: root })
    run('git', ['add', '-A'], { cwd: root })
    run('git', ['commit', '-qm', 'init'], { cwd: root })
    writeFileSync(join(root, 'src', 'app.js'), 'export const value = 2\n')
  }
  return root
}

export function cleanup(root) {
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    // 清理失败不影响测试结论。
  }
}
