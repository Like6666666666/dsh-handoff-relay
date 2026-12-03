/**
 * CLI 测试：独立命令行（任意 AI 软件都能用）的端到端行为。
 */

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { cleanup, makeProject } from './helpers.mjs'

const CLI = join(import.meta.dirname, '..', 'relay.mjs')

function runCli(root, args, options = {}) {
  const result = spawnSync(process.execPath, [CLI, '--root', root, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    ...options
  })
  return result
}

test('status 会初始化档案并给出下一步提示', () => {
  const root = makeProject({ name: 'cli-app' })
  try {
    const result = runCli(root, ['status'])
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.includes('首次使用'))
    assert.ok(existsSync(join(root, '.relay', 'relay.json')))
    assert.ok(result.stdout.includes('relay.mjs status'))
  } finally {
    cleanup(root)
  }
})

test('capture → export --stdout → brief 全链路', () => {
  const root = makeProject({ name: 'cli-app' })
  try {
    const capture = runCli(root, [
      'capture',
      '--title', '接通登录',
      '--goal', '让 cli-app 能登录',
      '--phase', 'implementing',
      '--done', '登录接口 + 单测',
      '--risk', '刷新并发未测',
      '--next', '补 401 提示 — 验收: 错误映射用例通过',
      '--decision', '会话存储：用 session 不用 JWT｜理由：可撤销',
      '--note', '先跑测试'
    ])
    assert.equal(capture.status, 0, capture.stderr)
    assert.ok(capture.stdout.includes('cp-1'))

    const exported = runCli(root, ['export', '--to', 'cursor', '--stdout'])
    assert.equal(exported.status, 0, exported.stderr)
    assert.ok(exported.stdout.startsWith('# 接力包'))
    assert.ok(exported.stdout.includes('## 5. 下一步（按优先级）'))
    assert.ok(existsSync(join(root, '.relay', 'packages', 'latest.md')))

    const brief = runCli(root, ['brief', '--target', 'claude-code', '--stdout'])
    assert.equal(brief.status, 0, brief.stderr)
    assert.ok(brief.stdout.includes('## 下一步'))
    assert.ok(brief.stdout.includes('先跑测试'))

    const json = runCli(root, ['status', '--json'])
    assert.equal(json.status, 0, json.stderr)
    const parsed = JSON.parse(json.stdout)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.doc.sequence, 1)
    assert.equal(parsed.doc.state.progress.length, 1)
  } finally {
    cleanup(root)
  }
})

test('import 支持文件路径与标准输入', () => {
  const rootA = makeProject({ name: 'cli-a' })
  const rootB = makeProject({ name: 'cli-b' })
  try {
    runCli(rootA, ['capture', '--goal', '目标 A', '--done', '完成 A', '--next', '继续 A — 验收: A 通过'])
    runCli(rootA, ['export', '--to', 'generic'])
    const pkg = join(rootA, '.relay', 'packages', 'latest.json')

    const byPath = runCli(rootB, ['import', pkg])
    assert.equal(byPath.status, 0, byPath.stderr)
    assert.ok(byPath.stdout.includes('导入完成'), byPath.stdout)

    const second = makeProject({ name: 'cli-c' })
    try {
      const text = readFileSync(join(rootA, '.relay', 'packages', 'latest.md'), 'utf8')
      const byStdin = runCli(second, ['import', '-'], { input: text })
      assert.equal(byStdin.status, 0, byStdin.stderr)
      const status = runCli(second, ['status', '--json'])
      const parsed = JSON.parse(status.stdout)
      assert.ok(parsed.doc.state.progress.length >= 1)
    } finally {
      cleanup(second)
    }
  } finally {
    cleanup(rootA)
    cleanup(rootB)
  }
})

test('便携 CLI（.relay/tools）在没有插件时也能用', () => {
  const root = makeProject({ name: 'portable-app' })
  try {
    runCli(root, ['status'])
    const portable = join(root, '.relay', 'tools', 'relay.mjs')
    assert.ok(existsSync(portable), '档案目录里应有便携 CLI')
    const result = spawnSync(process.execPath, [portable, 'status'], { cwd: root, encoding: 'utf8', timeout: 30_000 })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.includes('首次使用') === false, '已经不是首次')
    assert.ok(result.stdout.includes('接力档案'))

    const capture = spawnSync(process.execPath, [portable, 'capture', '--done', '便携进度'], { cwd: root, encoding: 'utf8', timeout: 30_000 })
    assert.equal(capture.status, 0, capture.stderr)
    assert.ok(capture.stdout.includes('便携进度'))
  } finally {
    cleanup(root)
  }
})

test('错误输入给出可读错误与非零退出码', () => {
  const root = makeProject({ name: 'cli-err' })
  try {
    const unknown = runCli(root, ['nonsense'])
    assert.equal(unknown.status, 2)
    assert.ok(unknown.stderr.includes('未知命令'))

    const badImport = runCli(root, ['import', '不存在的包.md'])
    assert.equal(badImport.status, 1)
    assert.ok(badImport.stderr.includes('schema') || badImport.stderr.includes('导入'), badImport.stderr)

    const missingId = runCli(root, ['next', 'complete', '--id', 'n99'])
    assert.equal(missingId.status, 1)
    assert.ok(missingId.stderr.includes('找不到'))
  } finally {
    cleanup(root)
  }
})
