# 各 AI 软件的接线方式

目标：在 A 软件里做完一段 → 交出接力包 → 在 B 软件里接上，不丢进度、不重复劳动。

三种接线强度，按对方能力选：

| 强度 | 对方能看到 | 做法 | 适合 |
|---|---|---|---|
| 强 | 仓库 + 能跑 `node` | 用 `.relay/tools/relay.mjs` 读写档案 | Claude Code、Cursor、Codex CLI、Windsurf、DSH |
| 中 | 仓库 + 能读规则文件 | 把续作指令写进规则文件（托管区块） | Cursor、Claude Code、Copilot、Windsurf |
| 弱 | 只有聊天窗口 | 粘贴 `.relay/packages/latest.md` 的 §0（或整包） | ChatGPT 网页版、Gemini、任何无仓库权限的对话 |

## DeepSeek Harness（本插件）

1. 插件安装后工具自动出现：`relay_status`、`relay_capture`、`relay_export`、`relay_import`、`relay_brief`、`relay_handoff`、`relay_idea`、`relay_next`、`relay_decide`、`relay_log`、`relay_doc`。
2. 首次调用任意工具会在当前会话工作区建立 `.relay/`，并把零依赖 CLI 复制到 `.relay/tools/`。
3. 插件配置（profile 的 patch 层）：`root`（固定项目根）、`relayDir`、`defaultTarget`、`briefBudget`、`maxDiffBytes`。

## Claude Code / Codex CLI / 任何能跑 shell 的 Agent

```bash
# 接棒
node .relay/tools/relay.mjs status
node .relay/tools/relay.mjs brief --target claude-code --stdout   # 或 --write claude

# 干活中
node .relay/tools/relay.mjs next list
node .relay/tools/relay.mjs next complete --id n3 --evidence "npm test 全绿"
node .relay/tools/relay.mjs capture --title "接通登录" --done "接口+单测" --risk "刷新并发没测"

# 交出
node .relay/tools/relay.mjs export --to cursor --diff
```

`--json` 给脚本用；`import -` 从标准输入读包（`cat 包.md | node relay.mjs import -`）。

## Claude Code（规则文件）

- 目标文件：`CLAUDE.md`（仓库根）或子目录里的 `CLAUDE.md`。
- 推荐：`relay_doc` / CLI `doc claude --refresh`，只用托管区块，不动别人手写的规则。
- 注意：Claude Code 在会话开始读一次规则文件；改完要让对方重开会话或明确让它读文件。

## Cursor

- 目标文件：`.cursor/rules/relay.mdc`（带 `alwaysApply: true` frontmatter）。
- 也支持：把 §0 贴到 Cursor 的 "Rules for AI" 设置里（一次性，不会自动更新）。
- 注意：`.mdc` 的 frontmatter 必须保留在文件最前面；本工具的托管区块永远追加在其后。

## Codex CLI

- 目标文件：`AGENTS.md`（仓库根）。
- 习惯：Codex 更依赖命令行和测试输出，交接时务必把 `commands.test` 写清楚，让它先跑基线。

## Windsurf

- 目标文件：`.windsurf/rules/` 或 `.windsurfrules`。用 CLI `doc .windsurf/rules/relay.md` 或直接把 §0 粘进规则面板。

## GitHub Copilot

- 目标文件：`.github/copilot-instructions.md`，托管区块即可。
- 注意：Copilot 不执行命令，`§5 下一步` 要写成可复制的具体改动，不要写「跑一下测试」。

## ChatGPT 网页版 / 无仓库权限的对话

1. 粘贴 `.relay/packages/latest.md` 的 **§0 续作指令**（太长时粘 §0 + §5 + §9）。
2. 对方按「回执格式」回复。
3. 把回复整段贴回：`relay_import`（或 `node relay.mjs import -`）→ 启发式解析成档案条目。
4. 如果对方输出了 `relay:json` 附录，优先用 JSON 路径导入，精度更高。

## 双向同时开工时

- `.relay/` 有文件锁（`.relay/.lock`，30 秒自动过期），并发写入会排队而不是互相覆盖。
- 分支并行时建议每边用独立 `relayDir`（如 `.relay-branchA/`），合并时用 `import --mode merge` 或让用户挑。
- 提交 `.relay/` 到仓库是最稳的接力方式：换机器、换人、换工具都还在。
