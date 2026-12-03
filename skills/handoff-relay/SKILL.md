---
name: handoff-relay
description: "AI 开发接力：把项目进度、关键决策、想法与下一步整理成可移植的接力包（.relay/），在 DeepSeek Harness、Claude Code、Cursor、Codex CLI、ChatGPT 等 AI 软件之间交接、续作、回传。Use when the user says 接力/交接/换工具/继续上一个 AI 的活/把进度交给某个工具, mentions handoff/relay/context transfer, or when the project contains a .relay directory or 接力包."
---

# 开发接力（Handoff Relay）

你现在负责一件事：**让另一个 AI（或未来的自己）能无损接手这个项目**。
不是复述聊天记录，而是交出一份「目标 + 进度 + 为什么这么做 + 接下来做什么 + 怎么验证」的可执行档案。

默认中文交付，保留英文技术词（handoff、diff、acceptance）。

## 先确认手上有什么

1. 有 `relay_*` 工具（DSH 装了 dsh-handoff-relay 插件）→ 全部用工具，不要手搓 JSON。
2. 没有工具但有 `.relay/tools/relay.mjs` → 用 CLI：
   `node .relay/tools/relay.mjs …`
3. 两者都没有 → 先确认用户是不是真的要开始接力；是的话，用插件安装脚本或手动建 `.relay/relay.json`
   （结构见 `references/package-format.md`），再把 CLI 放到 `.relay/tools/`。

不要在没有工具的情况下假装调用工具，也不要在用户只想问进度时擅自导出或写文件。

## 先判断场景

| 用户说的话 | 场景 | 第一步 |
|---|---|---|
| 接力 / 交接 / 换工具 / 把进度给 Cursor/Claude/Codex | 交出接力棒 | `relay_handoff`（或 `relay_export`） |
| 继续上一个 AI 的活 / 接手 / 接着做 | 接棒 | `relay_status` → `relay_import`（若对方给了包）→ 干活 |
| 我们做到哪儿了 / 上次为什么这么改 | 查档案 | `relay_status` / `relay_log` |
| 我有个想法 / 这个坑要记住 | 记录 | `relay_idea` / `relay_capture` |
| 同步 CLAUDE.md / .cursor/rules | 写规则文件 | `relay_doc` |
| 来源 AI 导不出进度和对话（任何产品） | 抢救档案 | 场景 D：`relay_exploit` |

拿不准时先 `relay_status`，档案会告诉你有没有在接力中。

## 三条铁律

1. **档案是唯一事实来源。** 任何「完成了什么」的结论先看 `relay_status`，不要凭记忆或聊天上下文断言。
2. **只增不删，带证据。** 进度写「做了什么 + 怎么验证的」，不写「基本完成」；已完成的条目永远保留。
3. **交接前先跑验证命令。** 把 `state.commands` 里的 test/build 跑一遍，把命令和结果一起写进检查点。下一个 AI 靠这个确认基线，不靠信任。

## 工具速查

| 工具 | 用途 | 什么时候用 |
|---|---|---|
| `relay_status` | 看阶段/进度/下一步/最近交接 | 任何接力话题的第一句 |
| `relay_capture` | 记录检查点（增量合并 + git 快照） | 里程碑、踩坑、阶段性收尾 |
| `relay_export` | 生成 `.relay/packages/*.md` 接力包 | 要把整包交给别人 |
| `relay_import` | 导入外部 AI 交回的包（JSON/Markdown） | 接棒、合并对方进度 |
| `relay_brief` | 只生成「续作指令」提示词 | 粘贴到别的工具、写规则文件 |
| `relay_handoff` | capture + export（+ 写规则文件）一步到位 | 用户说「交给 X」 |
| `relay_idea` | 想法/风险/问题，可 promote 成下一步 | 用户随口提到但还没做 |
| `relay_next` | 下一步队列（带验收标准） | 拆任务、完成打勾 |
| `relay_decide` | 关键决策 + 理由 + 代价 | 有取舍、怕被后人推翻时 |
| `relay_log` | 历史检查点与检索 | 复盘、「上次为什么」 |
| `relay_doc` | 写 CLAUDE.md/AGENTS.md/.cursor 规则 | 让别的工具自动读到上下文 |

## 场景 A：交出接力棒（本工具 → 另一个）

1. 先 `relay_status`，确认档案不是空的；空就先 `relay_capture` 补目标与现状。
2. 用 `relay_handoff`，至少要给：`to`（接收方）、`phase: "handoff"`、`done`、`doing`、`next`、`handoffNote`。
   - `next` 每条都要能验收：「接通登录失败提示 — 验收: 401 时 UI 显示后端 message」。
   - `handoffNote` 写成人话：「auth.js 的结构别动，token 刷新逻辑和 UI 强耦合」。
3. 需要对方自动读到时才加 `doc`（`claude`/`agents`/`cursor`/`copilot`），否则不要往别人仓库写文件。
4. 回报给用户**具体路径**，并告诉他两种用法：
   - 整包：`.relay/packages/latest.md`
   - 只贴提示词：文件里的 `§0 续作指令`

## 场景 B：接棒（另一个 AI → 本工具）

1. `relay_status`。若 `lastExport` 指向的文件存在，读 `.relay/packages/latest.md` 的 `§0`、`§5`、`§9`，不要通读全文。
2. 用户给了对方的包（文本或路径）→ `relay_import`，先 `dryRun: true` 看报告；有冲突就 `relay_log` 查，再问用户保哪边。
3. 跑 `state.commands` 里的验证命令。**基线不通过就别加新功能**，先把失败写进 `relay_capture` 的 `blocked`，并告诉用户。
4. 用 1-2 句话向用户复述：目标 / 当前阶段 / 你要先做哪一条。然后开工，不要等确认。
5. 每完成一条 `relay_next`：`relay_next complete` + `relay_capture`（证据写清命令或测试名）。

## 场景 C：中途记录

- 一次 `relay_capture` 控制在 5-15 条，标题写结论（「接通登录」而不是「今天的工作」）。
- 决策有取舍 → `relay_decide`（why / alternatives / consequences 至少写两个），别塞进进度里。
- 想法、风险、待拍板问题 → `relay_idea`，优先级：P0 丢了会返工 / P1 影响交接质量 / P2 以后做 / P3 想想。
- 需求变更：先 `relay_capture` 记下变更本身，再改下一步，避免上一版进度被悄悄抹掉。

## 外部 AI 没有插件时

项目里的 `.relay/tools/relay.mjs` 是零依赖 CLI，任何能跑 `node` 的软件都能用：

```bash
node .relay/tools/relay.mjs status
node .relay/tools/relay.mjs capture --title "接通登录" \
  --done "登录接口 + 单测" \
  --idea "token 改存钥匙串（P1）" \
  --next "补 401 提示 — 验收: 错误映射用例通过" \
  --note "别动 auth.js 的结构"
node .relay/tools/relay.mjs export --to claude-code
node .relay/tools/relay.mjs brief --target cursor --stdout
node .relay/tools/relay.mjs import .relay/packages/latest.md
```

完全不能跑命令的环境（ChatGPT 网页版）：让对方按 `§0 续作指令` 最后那段「回执格式」回复，
用户把回复贴回来后用 `relay_import`（Markdown 启发式解析）合并。

## 场景 D：来源 AI 无法导出（任何产品都适用）

这是最常见的真实情况：对方能写代码，但**拿不出进度和对话记录**。
网页版助手、别人电脑上跑的 AI、已关闭的会话、没有导出功能的自建工具，都按这条处理。

**先跑 `relay_exploit`**：它会给出回执提示词、可选直接导入原文、可选从代码反推。
下面三档是它背后的决策树：

### D1 用户手里有一段它的汇报（截图 / 复制文字 / 存成文件）

让用户原样贴过来（或存成 `.md` 文件），然后 **直接 `relay_import`**：

```
relay_import({ source: "用户贴过来的中文汇报…", dryRun: true })
relay_import({ source: "…" })                       // 确认后正式合并
relay_import({ file: "汇报.md" })                   // 或直接从项目内文件导入
// 或一步到位：
relay_exploit({ from: "某助手", text: "…", infer: false })
```

解析器认这些形状，不需要用户改写：

```text
哥哥好～这段帮你做完了：           ← 寒暄，自动忽略
已完成：                          ← 开章节，下面的列表承接
- 登录页的错误提示补上了
进行中：删除弹窗样式还没定          ← 同一行也认
新想法：把 token 改成刷新（P1）     ← 行内优先级
风险：刷新并发没测
下一步：加迁移脚本（P0）
```

导入后会报告「新增/更新/冲突/跳过」，以及 **未能自动归类** 的行（如实列出，不静默丢）。
认不出的重要内容，用 `relay_capture` 手工补 1-2 条即可。

**不要**为了「格式正确」让用户重写汇报 —— 他手上的原文才是最接近事实的东西。

### D2 用户还能对来源 AI 说一句话（信息质量最高，值得引导）

先 `relay_exploit({ from: "某助手", goal: "…" })` 拿到「回执提示词」，原样发过去，
或用 `.relay/packages/latest.md` 的 `§0` 末尾「回执格式」：

```text
- 完成：<做了什么 + 证据>
- 进行中：<做到哪一步>
- 阻塞：<缺什么>
- 新想法/风险：<P0-P3 一句话>
- 关键决策：<决定了什么，为什么>
- 下一步：<可验收动作 — 验收: 怎么算完成>
```

收到后同样 `relay_import`。这一档的信息质量最高，值得引导。

### D3 代码已在本地，但进度完全拿不到

不要试图还原对话。改为**从代码现场反推最小档案**，并明确标注推断来源：

1. `git log` / `git status` 看它改了什么、做到哪一步（已自动进 `relay_capture` 的 git 快照）。
2. `relay_capture` 写：`goal`（问用户一句）、`doing`（从 git 推的）、
   `constraints: ["以下进度由代码推断，未经原 AI 确认"]`、`questions`（把不确定的列成问题）。
3. 告诉用户：「对方那边取不到进度，我按本地代码整理了一版，标了『未经确认』的部分需要你确认。」
4. 之后每推进一段就 `relay_capture`，档案从这一刻开始真实可信。
5. 也能直接 `relay_exploit({ from, goal, infer: true })` 一步生成这版推断档案。

**绝不要**把「推断出来的进度」当成「已完成」—— 那会让下一个 AI 在沙地上盖楼。

### D 档的通用提醒

- 用户优先要给**原始汇报**而不是让你复述：复述会丢细节，原件能反复解析。
- 交接方向用 `to`/`target` 区分：本地 Agent（`cursor`/`claude-code`/`codex`/`trae`…）看得见仓库；
  `web`/`chatgpt`/`doubao` 这类只有对话窗口，续作指令已按「请用户贴代码」改写。
- 导入报告里出现大量「未能自动归类」时，先问用户哪几条重要，再逐条 `relay_capture`，
  不要批量塞进 `handoffNote`。
- 档案一旦建立，之后每个 AI 都写 `.relay/`，就不会再有「进度找不回来」的问题。

## 反模式

- ❌ 把源码整段抄进档案 —— 用文件地图 + git 快照，档案只放结论。
- ❌ 没有证据的「已完成」—— 会被下一个 AI 当既成事实，返工成本最高。
- ❌ 动辄 `mode: "replace"` —— 只增不删是默认；覆盖必须用户明确要求。
- ❌ 把 token、密钥、内部地址写进 `handoffNote` —— `.relay/` 通常会进 git。
- ❌ 交接包只写「继续做」—— 没有验收标准和验证命令的交接等于没交。
- ❌ 用户只是想问进度，却触发导出/写文件 —— 先 `relay_status`，别自作主张改仓库。

## 交付前自检

- [ ] `relay.json` 的 `sequence` 增加了，`updatedAt` 是刚才
- [ ] `next` 里没有「继续优化」这种没法验收的条目
- [ ] `latest.md` 的 `§0` 有实质内容，`§5` 至少一条带验收
- [ ] 设了 `doc` 的话，托管区块 `dsh-relay:begin/end` 在目标文件里
- [ ] 回报了具体路径，而不是「已经交接好了」

需要更细的字段语义看 `references/package-format.md`，各工具的接线方式看 `references/adapters.md`，
合并冲突与隐私边界看 `references/pitfalls.md`。
