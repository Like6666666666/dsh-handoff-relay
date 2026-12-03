#!/usr/bin/env node
/**
 * 安装器：把 Skill 放进项目（或全局），把插件接进 DSH profile。
 *
 *   node scripts/install.mjs                     # 只把 Skill 装到当前项目
 *   node scripts/install.mjs --project ../app    # 装到指定项目
 *   node scripts/install.mjs --global            # 装到 ~/.agents/skills（所有项目可用）
 *   node scripts/install.mjs --profile desktop   # 再把插件接进 DSH profile（需重启）
 *   node scripts/install.mjs --dry-run           # 只打印会做什么
 *
 * 不会删除任何用户文件；profile 只做「新增依赖 + 新增 bundle + 补一行 patch」。
 */

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')
const PACKAGE_NAME = 'dsh-handoff-relay'
const SKILL_NAME = 'handoff-relay'

function parseArgs(argv) {
  const flags = { project: '', profile: '', home: homedir() }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[index + 1]
    const takesValue = ['project', 'profile', 'home'].includes(key)
    if (takesValue && next !== undefined && !next.startsWith('--')) {
      flags[key] = next
      index += 1
    } else {
      flags[key] = true
    }
  }
  return flags
}

const flags = parseArgs(process.argv.slice(2))
const dryRun = flags['dry-run'] === true
const lines = []
const notes = []

function log(message) {
  lines.push(message)
}

function copySkill(destination) {
  const source = join(PACKAGE_ROOT, 'skills', SKILL_NAME)
  if (!existsSync(join(source, 'SKILL.md'))) throw new Error(`技能源文件缺失：${source}`)
  log(`${dryRun ? '（预演）' : ''}Skill → ${destination}`)
  if (dryRun) return
  mkdirSync(dirname(destination), { recursive: true })
  cpSync(source, destination, { recursive: true, force: true })
}

function patchProfile(profileName) {
  const profileDir = join(flags.home, '.dsh', 'profiles', profileName)
  const packagePath = join(profileDir, 'package.json')
  const patchPath = join(profileDir, 'cordis.patch.yml')
  if (!existsSync(packagePath)) {
    throw new Error(`找不到 profile：${profileDir}（确认名字，例如 desktop；或用 --home 指定）`)
  }
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'))
  pkg.dependencies = pkg.dependencies ?? {}
  const link = `link:${PACKAGE_ROOT}`
  const changedDependency = pkg.dependencies[PACKAGE_NAME] !== link
  pkg.dependencies[PACKAGE_NAME] = link
  pkg.dsh = pkg.dsh ?? {}
  pkg.dsh.profile = pkg.dsh.profile ?? {}
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? []
  const changedBundle = !pkg.dsh.profile.bundles.includes(PACKAGE_NAME)
  if (changedBundle) pkg.dsh.profile.bundles.push(PACKAGE_NAME)
  log(`${dryRun ? '（预演）' : ''}profile 依赖 ${changedDependency ? '已更新' : '已存在'}：${link}`)
  log(`${dryRun ? '（预演）' : ''}profile bundle ${changedBundle ? '已加入' : '已存在'}：${PACKAGE_NAME}`)
  if (!dryRun) writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')

  let patchText = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : ''
  if (!/id:\s*dsh-handoff-relay/.test(patchText)) {
    patchText = `${patchText.trimEnd()}\n- id: ${PACKAGE_NAME}\n  name: ${PACKAGE_NAME}\n  disabled: false\n`
    log(`${dryRun ? '（预演）' : ''}profile patch 已补一行：${PACKAGE_NAME}`)
    if (!dryRun) writeFileSync(patchPath, patchText, 'utf8')
  } else {
    log('profile patch 已有该插件行，未改动')
  }

  if (dryRun) return
  const install = spawnSync('pnpm', ['install'], { cwd: profileDir, encoding: 'utf8', timeout: 180_000 })
  if (install.status === 0) {
    log('pnpm install 完成')
    return
  }
  // 没有 pnpm 时退化为符号链接（与 pnpm link: 的布局一致），保证能解析到包。
  try {
    const target = join(profileDir, 'node_modules', PACKAGE_NAME)
    mkdirSync(join(profileDir, 'node_modules'), { recursive: true })
    if (!existsSync(target)) symlinkSync(PACKAGE_ROOT, target, 'dir')
    notes.push('未找到可用的 pnpm：已手动创建 node_modules 符号链接。若启动报缺依赖，请在 profile 目录执行 pnpm install。')
  } catch (error) {
    notes.push(`自动安装失败（${install.stderr?.split('\n')[0] ?? error.message}），请手动在 ${profileDir} 执行 pnpm install。`)
  }
}

try {
  const projectRoot = flags.global === true ? join(flags.home, '.agents') : resolve(flags.project || process.cwd())
  if (flags['skill-only'] !== true) {
    const skillDest = flags.global === true ? join(flags.home, '.agents', 'skills', SKILL_NAME) : join(projectRoot, '.dsh', 'skills', SKILL_NAME)
    copySkill(skillDest)
  }
  if (typeof flags.profile === 'string' && flags.profile !== '') patchProfile(flags.profile)

  const steps = []
  if (typeof flags.profile === 'string' && flags.profile !== '') steps.push('重启 DeepSeek Harness，让插件加载（工具名以 relay_ 开头）')
  steps.push('在任意项目里运行：node .relay/tools/relay.mjs status（首次会建立档案）')
  steps.push('或直接对 AI 说：「把这个项目交给 Cursor 继续」')
  log('')
  log('完成。下一步：')
  for (const [index, step] of steps.entries()) log(`  ${index + 1}) ${step}`)
  for (const note of notes) log(`  注意：${note}`)
  process.stdout.write(`${lines.join('\n')}\n`)
} catch (error) {
  process.stderr.write(`✗ ${error.message}\n`)
  process.exitCode = 1
}
