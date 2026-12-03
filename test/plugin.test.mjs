/**
 * 插件装配测试：用 stub 的 cordis 上下文验证 index.js 的导出形态、
 * Config 字段与工具注册数量（不需要真实 DSH 进程）。
 */

import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

const PACKAGE_ROOT = join(import.meta.dirname, '..')

function stage() {
  const sandbox = mkdtempSync(join(tmpdir(), 'relay-plugin-'))
  cpSync(join(PACKAGE_ROOT, 'lib'), join(sandbox, 'lib'), { recursive: true })
  writeFileSync(join(sandbox, 'package.json'), `${JSON.stringify({ name: 'dsh-handoff-relay', type: 'module' }, null, 2)}\n`)
  const scope = join(sandbox, 'node_modules', '@deepseek-ai')
  const tools = join(scope, 'dsh-tools')
  const schema = join(scope, 'schemastery')
  mkdirSync(tools, { recursive: true })
  mkdirSync(schema, { recursive: true })
  writeFileSync(join(tools, 'package.json'), `${JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', main: 'index.js' })}\n`)
  writeFileSync(join(tools, 'index.js'), 'export function defineTool(options) { return options }\nexport class ToolArgsError extends Error {}\n')
  writeFileSync(join(schema, 'package.json'), `${JSON.stringify({ name: '@deepseek-ai/schemastery', type: 'module', main: 'index.js' })}\n`)
  writeFileSync(
    join(schema, 'index.js'),
    [
      'const field = (kind) => ({',
      '  kind,',
      '  default(value) { this.value = value; return this },',
      '  min() { return this },',
      '  max() { return this }',
      '})',
      'const z = {',
      '  string: () => field(\'string\'),',
      '  number: () => field(\'number\'),',
      '  natural: () => field(\'natural\'),',
      '  boolean: () => field(\'boolean\'),',
      '  array: () => field(\'array\'),',
      '  const: (value) => field(\'const\'),',
      '  union: () => field(\'union\'),',
      '  object: (shape) => ({ __shape: shape })',
      '}',
      'export default z',
      ''
    ].join('\n')
  )
  return sandbox
}

test('插件导出 name/inject/Config/apply，并注册 12 个工具', async () => {
  const sandbox = stage()
  try {
    const mod = await import(pathToFileURL(join(sandbox, 'lib', 'index.js')).href)
    assert.equal(mod.name, 'handoff-relay')
    assert.deepEqual(mod.inject, ['tools'])
    assert.equal(typeof mod.apply, 'function')
    assert.equal(mod.VERSION, '0.1.0')

    const shape = mod.Config?.__shape ?? {}
    assert.deepEqual(Object.keys(shape).sort(), ['briefBudget', 'defaultTarget', 'includeDiff', 'maxDiffBytes', 'relayDir', 'root'])

    const registered = []
    const disposers = []
    const ctx = {
      logger: { info() {}, warn() {}, error() {} },
      tools: {
        register(tool) {
          registered.push(tool)
          const disposable = { dispose() {} }
          disposers.push(tool.name)
          return disposable
        }
      },
      effect(factory) {
        factory()
      }
    }
    await mod.apply(ctx, {
      root: '',
      relayDir: '.relay',
      defaultTarget: 'cursor',
      briefBudget: 6000,
      maxDiffBytes: 24_000,
      includeDiff: false
    })
    assert.equal(registered.length, 12)
    assert.equal(new Set(registered.map((tool) => tool.name)).size, 12)
    assert.ok(registered.every((tool) => tool.name.startsWith('relay_')))
    assert.ok(registered.every((tool) => typeof tool.execute === 'function'))
    for (const tool of registered) {
      assert.ok(tool.parameters !== null && typeof tool.parameters === 'object', `${tool.name} 缺少参数表`)
      for (const [key, spec] of Object.entries(tool.parameters)) {
        assert.ok(
          ['string', 'number', 'integer', 'boolean', 'array', 'object'].includes(spec.type),
          `${tool.name}.${key} 类型非法：${spec.type}`
        )
        if (spec.type === 'array') assert.ok(spec.items?.type !== undefined, `${tool.name}.${key} 数组缺 items`)
        if (spec.enum !== undefined) assert.ok(Array.isArray(spec.enum) && spec.enum.length > 0, `${tool.name}.${key} enum 为空`)
        if (spec.required !== undefined) assert.equal(spec.required, true, 'required 只能为 true')
        if (spec.type !== 'array' && spec.type !== 'object') assert.equal(spec.items, undefined, `${tool.name}.${key} 标量不该有 items`)
      }
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})
