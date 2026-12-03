/**
 * 端到端测试：两个项目之间真的把开发进度接过来、写回、再导出。
 * 不依赖 DSH，只跑 service + 文件系统。
 */

import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { RelayService } from '../lib/service.js'
import { RelayError } from '../lib/store.js'
import { cleanup, makeProject } from './helpers.mjs'

test('A 采集 → 导出 → B 导入 → B 继续 → B 回传', () => {
  const rootA = makeProject({ name: 'app-a' })
  const rootB = makeProject({ name: 'app-b' })
  try {
    const a = new RelayService({ root: rootA })
    const b = new RelayService({ root: rootB })

    const status0 = a.status()
    assert.ok(status0.text.includes('首次使用'))
    assert.ok(existsSync(join(rootA, '.relay', 'relay.json')))
    assert.ok(existsSync(join(rootA, '.relay', 'tools', 'relay.mjs')), '便携 CLI 随档案一起落地')

    const captured = a.capture({
      title: '接通登录',
      goal: '让 app-a 能登录',
      phase: 'implementing',
      done: ['登录接口 + 单测'],
      doing: ['错误提示'],
      next: ['补 401 提示 — 验收: 错误映射用例通过'],
      ideas: ['token 存钥匙串（P1）'],
      risks: ['刷新并发未测'],
      questions: ['要不要支持微信登录'],
      decisions: ['会话存储：用 session 不用 JWT｜理由：服务端可撤销'],
      constraints: ['不要改 auth.js 结构'],
      files: ['src/app.js — 入口'],
      handoffNote: '先跑测试再动手'
    })
    assert.equal(captured.seq, 1)
    assert.ok(captured.text.includes('已记录检查点 cp-1'))

    const exported = a.exportPackage({ to: 'cursor' })
    assert.ok(existsSync(exported.paths.markdownPath))
    assert.ok(existsSync(exported.paths.jsonPath))
    assert.ok(existsSync(exported.paths.latestPath))
    const latest = readFileSync(exported.paths.latestPath, 'utf8')
    assert.ok(latest.includes('## 0. 续作指令'))
    assert.ok(latest.includes('## 5. 下一步（按优先级）'))
    assert.ok(latest.includes('<!-- relay:json:begin -->'))
    assert.ok(latest.includes('补 401 提示'))

    const imported = b.importPackage({ source: exported.paths.latestPath })
    assert.ok(imported.report.added.length >= 5, `导入新增 ${imported.report.added.length}`)
    const statusB = b.status()
    assert.equal(statusB.doc.state.decisions.length, 1, '决策随包导入')
    assert.ok(statusB.doc.state.next.some((item) => item.text === '补 401 提示'))
    assert.equal(statusB.doc.state.progress.find((item) => item.text === '登录接口 + 单测')?.state, 'done')

    // B 继续干活：完成下一步 → 自动补一条 done 进度。
    const nextId = statusB.doc.state.next[0].id
    const completed = b.next({ action: 'complete', id: nextId, evidence: 'npm test 全绿' })
    assert.ok(completed.text.includes('done'))
    const statusB2 = b.status()
    assert.ok(statusB2.doc.state.progress.some((item) => item.text === completed.next.text && item.state === 'done'))

    // B 记录新想法并提升为下一步。
    const idea = b.idea({ action: 'add', text: '回调重试要幂等（P1）', kind: 'risk' })
    assert.ok(idea.idea.id.startsWith('i'))
    const promoted = b.idea({ action: 'promote', id: idea.idea.id, acceptance: '重复回调不产生双写' })
    assert.ok(promoted.next.id.startsWith('n'))
    assert.equal(promoted.idea.status, 'adopted')

    // B 回传：导出并让 A 导入，A 应该拿到 B 的新想法与完成记录。
    const back = b.exportPackage({ to: 'claude-code' })
    const merged = a.importPackage({ source: back.paths.markdownPath })
    assert.ok(merged.report.added.length >= 1, 'A 收到 B 的新条目')
    const statusA = a.status()
    assert.ok(statusA.doc.state.ideas.some((item) => item.text.includes('回调重试要幂等')))
    assert.ok(statusA.doc.lastImport !== null)
  } finally {
    cleanup(rootA)
    cleanup(rootB)
  }
})

test('导入预演不写盘', () => {
  const rootA = makeProject({ name: 'app-a' })
  const rootB = makeProject({ name: 'app-b' })
  try {
    const a = new RelayService({ root: rootA })
    a.capture({ goal: 'g', done: ['一件事'] })
    const pkg = a.exportPackage({ to: 'generic' })
    const b = new RelayService({ root: rootB })
    const preview = b.importPackage({ source: pkg.paths.latestPath, dryRun: true })
    assert.equal(preview.dryRun, true)
    const status = b.status()
    assert.equal(status.doc.state.progress.length, 0, '预演不落盘')
  } finally {
    cleanup(rootA)
    cleanup(rootB)
  }
})

test('规则文件托管区块：创建、幂等更新、移除', () => {
  const root = makeProject({ name: 'app-doc' })
  try {
    const service = new RelayService({ root })
    service.capture({ goal: '写规则', done: ['采集一次'] })

    const fixedBrief = '# 接力\n\n固定的续作指令内容。'
    const first = service.writeDocTarget('cursor', { brief: fixedBrief })
    assert.equal(first.action, 'created')
    const path = join(root, '.cursor', 'rules', 'relay.mdc')
    const content = readFileSync(path, 'utf8')
    assert.ok(content.startsWith('---\ndescription:'), 'mdc 需要 frontmatter')
    assert.ok(content.includes('<!-- dsh-relay:begin -->'))
    assert.ok(content.includes('固定的续作指令内容'))

    const again = service.writeDocTarget('cursor', { brief: fixedBrief })
    assert.equal(again.action, 'updated')
    assert.equal(readFileSync(path, 'utf8'), content, '同样的输入重复写入结果不变')

    const claude = service.writeDocTarget('claude', { brief: '# 接力\n\n手写内容' })
    assert.equal(claude.action, 'created')
    const claudeText = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
    assert.ok(claudeText.includes('手写内容'))
    assert.ok(claudeText.includes('dsh-relay:end'))

    const removed = service.writeDocTarget('claude', { remove: true })
    assert.equal(removed.action, 'removed', '只有托管区块时移除后删文件')
    assert.ok(!existsSync(join(root, 'CLAUDE.md')))
  } finally {
    cleanup(root)
  }
})

test('档案损坏时报错并备份，不静默丢数据', () => {
  const root = makeProject({ name: 'app-corrupt' })
  try {
    const service = new RelayService({ root })
    service.capture({ goal: '先建档案' })
    writeFileSync(join(root, '.relay', 'relay.json'), '{ 这不是 JSON', 'utf8')
    assert.throws(
      () => service.status(),
      (error) => error instanceof RelayError && error.code === 'corrupt_state'
    )
    const backups = readdirSync(join(root, '.relay')).filter((name) => name.startsWith('relay.json.corrupt-'))
    assert.equal(backups.length, 1, '损坏档案被备份而不是直接丢弃')
    assert.ok(readFileSync(join(root, '.relay', backups[0]), 'utf8').includes('这不是 JSON'))
  } finally {
    cleanup(root)
  }
})

test('relay_idea / relay_next 的边界错误是可读的 RelayError', () => {
  const root = makeProject({ name: 'app-errors' })
  try {
    const service = new RelayService({ root })
    assert.throws(() => service.next({ action: 'complete', id: 'n99' }), (error) => error.code === 'not_found')
    assert.throws(() => service.idea({ action: 'promote', id: 'i99' }), (error) => error.code === 'not_found')
    assert.throws(() => service.decide({}), (error) => error.code === 'missing_decision')
    assert.throws(() => service.importPackage({ source: '{}' }), (error) => error.code === 'invalid_package')
  } finally {
    cleanup(root)
  }
})
