/**
 * 渲染/反解析测试：接力包结构、续作指令预算、托管区块、Markdown 兜底解析。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { applyCapture, emptyDoc, packageFromDoc } from '../lib/model.js'
import {
  parseMarkdownPackage,
  parsePackageText,
  renderBrief,
  renderPackageMarkdown,
  upsertManagedBlock
} from '../lib/render.js'

const AT = '2026-01-01T00:00:00.000Z'

function sampleDoc() {
  const doc = applyCapture(emptyDoc({ name: 'demo-app', root: '/tmp/demo' }, AT), {
    title: '接通登录',
    goal: '让 demo 能登录',
    phase: 'implementing',
    done: ['登录接口', '单测覆盖'],
    doing: ['错误提示'],
    todo: ['改文档'],
    blocked: ['等设计稿'],
    decisions: ['会话存储：用 session 不用 JWT｜理由：可撤销｜代价：多一次读写'],
    ideas: ['token 存钥匙串（P1）', '支持微信登录（P2）'],
    risks: ['刷新并发未测（P0）'],
    questions: ['要不要支持游客模式'],
    next: ['补 401 提示 — 验收: 错误映射用例通过', '（P0）写迁移脚本'],
    constraints: ['不要改 auth.js 结构'],
    files: ['src/auth.js — token 逻辑'],
    commands: { test: 'npm test', build: 'npm run build' },
    handoffNote: '先跑测试再动手'
  }, { at: AT }).doc
  doc.project.root = '/tmp/demo'
  return doc
}

function samplePkg() {
  const doc = sampleDoc()
  const pkg = packageFromDoc(doc, {
    to: 'cursor',
    exportedAt: AT,
    git: {
      branch: 'main',
      head: 'abc1234',
      commits: 3,
      headSubject: 'init',
      lastCommits: [{ sha: 'abc1234', date: '2026-01-01', subject: 'init' }],
      dirtyFiles: [{ code: ' M', path: 'src/auth.js' }],
      dirtyCount: 1,
      diffStat: ' src/auth.js | 2 +-'
    },
    project: { name: 'demo-app', root: '/tmp/demo', languages: [{ language: 'JavaScript', files: 2 }] }
  })
  pkg.brief = renderBrief(pkg, { target: 'cursor' })
  return pkg
}

test('接力包 Markdown 包含所有章节与机读区', () => {
  const pkg = samplePkg()
  const markdown = renderPackageMarkdown(pkg, { brief: pkg.brief })
  for (const heading of ['## 0. 续作指令', '## 1. 项目与目标', '## 2. 进度', '## 3. 关键决策', '## 4. 想法、风险与未决问题', '## 5. 下一步（按优先级）', '## 6. 环境与命令', '## 7. 关键文件地图', '## 8. Git 现场', '## 9. 约束与已知坑', '## 10. 给下一个 AI 的叮嘱', '## 附录 A. 机读数据']) {
    assert.ok(markdown.includes(heading), `缺少章节 ${heading}`)
  }
  assert.ok(markdown.includes('<!-- relay:json:begin -->'))
  assert.ok(markdown.includes('abc1234'))
  assert.ok(markdown.includes('- [x] 登录接口'))
  assert.ok(markdown.includes('- [~] 错误提示'))
  assert.ok(!/^## (现状|下一步)/m.test(markdown), '续作指令的标题必须降级，不能污染包体章节')
  assert.ok(/^### 现状$/m.test(markdown))
})

test('JSON 机读区可无损反解析', () => {
  const pkg = samplePkg()
  const markdown = renderPackageMarkdown(pkg, { brief: pkg.brief })
  const parsed = parsePackageText(markdown, { at: AT })
  assert.equal(parsed.format, 'json')
  assert.equal(parsed.pkg.id, pkg.id)
  assert.equal(parsed.pkg.next.length, 2)
  assert.equal(parsed.pkg.progress.length, 5)
  assert.equal(parsed.pkg.decisions[0].why, '可撤销')
})

test('纯 Markdown（无 JSON 附录）也能解析出进度/决策/想法/下一步', () => {
  const pkg = samplePkg()
  const markdown = renderPackageMarkdown(pkg, { brief: pkg.brief })
  const withoutJson = markdown.slice(0, markdown.indexOf('<!-- relay:json:begin -->'))
  const parsed = parsePackageText(withoutJson, { at: AT })
  assert.equal(parsed.format, 'markdown')
  assert.equal(parsed.pkg.goal, '让 demo 能登录')
  assert.deepEqual(
    parsed.pkg.progress.map((item) => [item.state, item.text]).sort(),
    [['blocked', '等设计稿'], ['doing', '错误提示'], ['done', '单测覆盖'], ['done', '登录接口'], ['todo', '改文档']].sort()
  )
  const fixed = parsed.pkg.next.find((item) => item.text === '补 401 提示')
  assert.equal(fixed?.acceptance, '错误映射用例通过')
  assert.equal(parsed.pkg.decisions[0].why, '可撤销')
  assert.ok(parsed.pkg.ideas.some((item) => item.text.includes('token 存钥匙串')))
  assert.equal(parsed.pkg.commands.test, 'npm test')
  assert.equal(parsed.pkg.constraints[0], '不要改 auth.js 结构')
  assert.ok(parsed.pkg.handoffNote.includes('先跑测试再动手'))
  // §0 续作指令里的列表不能被误当成「下一步」。
  assert.ok(!parsed.pkg.next.some((item) => item.text.includes('按顺序做')))
})

test('手写的自由格式报告也能兜底解析', () => {
  const text = `## 进度
- [x] 修了分页 bug（证据：回归用例通过）
- [ ] 补错误页

## 下一步
- [ ] **n1**（P0）接通支付回调
  - 验收：沙箱回调返回 200

## 想法
- [P1] 风险：第三方回调没有签名
`
  const pkg = parseMarkdownPackage(text, { at: AT })
  assert.equal(pkg.progress.length, 2)
  assert.equal(pkg.progress[0].evidence, '回归用例通过')
  assert.equal(pkg.next[0].text, '接通支付回调')
  assert.equal(pkg.next[0].acceptance, '沙箱回调返回 200')
  assert.ok(pkg.ideas.some((item) => item.text.includes('第三方回调')))
})

test('续作指令遵循预算并保留必要段落', () => {
  const pkg = samplePkg()
  const fat = structuredClone(pkg)
  fat.next = Array.from({ length: 30 }, (_, index) => ({
    id: `n${index + 1}`,
    text: `第 ${index + 1} 项任务：把某个模块接通并写清楚验收标准`,
    acceptance: `验收点 ${index + 1}：相关单测通过且没有回归`,
    priority: 'P1',
    status: 'open',
    at: AT
  }))
  fat.progress = Array.from({ length: 20 }, (_, index) => ({
    id: `p${index + 1}`,
    state: 'done',
    text: `已完成事项 ${index + 1}`,
    evidence: `证据 ${index + 1}`,
    at: AT,
    by: 'test'
  }))
  const full = renderBrief(fat, { target: 'claude-code', budget: 20_000 })
  const tight = renderBrief(fat, { target: 'claude-code', budget: 900 })
  assert.ok(tight.length <= 900, `预算 900 实际 ${tight.length}`)
  assert.ok(tight.includes('## 下一步'))
  assert.ok(tight.includes('## 验证命令'))
  assert.ok(full.length > tight.length)
  assert.ok(full.includes('完成后怎么回执'))
})

test('托管区块幂等且不破坏文件其它内容', () => {
  const brief = renderBrief(samplePkg(), { target: 'generic' })
  const original = '# 手写规则\n\n- 用 pnpm\n'
  const once = upsertManagedBlock(original, brief)
  const twice = upsertManagedBlock(once, brief)
  assert.equal(once, twice, '重复写入必须产生同样结果')
  assert.ok(once.startsWith('# 手写规则'))
  assert.ok(once.includes('<!-- dsh-relay:begin -->'))
  assert.ok(once.indexOf('<!-- dsh-relay:end -->') > once.indexOf('<!-- dsh-relay:begin -->'))

  const updated = upsertManagedBlock(once, `${brief}\n\n追加一句新叮嘱。`)
  assert.ok(updated.includes('追加一句新叮嘱'))
  assert.ok(!updated.includes('追加一句新叮嘱。\n\n## 完成后怎么回执'), '旧区块应被整体替换')

  const empty = upsertManagedBlock('', brief)
  assert.ok(empty.includes('<!-- dsh-relay:begin -->'))
  assert.ok(empty.endsWith('\n'))
})
