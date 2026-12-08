import { startUpdateCheck } from '../update.js'
/**
 * dsh-handoff-relay —— 让开发进度、决策与想法在不同 AI 软件之间接力的 DSH 插件。
 *
 * 插件只做装配：所有业务逻辑在 lib/service.js，CLI（relay.mjs）与工具共用同一套。
 * @module dsh-handoff-relay
 */

import z from '@deepseek-ai/schemastery'
import { VERSION } from './model.js'
import { createRelayTools } from './tools.js'

export const name = 'handoff-relay'

/** 只需要工具注册表；接力档案写在项目目录里，不占 DSH 私有状态。 */
export const inject = ['tools']

export const Config = z.object({
  root: z.string().default(''),
  relayDir: z.string().default('.relay'),
  defaultTarget: z.string().default('generic'),
  briefBudget: z.natural().min(800).max(20_000).default(6000),
  maxDiffBytes: z.natural().min(0).max(200_000).default(24_000),
  includeDiff: z.boolean().default(false)
})

export async function apply(ctx, config) {
  startUpdateCheck()
  const settings = {
    root: typeof config.root === 'string' ? config.root.trim() : '',
    relayDir: typeof config.relayDir === 'string' && config.relayDir.trim() !== '' ? config.relayDir.trim() : '.relay',
    defaultTarget: typeof config.defaultTarget === 'string' && config.defaultTarget.trim() !== '' ? config.defaultTarget.trim() : 'generic',
    briefBudget: Number.isSafeInteger(config.briefBudget) ? config.briefBudget : 6000,
    maxDiffBytes: Number.isSafeInteger(config.maxDiffBytes) ? config.maxDiffBytes : 24_000,
    includeDiff: config.includeDiff === true
  }

  const tools = createRelayTools({ settings, logger: ctx.logger })
  for (const tool of tools) {
    ctx.effect(() => ctx.tools.register(tool), `dsh-handoff-relay: ${tool.name}`)
  }

  ctx.logger.info(
    `Handoff relay ready: ${tools.length} tools, ledger ${settings.relayDir}/ (target ${settings.defaultTarget})`
  )
}

export { VERSION }
