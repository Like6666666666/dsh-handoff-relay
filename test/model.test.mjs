/**
 * 数据模型测试：采集合并、速记解析、接力包合并与冲突。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyCapture,
  emptyDoc,
  extractPriority,
  fromDecisionShorthand,
  fromFileShorthand,
  fromNextShorthand,
  mergePackage,
  normalizeDoc,
  packageFromDoc,
  summaryOf,
  validatePackage,
  SCHEMA
} from '../lib/model.js'

const AT = '2026-01-01T00:00:00.000Z'

test('emptyDoc 与 normalizeDoc 补齐 id、容忍脏数据', () => {
  const doc = emptyDoc({ name: 'demo', root: '/tmp/demo' }, AT)
  assert.equal(doc.schema, SCHEMA)
  assert.equal(doc.sequence, 0)

  const normalized = normalizeDoc({
    schema: SCHEMA,
    sequence: '3',
    phase: 'nonsense',
    state: {
      progress: [{ text: '做了 A', state: 'done' }, null, { text: '' }],
      ideas: [{ text: '想法 B', priority: 'P9' }],
      commands: { test: 'npm test', evil: 'rm -rf /' }
    }
  })
  assert.equal(normalized.sequence, 0, '非法 sequence 归零')
  assert.equal(normalized.phase, 'planning', '非法阶段回退')
  assert.equal(normalized.state.progress.length, 1)
  assert.equal(normalized.state.progress[0].id, 'p1', '缺 id 时补 id')
  assert.equal(normalized.state.ideas[0].priority, 'P2')
  assert.equal(normalized.state.commands.evil, undefined, '只保留已知命令键')
})

test('applyCapture 增量合并、去重、快照与优先级解析', () => {
  const base = emptyDoc({ name: 'demo' }, AT)
  const first = applyCapture(base, {
    title: '第一轮',
    goal: '做登录',
    phase: 'implementing',
    done: ['登录接口'],
    next: ['补 401 提示 — 验收: 用例通过', '（P0）写迁移脚本'],
    ideas: ['token 存钥匙串（P1）'],
    decisions: ['会话存储：用 session 不用 JWT｜理由：可撤销'],
    constraints: ['不要改 auth.js'],
    files: ['src/auth.js — token 逻辑']
  }, { at: AT, author: { tool: 'dsh', agent: 'test-model' } })

  assert.equal(first.seq, 1)
  assert.equal(first.doc.sequence, 1)
  assert.equal(first.doc.state.progress[0].state, 'done')
  assert.equal(first.doc.state.next[0].acceptance, '用例通过')
  assert.equal(first.doc.state.next[1].priority, 'P0', '前导优先级')
  assert.equal(first.doc.state.ideas[0].text, 'token 存钥匙串', '优先级后缀被剥离')
  assert.equal(first.doc.state.ideas[0].priority, 'P1')
  assert.equal(first.doc.state.decisions[0].why, '可撤销')
  assert.equal(first.doc.state.files[0].path, 'src/auth.js')
  assert.equal(first.doc.state.files[0].why, 'token 逻辑')
  assert.equal(first.snapshot.id, 'cp-1')
  assert.equal(first.snapshot.by, 'dsh:test-model')

  const second = applyCapture(first.doc, {
    done: ['登录接口'],
    doing: ['错误提示'],
    ideas: ['token 存钥匙串（P0）']
  }, { at: '2026-01-02T00:00:00.000Z', author: 'cli' })

  assert.equal(second.doc.state.progress.length, 2, '同文本进度不重复，新条目才增加')
  assert.equal(second.doc.state.progress.filter((item) => item.text === '登录接口').length, 1)
  assert.equal(second.doc.state.ideas.length, 1, '同文本想法不重复')
  assert.equal(second.doc.state.ideas[0].priority, 'P0', '重复想法更新优先级')
  assert.equal(second.doc.state.ideas[0].at, '2026-01-02T00:00:00.000Z')
  assert.equal(second.doc.sequence, 2)
  assert.equal(second.snapshot.by, 'cli')
  assert.deepEqual(summaryOf(second.doc).doing, 1)
})

test('速记解析器', () => {
  assert.deepEqual(extractPriority('做 X（P1）'), { text: '做 X', priority: 'P1' })
  assert.deepEqual(extractPriority('做 X', 'P3'), { text: '做 X', priority: 'P3' })
  assert.deepEqual(fromNextShorthand('补 401 — 验收: 用例通过'), { text: '补 401', acceptance: '用例通过', priority: 'P1' })
  assert.deepEqual(fromNextShorthand('(P0) 上线（P2）'), { text: '上线', acceptance: '', priority: 'P2' })
  const decision = fromDecisionShorthand('标题：决定内容｜理由：因为｜备选：另一个｜代价：慢一点')
  assert.equal(decision.title, '标题')
  assert.equal(decision.decision, '决定内容')
  assert.equal(decision.why, '因为')
  assert.equal(decision.alternatives, '另一个')
  assert.equal(decision.consequences, '慢一点')
  assert.equal(fromDecisionShorthand('直接给结论').decision, '直接给结论')
  assert.equal(fromFileShorthand('`lib/a.js` — 入口').path, 'lib/a.js')
})

test('mergePackage：新增、较新覆盖、较旧忽略、id 撞车另编号', () => {
  const local = applyCapture(emptyDoc({ name: 'demo' }, AT), {
    done: ['完成 A'],
    next: ['做 B — 验收: B 通过']
  }, { at: AT }).doc

  const pkg = packageFromDoc(local, { to: 'cursor', exportedAt: '2026-01-03T00:00:00.000Z' })
  pkg.updatedAt = '2026-01-03T00:00:00.000Z'
  pkg.next = [
    { id: 'n1', text: '做 B', acceptance: 'B 通过，且不回归', priority: 'P0', status: 'open', at: '2026-01-03T00:00:00.000Z' },
    { id: 'n2', text: '做 C', acceptance: '', priority: 'P1', status: 'open', at: '2026-01-03T00:00:00.000Z' }
  ]
  pkg.progress = [local.state.progress[0]]
  pkg.goal = '新目标'

  const merged = mergePackage(local, pkg, { at: '2026-01-03T00:00:00.000Z' })
  assert.equal(merged.doc.state.next.length, 2, '新增一条')
  assert.equal(merged.doc.state.next[0].acceptance, 'B 通过，且不回归', '较新覆盖')
  assert.equal(merged.doc.state.next[0].priority, 'P0')
  assert.equal(merged.doc.goal, '新目标', '较新目标生效')
  assert.equal(merged.doc.sequence, 1)
  assert.ok(merged.report.added.length >= 1)

  // 反向：来包更旧，不应覆盖本地较新的验收标准。
  const stalePkg = structuredClone(pkg)
  stalePkg.updatedAt = '2025-12-01T00:00:00.000Z'
  stalePkg.next[0].acceptance = '旧验收'
  stalePkg.goal = '旧目标'
  const kept = mergePackage(merged.doc, stalePkg, { at: '2026-01-04T00:00:00.000Z' })
  assert.equal(kept.doc.state.next[0].acceptance, 'B 通过，且不回归')
  assert.equal(kept.doc.goal, '新目标')
  assert.ok(kept.report.conflicts.length >= 1, '目标冲突被记录')

  // id 撞车：同 id 不同文本 → 保留双方，新来者重新编号。
  const clash = structuredClone(pkg)
  clash.next = [{ id: 'n1', text: '完全不同的任务', acceptance: '', priority: 'P2', status: 'open', at: '2026-01-05T00:00:00.000Z' }]
  clash.updatedAt = '2026-01-05T00:00:00.000Z'
  const afterClash = mergePackage(kept.doc, clash, { at: '2026-01-05T00:00:00.000Z' })
  assert.equal(afterClash.doc.state.next.length, 3)
  assert.equal(afterClash.doc.state.next[2].text, '完全不同的任务')
  assert.equal(afterClash.doc.state.next[2].id, 'n3')
  assert.ok(afterClash.report.conflicts.some((line) => line.includes('撞车')))
})

test('mergePackage 的 replace 模式替换状态但保留历史', () => {
  const local = applyCapture(emptyDoc({ name: 'demo' }, AT), {
    done: ['旧进度'],
    constraints: ['旧约束']
  }, { at: AT }).doc
  const pkg = packageFromDoc(local, { exportedAt: '2026-02-01T00:00:00.000Z' })
  pkg.updatedAt = '2026-02-01T00:00:00.000Z'
  pkg.progress = [{ id: 'p1', state: 'doing', text: '新进度', evidence: '', at: '2026-02-01T00:00:00.000Z' }]
  pkg.constraints = []
  const replaced = mergePackage(local, pkg, { at: '2026-02-01T00:00:00.000Z', mode: 'replace' })
  assert.equal(replaced.doc.state.progress.length, 1)
  assert.equal(replaced.doc.state.progress[0].text, '新进度')
  assert.equal(replaced.doc.state.constraints.length, 0, 'replace 下状态整体替换')
  assert.ok(replaced.doc.history.length > 0, '历史保留')
})

test('validatePackage 拦住坏包', () => {
  assert.ok(validatePackage(null).length > 0)
  assert.ok(validatePackage({ schema: 'other/9' }).some((issue) => issue.includes('schema')))
  assert.ok(validatePackage({ schema: SCHEMA }).some((issue) => issue.includes('没有任何可合并')))
  assert.deepEqual(validatePackage({ schema: SCHEMA, project: { name: 'x' }, goal: '做点事' }), [])
})
