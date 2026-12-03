# 接力档案与接力包的字段语义

两份东西要分清：

| 文件 | 角色 | 谁写 |
|---|---|---|
| `.relay/relay.json` | **本项目的档案**（唯一真相，累积所有检查点） | 本工具的 `relay_capture` / CLI `capture` |
| `.relay/packages/*.md` | **一次交出的接力包**（某一时刻的快照） | `relay_export` / CLI `export` |

接力包可以有很多份，档案只有一份。导入是把包并回档案，不是替换档案。

## relay.json

```jsonc
{
  "schema": "dsh.handoff-relay/1",
  "project": { "name": "my-app", "root": "/abs/path", "createdAt": "2026-01-01T00:00:00.000Z" },
  "sequence": 3,                    // 采集了几次；每次 capture 加 1
  "goal": "一句话目标",
  "phase": "implementing",          // planning | implementing | verifying | blocked | handoff | done
  "state": {
    "progress":  [{ "id": "p1", "state": "done", "text": "...", "evidence": "...", "at": "...", "by": "dsh:model" }],
    "decisions": [{ "id": "d1", "title": "...", "decision": "...", "why": "...", "alternatives": "...", "consequences": "..." }],
    "ideas":     [{ "id": "i1", "kind": "idea|risk|question|decision|bug|enhancement", "text": "...", "priority": "P0-P3", "status": "open|doing|done|adopted|dropped" }],
    "questions": [{ "id": "q1", "text": "...", "owner": "next-ai|human", "status": "open" }],
    "next":      [{ "id": "n1", "text": "...", "acceptance": "...", "priority": "P0-P3", "status": "open|done|dropped" }],
    "constraints": ["不要改 auth.js 的结构"],
    "files":     [{ "path": "lib/auth.js", "why": "token 刷新逻辑" }],
    "commands":  { "test": "npm test", "build": "npm run build" },
    "deps":      ["express", "zod"],
    "handoffNote": "给下一个 AI 的叮嘱"
  },
  "snapshots": [{ "id": "cp-1", "seq": 1, "at": "...", "by": "...", "title": "...", "phase": "...", "git": { "branch": "...", "head": "abc1234", "commits": 12, "dirtyCount": 3, "dirtyFiles": ["src/a.js"] }, "summary": { "done": 1, "doing": 0, "todo": 2, "blocked": 0, "decisions": 1, "ideas": 2, "questions": 0, "next": 3 } }],
  "history":   [{ "at": "...", "action": "capture|export|import", "by": "dsh:model", "note": "cp-2 接通登录" }],
  "lastExport": { "at": "...", "seq": 3, "to": "claude-code", "path": ".../latest.md", "bytes": 12345 },
  "lastImport": { "at": "...", "pkgId": "hp-003-...", "seq": 3, "to": "", "added": 2, "updated": 1, "conflicts": 0 }
}
```

### id 的规则

- 前缀固定：进度 `p`、决策 `d`、想法 `i`、问题 `q`、下一步 `n`，后接递增数字。
- 同一个项目里 id 不复用；导入撞 id 时会给新来者重新编号，并在报告里写「冲突」。
- 手写 Markdown 里可以省略 id，导入时按文本匹配。

### 条目的「新」怎么判断

按 `at`（ISO 时间）比较；整包合并时先用包的 `updatedAt`/`exportedAt` 与本档案 `updatedAt` 比。
时间无法解析时（手写包常见），视为「不更新」，冲突会记进报告，不静默覆盖。

## 接力包（packages/*.md）

正文是给人看的固定章节，末尾 `附录 A` 是 JSON 机读区（`relay:json:begin/end` 包裹）。

| 章节 | 内容 | 谁最需要 |
|---|---|---|
| §0 续作指令 | 一段可直接投喂的提示词（按接收方工具改写） | 下一个 AI |
| §1 项目与目标 | 阶段、git 现场、语言分布、目标 | 双方 |
| §2 进度 | 已完成/进行中/待办/阻塞，带证据 | 双方 |
| §3 关键决策 | 决定 + 理由 + 备选 + 代价 | 下一个 AI（防推翻） |
| §4 想法与风险 | 表格：编号/类型/优先级/状态/内容 | 人类评审 |
| §5 下一步 | 按优先级，带验收标准 | 下一个 AI（直接干活） |
| §6 环境与命令 | install/test/build/lint/run | 下一个 AI |
| §7 关键文件地图 | 路径 + 作用，不是源码 | 下一个 AI |
| §8 Git 现场 | 分支/HEAD/提交/未提交清单/diffstat | 需要对齐版本时 |
| §9 约束与坑 | 违反过的规则 | 下一个 AI |
| §10 叮嘱 | 同事口吻的注意事项 | 下一个 AI |
| 附录 A | JSON，导入用 | 本工具 |

### 大小预算

- 默认单包含 30 条进度/20 条决策/40 条想法/12 条下一步/30 个文件，超出只写「另有 N 条，见 JSON」。
- `brief`（§0）默认 6000 字符，按 `git > files > ideas > decisions > done > doing` 的顺序砍。
- 需要全文时给接收方 `.relay/packages/latest.md` 或 `.json`，不要试图把一切塞进一条聊天消息。

## 回执格式（外部 AI 没有工具时）

让对方按这个格式回复，本工具能启发式解析：

```text
- 完成：<做了什么 + 证据>
- 进行中：<做到哪 + 下一步动作>
- 阻塞：<缺什么/要谁决定>
- 新想法/风险：<P0-P3 一句话>
- 关键决策：<决定了什么，为什么>
- 下一步：<可验收动作 — 验收: 怎么算完成>
```

能用 JSON 时更好：把 §0 或档案里的结构改成同名 JSON 发回来，`relay_import` 会走精确路径。
