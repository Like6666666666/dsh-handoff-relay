# dsh-handoff-relay

**AI 开发接力**：把「做到哪儿了、为什么这么做、下一步做什么、怎么验证」整理成一份可移植的接力包，
在 DeepSeek Harness、Claude Code、Cursor、Codex CLI、ChatGPT 之间接着干活，不丢进度、不重复劳动、不推翻旧决策。

一句话：**换 AI 不换脑子。**

## 它解决什么

换工具时最常丢的三样东西：

1. **进度** —— 做到哪一步、哪些已经验过、哪些是半成品。
2. **理由** —— 为什么用 session 不用 JWT；为什么这个文件不能动。
3. **想法** —— 那些还没做、但交接后必须记住的风险与点子。

聊天记录搬不过去，`.relay/` 可以。它是项目里的纯文本档案，任何 AI、任何机器、任何编辑器都读得懂。

## 30 秒上手

### 1. 在 DSH 里（插件，带 11 个工具）

装好插件后直接说人话：

> 把这个项目交给 Cursor 继续，先把进度和注意事项整理好

模型会调 `relay_handoff`（采集 → 导出 → 可选写规则文件），产出：

```
.relay/relay.json                     ← 档案（唯一真相，累积检查点）
.relay/packages/latest.md             ← 接力包（§0 续作指令 + 进度 + 下一步 + JSON 附录）
.relay/packages/003-app-2026-... .md  ← 每次导出的历史快照
.relay/tools/relay.mjs                ← 零依赖 CLI，给没有插件的外部 AI
```

然后把 `latest.md` 贴给/指给下一个 AI，或让它直接读 `.relay/packages/latest.md`。

### 2. 不在 DSH 里（CLI，任何能跑 node 的软件）

```bash
node .relay/tools/relay.mjs status                 # 我在哪
node .relay/tools/relay.mjs brief --target cursor  # 给我续作指令
node .relay/tools/relay.mjs capture \
  --title "接通登录" \
  --done "登录接口 + 单测" \
  --risk "刷新并发未测" \
  --next "补 401 提示 — 验收: 错误映射用例通过" \
  --note "别动 auth.js 的结构"
node .relay/tools/relay.mjs export --to claude-code
node .relay/tools/relay.mjs import .relay/packages/latest.md
```

### 3. 来源 AI 导不出进度（任何产品都适用）

代码在你本地、但写代码的 AI 拿不出进度和对话——这是最常见的真实情况。
一条命令拿到该发的提示词：

```bash
node .relay/tools/relay.mjs exploit --from "某个助手" --goal "一句话目标"
```

它做三件事：给你一段**回执提示词**（发给来源 AI，让它按固定格式复述）、
允许你**直接导入手上的原文**、拿不到什么时**从代码现场反推**并标注「未经确认」。

```bash
node .relay/tools/relay.mjs import --file 汇报.md --dry-run   # 先预演
node .relay/tools/relay.mjs import --file 汇报.md             # 再合并
```

详细三步走、六问口述清单和常见疑问见 **[外部AI进度抢救单](外部AI进度抢救单.md)**。

能自动识别的中文口语（来源 AI 不按格式回也不会整段丢）：

```text
已完成：登录页 + 列表页接口
进行中：分页
风险：刷新并发没测
新想法：token 改存钥匙串（P1）
下一步：加迁移脚本（P0）
```

认不出的行会进「未能自动归类」并在报告里列出，绝不静默丢弃。

## 工具清单

| 工具 | 作用 |
|---|---|
| `relay_status` | 阶段/进度/下一步/未决问题/最近交接/CLI 路径 |
| `relay_capture` | 记录检查点：进度、决策、想法、风险、问题、下一步、约束、文件地图、命令、叮嘱（增量合并，不覆盖历史） |
| `relay_export` | 生成接力包（Markdown + JSON + latest.md），按接收方工具改写 §0 |
| `relay_import` | 导入外部 AI 交回的包（文本 / `file` 路径），带冲突报告与 dryRun |
| `relay_exploit` | **通用抢救入口**：回执提示词 + 原文导入 + 从代码反推（标注未确认） |
| `relay_brief` | 只生成续作指令，按字符预算裁剪 |
| `relay_handoff` | capture + export（+ 写规则文件）一步交接 |
| `relay_idea` | 想法/风险/问题，可 `promote` 成带验收的下一步 |
| `relay_next` | 下一步队列：add/list/update/complete/drop |
| `relay_decide` | 关键决策：决定 / 理由 / 备选 / 代价 |
| `relay_log` | 检查点时间线、单条详情、全档案检索 |
| `relay_doc` | 把续作指令写入 CLAUDE.md / AGENTS.md / .cursor/rules / copilot-instructions（托管区块，幂等） |

CLI 与工具是同一套逻辑（`lib/service.js`），行为一致。

## 安装

### 插件（DSH）

```bash
node scripts/install.mjs --profile desktop      # 写入 profile 并尝试 pnpm install
# 然后重启 DeepSeek Harness，工具就出现了
```

或者手动在 profile 里：

1. `package.json` 的 `dependencies` 加 `"dsh-handoff-relay": "link:/绝对路径/dsh-handoff-relay"`
2. `dsh.profile.bundles` 加 `"dsh-handoff-relay"`
3. profile 的 `cordis.patch.yml` 加：

```yaml
- id: dsh-handoff-relay
  name: dsh-handoff-relay
  config:
    defaultTarget: cursor
    briefBudget: 8000
```

4. `pnpm install` 后重启。

插件配置项：`root`（固定项目根，默认用会话工作区）、`relayDir`（默认 `.relay`）、
`defaultTarget`、`briefBudget`、`maxDiffBytes`、`includeDiff`。

### Skill（让任意 AI 知道怎么接力）

```bash
# 只给当前项目
node scripts/install.mjs --project /path/to/project

# 给这台机器的所有项目（~/.agents/skills）
node scripts/install.mjs --global

# 插件 + 技能一起
node scripts/install.mjs --profile desktop --global
```

Skill 位于 `skills/handoff-relay/`：`SKILL.md` + 三份 references（字段语义、各工具接线、冲突与坑）。

## 设计原则

- **单一真相**：`.relay/relay.json` 是事实来源，聊天记录不是。任何「完成了什么」先查档案。
- **只增不删**：采集是增量合并；已完成、已决策的条目永远保留，交接包才敢让人接着改。
- **证据优先**：每条进度都可以带证据（命令、测试名、截图路径），没有证据的「已完成」会被下一个 AI 当负担。
- **时间判定**：合并时按 ISO 时间新者覆盖；来包更旧就忽略并记冲突，不静默覆盖。
- **预算意识**：单包默认控制在几十 KB，`brief` 默认 6000 字符，超出按信息密度砍。
- **可移植**：Markdown 给人，JSON 给机器；探测不到 JSON 时用启发式解析兜底。

## 支持矩阵

| 接收方 | 接入方式 | 自动读规则 |
|---|---|---|
| DeepSeek Harness | 插件工具 | ✔（`relay_doc` 写 AGENTS.md 等） |
| Claude Code | CLI + `CLAUDE.md` 托管区块 | ✔（会话开始时读） |
| Cursor | CLI + `.cursor/rules/relay.mdc`（`alwaysApply`） | ✔ |
| Codex CLI | CLI + `AGENTS.md` | ✔ |
| Windsurf | CLI + `.windsurf/rules/` | ✔ |
| GitHub Copilot | `.github/copilot-instructions.md` | ✔（不执行命令） |
| Trae / Kiro / Cline / Gemini CLI | CLI + 对应规则文件 | ✔ |
| ChatGPT / 豆包 / 任何网页助手 | `--to web`（或具体名）粘贴 §0，回执格式回传 | ✘（靠粘贴，已按无仓库权限改写口吻） |
| 未列出的自建/内网工具 | `--to generic` 或 `--to web`，无需改代码 | 取决于对方 |

## 隐私与提交

- `.relay/` 常进 git。**不要**把 token、密钥、内网地址写进 `handoffNote` / `evidence` / `constraints`。
- 建议提交：`relay.json`、`packages/latest.md`。
- 建议 `.gitignore`：`.relay/tools/`、`.relay/.lock`、`packages/` 里的历史快照（按需）。

## 开发

```bash
node --test test/          # 单元 + 端到端 + CLI 测试（无需安装依赖）
node relay.mjs --help      # CLI 帮助
```

无任何运行时依赖（只用 Node 内置模块），`engines: node >= 22.12`。

## 已知限制

- Markdown 启发式解析认得：本工具导出的结构、约定回执格式、中文口语汇报（已完成/进行中/阻塞/想法/风险/下一步/决策 + 行内优先级），与具体产品无关。彻底自由的长文仍会丢细节：认不出的行会进「未能自动归类」，优先用 JSON 附录。
- 代码块不会搬进档案，只在「未能自动归类」里提示「含 N 段代码」。
- 不做自动 git 提交：是否提交 `.relay/` 由用户决定。
- 同时多个 AI 写同一档案时靠文件锁串行化，30 秒过期；跨机器并发请用分支隔离。
- 决策/想法的「理由」由模型总结，可能失真——交接包里保留原文与时间，方便人类核对。

MIT License。
