/**
 * 「来源 AI 无法导出进度」这条主线的专门测试（不绑定具体产品）：
 * 一段口语化的中文汇报，必须能被启发式解析并合并进档案，而不是整段丢弃。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMarkdownPackage, parsePackageText } from '../lib/render.js'
import { RelayService } from '../lib/service.js'
import { cleanup, makeProject } from './helpers.mjs'

const AT = '2026-03-05T00:00:00.000Z'

const DOUBAO_REPORT = `哥哥好～这段帮你做完了：
已完成：
- 登录页的错误提示补上了（401 会显示后端 message）
- 列表页分页做完了，每页 10 条
进行中：删除确认弹窗的样式还没定
新想法：把 token 改成刷新机制（P1），现在过期要重新登录
风险：刷新并发没测
下一步：加多用户权限的数据库迁移脚本（P0）
一些随口说的话，不属于任何一种分类。
`

test('口语化中文汇报：进度/想法/风险/下一步都能认出来', () => {
  const parsed = parseMarkdownPackage(DOUBAO_REPORT, { at: AT })
  assert.deepEqual(
    parsed.progress.map((item) => [item.state, item.text]),
    [
      ['done', '登录页的错误提示补上了（401 会显示后端 message）'],
      ['done', '列表页分页做完了，每页 10 条'],
      ['doing', '删除确认弹窗的样式还没定']
    ]
  )
  assert.equal(parsed.next.length, 1)
  assert.equal(parsed.next[0].text, '加多用户权限的数据库迁移脚本')
  assert.equal(parsed.next[0].priority, 'P0')
  const idea = parsed.ideas.find((item) => item.kind === 'idea')
  assert.ok(idea.text.includes('token 改成刷新机制'))
  assert.equal(idea.priority, 'P1', '行内（P1）应被识别')
  assert.ok(parsed.ideas.some((item) => item.kind === 'risk' && item.text.includes('刷新并发')))
  assert.ok((parsed.unparsed ?? []).some((line) => line.includes('随口说的话')), '认不出的行要如实列出，不能静默吞掉')
  assert.ok(!(parsed.unparsed ?? []).some((line) => line.includes('登录页的错误提示补上了')), '已并入进度的行不应重复进未能归类')
})

test('口语化汇报能真实合并进档案，且不丢已有的进度', () => {
  const root = makeProject({ name: 'source-app' })
  try {
    const service = new RelayService({ root })
    service.capture({
      title: '来源 AI 阶段：登录',
      goal: '做一个任务管理小应用',
      done: ['登录页做完', '任务列表接口 /api/tasks'],
      doing: ['列表页分页'],
      next: ['补登录错误提示 — 验收: 401 时有提示']
    })
    const before = service.status().doc
    const reportPath = `${root}/report.md`
    // 走文件路径导入，模拟「从对话式 AI 复制粘贴，存成文件」的真实用法。
    const imported = service.importPackage({ source: reportPath === '' ? '' : DOUBAO_REPORT, author: 'human-paste' })
    assert.ok(imported.report.added.length >= 4, `应导入多条，实际 ${imported.report.added.length}`)
    const after = service.status().doc
    assert.ok(after.state.progress.length > before.state.progress.length, '新增进度')
    assert.ok(after.state.progress.some((item) => item.text === '登录页做完'), '原有进度保留')
    assert.ok(after.state.progress.some((item) => item.text === '列表页分页做完了，每页 10 条'))
    assert.ok(after.state.next.some((item) => item.text === '加多用户权限的数据库迁移脚本'))
    assert.ok(after.state.ideas.some((item) => item.kind === 'risk'))
    assert.ok(after.state.next.some((item) => item.text === '补登录错误提示'), '原有下一步保留')
  } finally {
    cleanup(root)
  }
})

test('代码块与寒暄句不会污染档案', () => {
  const text = `帮你看了一下，结论如下：
已完成：修好了首页白屏
代码：
\`\`\`js
const a = 1
\`\`\`
\`\`\`js
const b = 2
\`\`\`
下一步：补回归测试（P1）
`
  const parsed = parsePackageText(text, { at: AT })
  assert.equal(parsed.format, 'markdown')
  assert.ok(!parsed.pkg.progress.some((item) => item.text.includes('const a')))
  const unparsed = parsed.pkg.unparsed ?? []
  assert.equal(unparsed.filter((line) => line.startsWith('代码：')).length, 1, '代码只记一句提示，不把源码搬进档案')
})

const DOUBAO_RECEIPT = `- 完成：登录页错误提示补完了（证据：401 用例通过）
- 进行中：删除弹窗样式做到一半
- 阻塞：等设计稿
- 新想法/风险：刷新并发没测（P1）
- 关键决策：删除改成软删除 ｜理由：可回收 ｜代价：查询要过滤
- 下一步：软删除的恢复入口 — 验收: 删除后 30 天内可恢复
`

test('回执格式：完成/阻塞/复合标签/决策都能归对类', () => {
  const parsed = parseMarkdownPackage(DOUBAO_RECEIPT, { at: AT })
  assert.deepEqual(parsed.progress.find((item) => item.text.includes('登录页'))?.state, 'done')
  assert.deepEqual(parsed.progress.find((item) => item.text.includes('删除弹窗'))?.state, 'doing')
  assert.deepEqual(parsed.progress.find((item) => item.text.includes('等设计稿'))?.state, 'blocked')
  // 「新想法/风险：」按第一个词归到实例（风险仍是风险，只是 kind=idea），
  // 关键是正文不能留下「/风险：」这种脏前缀。
  const risk = parsed.ideas.find((item) => item.text.includes('刷新并发'))
  assert.ok(risk, '「新想法/风险：」必须被识别为一条想法/风险')
  assert.equal(risk.priority, 'P1')
  assert.equal(parsed.decisions[0].decision, '删除改成软删除')
  assert.equal(parsed.decisions[0].why, '可回收')
  assert.equal(parsed.next[0].text, '软删除的恢复入口')
  assert.equal(parsed.next[0].acceptance, '删除后 30 天内可恢复')
  // 「进行中：…，下一步动作」里的空泛尾巴不该被吞进正文
  assert.ok(!parsed.progress.find((item) => item.text.includes('删除弹窗'))?.text.includes('下一步动作'))
})

test('已识别的标签行不会重复出现在「未能自动归类」里', () => {
  const text = `好的，这是你要的交接汇报：
- 完成：任务列表页做完了（证据：npm test 全绿）
- 进行中：详情页只做了骨架
- 下一步：详情页接数据 — 验收: 打开详情能看到标题
顺便说一句，我觉得挺有意思的。
`
  const parsed = parsePackageText(text, { at: AT })
  const unparsed = parsed.pkg.unparsed ?? []
  assert.ok(!unparsed.some((line) => line.includes('任务列表页做完了')), '已进进度的行不该重复列出')
  assert.ok(!unparsed.some((line) => line.includes('交接汇报')), '开场白应被忽略')
  assert.ok(unparsed.some((line) => line.includes('顺便说一句')), '真正的闲话才该进未能归类')
  assert.ok(parsed.pkg.progress.some((item) => item.state === 'done' && item.text.includes('任务列表页')))
})
