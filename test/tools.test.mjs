/**
 * 工具层冒烟测试：用 stub 的 @deepseek-ai/dsh-tools 真实执行 11 个工具的
 * execute，确保参数映射、服务调用、错误分支都跑得通（不需要安装 DSH）。
 */

import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { cleanup, makeProject } from './helpers.mjs'

const PACKAGE_ROOT = join(import.meta.dirname, '..')

function stagePackage() {
  const sandbox = mkdtempSync(join(tmpdir(), 'relay-tools-'))
  cpSync(join(PACKAGE_ROOT, 'lib'), join(sandbox, 'lib'), { recursive: true })
  cpSync(join(PACKAGE_ROOT, 'relay.mjs'), join(sandbox, 'relay.mjs'))
  writeFileSync(join(sandbox, 'package.json'), `${JSON.stringify({ name: 'dsh-handoff-relay', type: 'module' }, null, 2)}\n`)
  const stubDir = join(sandbox, 'node_modules', '@deepseek-ai', 'dsh-tools')
  mkdirSync(stubDir, { recursive: true })
  writeFileSync(join(stubDir, 'package.json'), `${JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', main: 'index.js' }, null, 2)}\n`)
  writeFileSync(join(stubDir, 'index.js'), 'export function defineTool(options) { return options }\nexport class ToolArgsError extends Error {}\n')
  return sandbox
}

function fakeExec(cwd) {
  return {
    agent: {
      model: { id: 'stub-model' },
      session: { header: { cwd, id: 'session-test' } }
    }
  }
}

const toolArgs = {
  relay_status: {},
  relay_capture: { title: '接通登录', goal: '能登录', done: ['登录接口'], next: ['补 401 — 验收: 用例通过'], ideas: ['存钥匙串（P1）'] },
  relay_export: { to: 'cursor' },
  relay_exploit: { from: '某个网页版助手', goal: '做点事' },
  relay_brief: { target: 'claude-code', budget: 2000 },
  relay_handoff: { to: 'codex', done: ['再补一条'], handoffNote: '别动 auth' },
  relay_idea: { action: 'add', text: '想法甲（P1）', kind: 'risk' },
  relay_next: { action: 'add', text: '做乙', acceptance: '乙通过', priority: 'P0' },
  relay_decide: { decision: '用 session 不用 JWT', why: '可撤销', title: '会话存储' },
  relay_log: { action: 'timeline', limit: 5 },
  relay_doc: { target: 'claude' }
}

test('12 个工具都能在真实档案上执行', async () => {
  const sandbox = stagePackage()
  const root = makeProject({ name: 'tools-app' })
  try {
    const moduleUrl = pathToFileURL(join(sandbox, 'lib', 'tools.js')).href
    const { createRelayTools } = await import(moduleUrl)
    const tools = createRelayTools({ settings: { relayDir: '.relay', defaultTarget: 'cursor' }, logger: null })
    assert.equal(tools.length, 12)
    const names = tools.map((tool) => tool.name)
    assert.ok(names.every((name) => name.startsWith('relay_')))
    assert.equal(new Set(names).size, names.length, '工具名不重复')

    for (const tool of tools) {
      assert.ok(typeof tool.description === 'string' && tool.description.length > 40, `${tool.name} 缺描述`)
      assert.ok(tool.output?.render !== undefined, `${tool.name} 缺 render`)
      if (toolArgs[tool.name] === undefined) continue
      const result = await tool.execute(toolArgs[tool.name], fakeExec(root))
      assert.equal(result.ok, true, `${tool.name} 失败：${result.text}`)
      assert.ok(typeof result.text === 'string' && result.text.length > 0, `${tool.name} 文本为空`)
    }

    const latest = join(root, '.relay', 'packages', 'latest.md')
    assert.ok(existsSync(latest), 'relay_export 应产出 latest.md')
    const importTool = tools.find((tool) => tool.name === 'relay_import')
    const imported = await importTool.execute({ source: latest, dryRun: true }, fakeExec(root))
    assert.equal(imported.ok, true)
    assert.equal(imported.dryRun, true)

    const docTool = tools.find((tool) => tool.name === 'relay_doc')
    const docResult = await docTool.execute({ target: 'claude', refresh: true }, fakeExec(root))
    assert.equal(docResult.ok, true)
    assert.ok(existsSync(join(root, 'CLAUDE.md')))
    assert.ok(readFileSync(join(root, 'CLAUDE.md'), 'utf8').includes('dsh-relay:begin'))
  } finally {
    cleanup(root)
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('工具参数错误返回 ok:false 而不是抛异常', async () => {
  const sandbox = stagePackage()
  const root = makeProject({ name: 'tools-err' })
  try {
    const { createRelayTools } = await import(pathToFileURL(join(sandbox, 'lib', 'tools.js')).href)
    const tools = createRelayTools({ settings: { relayDir: '.relay' }, logger: null })
    const byName = (name) => tools.find((tool) => tool.name === name)

    const missingText = await byName('relay_idea').execute({ action: 'add' }, fakeExec(root))
    assert.equal(missingText.ok, false)
    assert.equal(missingText.code, 'missing_text')

    const unknownNext = await byName('relay_next').execute({ action: 'complete', id: 'n42' }, fakeExec(root))
    assert.equal(unknownNext.ok, false)
    assert.equal(unknownNext.code, 'not_found')

    const badImport = await byName('relay_import').execute({ source: '{"schema":"nope"}' }, fakeExec(root))
    assert.equal(badImport.ok, false)
    assert.equal(badImport.code, 'invalid_package')

    const noTarget = await byName('relay_doc').execute({ target: 'custom' }, fakeExec(root))
    assert.equal(noTarget.ok, false)
    assert.equal(noTarget.code, 'missing_target')

    const noDecision = await byName('relay_decide').execute({}, fakeExec(root))
    assert.equal(noDecision.ok, false)
    assert.equal(noDecision.code, 'missing_decision')
  } finally {
    cleanup(root)
    rmSync(sandbox, { recursive: true, force: true })
  }
})
