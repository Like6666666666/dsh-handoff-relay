# 接力包 · notes-app · #002

> 生成：2026-03-02T10:00:00.000Z · 来自：dsh · 目标：Cursor
> 读法：先看 §0 续作指令，再看 §5 下一步，最后按 §10 的叮嘱动手。JSON 机读区在文末，可整包导入。

## 0. 续作指令

### 接力规则：notes-app

本文件是上一个 AI 留下的交接规则。开始编辑前先读完，并在第一次回复里复述目标与当前阶段。

### 现状

- 阶段：**待交接**；目标：给笔记应用加协作编辑，先把离线冲突处理做对
- 进度：已完成 3 项、进行中 1 项、待办 2 项、阻塞 1 项
- 代码：分支 `feat/crdt`，HEAD `a1b2c3d`，2 个未提交文件

### 下一步（按顺序做，做完标注验收是否通过）

1. （P0）断网重连合并策略 + 用例
   - 验收：断网 10 分钟后重连不丢改动，且同一段落冲突可回滚
2. （P1）冲突提示 UI 原型
   - 验收：设计稿走查通过，空态/单冲突/多冲突三态齐全

### 验证命令（动手前先跑一遍）

- install：`pnpm install`
- test：`pnpm test`
- build：`pnpm build`
- run：`pnpm dev`

### 约束与坑（违反过，别再犯）

- 不要升级 prosemirror 到 1.9：和 Yjs 绑定层不兼容
- 所有写操作必须经过 store.js，方便回放

### 交接叮嘱

> Yjs 的 gc 关掉是有意为之，别顺手打开；断网重连的合并策略做到一半，先看 src/crdt/reconnect.js 的 TODO。

### 当前阻塞

- 需要产品确认：冲突无法自动合并时是否阻塞编辑

### 进行中（可能只做了一半，先确认状态再继续）

- 断网 10 分钟后重连的合并策略

### 已完成（不要重复做）

- CRDT 库选型 + 压测对比（Yjs vs Automerge）（证据：bench/ crdt-compare.md，Yjs 快 3.2 倍）
- 编辑器接入 Yjs，本地双人同步跑通（证据：npm test -- sync 全绿）
- 断网重连骨架

### 已定决策（除非有强证据，否则不要推翻）

- **选中 Yjs**：Yjs 比 Automerge 快 3.2 倍（理由：笔记是长文档，合并性能优先）

### 待处理的想法与问题

- [P1] 想法：离线队列用 IndexedDB 而不是 localStorage
- [P0] 风险：Yjs 的 gc 默认关闭，长会话内存会涨
- 未决问题：多人同时编辑同一段落时，UI 是实时高亮还是只提示数量？

### 关键文件

- `src/crdt/ydoc.js` — Yjs 文档封装与持久化
- `src/store.js` — 所有写操作入口
- `bench/ crdt-compare.md` — 选型压测记录

### 最近提交

- `a1b2c3d` wip: reconnect merge skeleton
- `9f8e7d6` feat: local yjs sync
- `1c2b3a4` chore: crdt bench

### 完成后怎么回执

按下面的格式回复（或写进 `.relay/packages/latest.md` 后交回），方便接力档案继续累积：

```text
- 完成：<做了什么，证据是什么>
- 进行中：<做到哪一步，下一步动作>
- 阻塞：<缺什么/要谁决策>
- 新想法/风险：<P0-P3 一句话>
- 关键决策：<决定了什么，为什么>
- 下一步：<可验收的具体动作>
```

## 1. 项目与目标

- 项目：**notes-app**（`/Users/you/projects/notes-app`）
- 阶段：待交接（`handoff`）
- 检查点：第 2 次采集
- 现场：分支 `feat/crdt` · HEAD `a1b2c3d` · 未提交改动 2 个文件
- 语言：JavaScript（84）、CSS（12）
- 目标：给笔记应用加协作编辑，先把离线冲突处理做对

## 2. 进度

### 2.1 已完成（3）

- [x] CRDT 库选型 + 压测对比（Yjs vs Automerge） — 证据：bench/ crdt-compare.md，Yjs 快 3.2 倍
- [x] 编辑器接入 Yjs，本地双人同步跑通 — 证据：npm test -- sync 全绿
- [x] 断网重连骨架

### 2.2 进行中（1）

- [~] 断网 10 分钟后重连的合并策略

### 2.3 待办（2）

- [ ] 冲突提示 UI
- [ ] 历史版本回滚

### 2.4 阻塞（1）

- [!] 需要产品确认：冲突无法自动合并时是否阻塞编辑

## 3. 关键决策

- **d1 选中 Yjs**｜决定：Yjs 比 Automerge 快 3.2 倍｜理由：笔记是长文档，合并性能优先｜备选：Automerge（离线更稳）｜代价：Yjs 的 awareness 需要自己包一层

## 4. 想法、风险与未决问题

| 编号 | 类型 | 优先级 | 状态 | 内容 |
| --- | --- | --- | --- | --- |
| i1 | 想法 | P1 | 待处理 | 离线队列用 IndexedDB 而不是 localStorage |
| i2 | 想法 | P2 | 待处理 | 给冲突加埋点，统计真实发生率 |
| i3 | 风险 | P0 | 待处理 | Yjs 的 gc 默认关闭，长会话内存会涨 |
| q1 | 未决问题 | P1 | 待处理 | 多人同时编辑同一段落时，UI 是实时高亮还是只提示数量？（问：next-ai） |

## 5. 下一步（按优先级）

- [ ] **n1**（P0）断网重连合并策略 + 用例
  - 验收：断网 10 分钟后重连不丢改动，且同一段落冲突可回滚
- [ ] **n2**（P1）冲突提示 UI 原型
  - 验收：设计稿走查通过，空态/单冲突/多冲突三态齐全

## 6. 环境与命令

- 安装：`pnpm install`
- 测试：`pnpm test`
- 构建：`pnpm build`
- 运行：`pnpm dev`

## 7. 关键文件地图

- `src/crdt/ydoc.js` — Yjs 文档封装与持久化
- `src/store.js` — 所有写操作入口
- `bench/ crdt-compare.md` — 选型压测记录

## 8. Git 现场

- 分支 `feat/crdt` · HEAD `a1b2c3d` · 提交 42 · 最新提交：wip: reconnect merge skeleton
- 最近提交：
  - `a1b2c3d` 2026-03-02 wip: reconnect merge skeleton
  - `9f8e7d6` 2026-03-01 feat: local yjs sync
  - `1c2b3a4` 2026-02-28 chore: crdt bench
- 未提交（2）：
  - `M` `src/crdt/reconnect.js`
  - `??` `src/crdt/reconnect.test.js`
- diffstat：
```text
 src/crdt/reconnect.js      | 48 +++++++++++++++++++---
 src/crdt/reconnect.test.js | 31 +++++++++++++++
```

## 9. 约束与已知坑

- 不要升级 prosemirror 到 1.9：和 Yjs 绑定层不兼容
- 所有写操作必须经过 store.js，方便回放

## 10. 给下一个 AI 的叮嘱

> Yjs 的 gc 关掉是有意为之，别顺手打开；断网重连的合并策略做到一半，先看 src/crdt/reconnect.js 的 TODO。

---

## 附录 A. 机读数据（导入用，请勿手改）

把本文件整体交回接力方即可导入；也可执行 `node .relay/tools/relay.mjs import .relay/packages/latest.md`。

<!-- relay:json:begin -->

```json
{
  "schema": "dsh.handoff-relay/1",
  "kind": "handoff-package",
  "id": "hp-002-mm90chs0",
  "seq": 2,
  "exportedAt": "2026-03-02T10:00:00.000Z",
  "updatedAt": "2026-03-02T10:00:00.000Z",
  "to": "cursor",
  "from": {
    "tool": "dsh"
  },
  "project": {
    "name": "notes-app",
    "root": "/Users/you/projects/notes-app",
    "vcs": "git",
    "branch": "feat/crdt",
    "head": "a1b2c3d",
    "languages": [
      {
        "language": "JavaScript",
        "files": 84
      },
      {
        "language": "CSS",
        "files": 12
      }
    ]
  },
  "goal": "给笔记应用加协作编辑，先把离线冲突处理做对",
  "phase": "handoff",
  "handoffNote": "Yjs 的 gc 关掉是有意为之，别顺手打开；断网重连的合并策略做到一半，先看 src/crdt/reconnect.js 的 TODO。",
  "brief": "# 接力规则：notes-app\n\n本文件是上一个 AI 留下的交接规则。开始编辑前先读完，并在第一次回复里复述目标与当前阶段。\n\n## 现状\n\n- 阶段：**待交接**；目标：给笔记应用加协作编辑，先把离线冲突处理做对\n- 进度：已完成 3 项、进行中 1 项、待办 2 项、阻塞 1 项\n- 代码：分支 `feat/crdt`，HEAD `a1b2c3d`，2 个未提交文件\n\n## 下一步（按顺序做，做完标注验收是否通过）\n\n1. （P0）断网重连合并策略 + 用例\n   - 验收：断网 10 分钟后重连不丢改动，且同一段落冲突可回滚\n2. （P1）冲突提示 UI 原型\n   - 验收：设计稿走查通过，空态/单冲突/多冲突三态齐全\n\n## 验证命令（动手前先跑一遍）\n\n- install：`pnpm install`\n- test：`pnpm test`\n- build：`pnpm build`\n- run：`pnpm dev`\n\n## 约束与坑（违反过，别再犯）\n\n- 不要升级 prosemirror 到 1.9：和 Yjs 绑定层不兼容\n- 所有写操作必须经过 store.js，方便回放\n\n## 交接叮嘱\n\n> Yjs 的 gc 关掉是有意为之，别顺手打开；断网重连的合并策略做到一半，先看 src/crdt/reconnect.js 的 TODO。\n\n## 当前阻塞\n\n- 需要产品确认：冲突无法自动合并时是否阻塞编辑\n\n## 进行中（可能只做了一半，先确认状态再继续）\n\n- 断网 10 分钟后重连的合并策略\n\n## 已完成（不要重复做）\n\n- CRDT 库选型 + 压测对比（Yjs vs Automerge）（证据：bench/ crdt-compare.md，Yjs 快 3.2 倍）\n- 编辑器接入 Yjs，本地双人同步跑通（证据：npm test -- sync 全绿）\n- 断网重连骨架\n\n## 已定决策（除非有强证据，否则不要推翻）\n\n- **选中 Yjs**：Yjs 比 Automerge 快 3.2 倍（理由：笔记是长文档，合并性能优先）\n\n## 待处理的想法与问题\n\n- [P1] 想法：离线队列用 IndexedDB 而不是 localStorage\n- [P0] 风险：Yjs 的 gc 默认关闭，长会话内存会涨\n- 未决问题：多人同时编辑同一段落时，UI 是实时高亮还是只提示数量？\n\n## 关键文件\n\n- `src/crdt/ydoc.js` — Yjs 文档封装与持久化\n- `src/store.js` — 所有写操作入口\n- `bench/ crdt-compare.md` — 选型压测记录\n\n## 最近提交\n\n- `a1b2c3d` wip: reconnect merge skeleton\n- `9f8e7d6` feat: local yjs sync\n- `1c2b3a4` chore: crdt bench\n\n## 完成后怎么回执\n\n按下面的格式回复（或写进 `.relay/packages/latest.md` 后交回），方便接力档案继续累积：\n\n```text\n- 完成：<做了什么，证据是什么>\n- 进行中：<做到哪一步，下一步动作>\n- 阻塞：<缺什么/要谁决策>\n- 新想法/风险：<P0-P3 一句话>\n- 关键决策：<决定了什么，为什么>\n- 下一步：<可验收的具体动作>\n```",
  "progress": [
    {
      "id": "p1",
      "state": "done",
      "text": "CRDT 库选型 + 压测对比（Yjs vs Automerge）",
      "evidence": "bench/ crdt-compare.md，Yjs 快 3.2 倍",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p2",
      "state": "done",
      "text": "编辑器接入 Yjs，本地双人同步跑通",
      "evidence": "npm test -- sync 全绿",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p3",
      "state": "doing",
      "text": "断网 10 分钟后重连的合并策略",
      "evidence": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p4",
      "state": "todo",
      "text": "冲突提示 UI",
      "evidence": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p5",
      "state": "todo",
      "text": "历史版本回滚",
      "evidence": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p6",
      "state": "blocked",
      "text": "需要产品确认：冲突无法自动合并时是否阻塞编辑",
      "evidence": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "p7",
      "state": "done",
      "text": "断网重连骨架",
      "evidence": "",
      "at": "2026-03-02T10:00:00.000Z",
      "by": "dsh:deepseek-v4"
    }
  ],
  "decisions": [
    {
      "id": "d1",
      "title": "选中 Yjs",
      "decision": "Yjs 比 Automerge 快 3.2 倍",
      "why": "笔记是长文档，合并性能优先",
      "alternatives": "Automerge（离线更稳）",
      "consequences": "Yjs 的 awareness 需要自己包一层",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    }
  ],
  "ideas": [
    {
      "id": "i1",
      "kind": "idea",
      "text": "离线队列用 IndexedDB 而不是 localStorage",
      "priority": "P1",
      "status": "open",
      "source": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "i2",
      "kind": "idea",
      "text": "给冲突加埋点，统计真实发生率",
      "priority": "P2",
      "status": "open",
      "source": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "i3",
      "kind": "risk",
      "text": "Yjs 的 gc 默认关闭，长会话内存会涨",
      "priority": "P0",
      "status": "open",
      "source": "",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    }
  ],
  "questions": [
    {
      "id": "q1",
      "text": "多人同时编辑同一段落时，UI 是实时高亮还是只提示数量？",
      "owner": "next-ai",
      "status": "open",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    }
  ],
  "next": [
    {
      "id": "n1",
      "text": "断网重连合并策略 + 用例",
      "acceptance": "断网 10 分钟后重连不丢改动，且同一段落冲突可回滚",
      "priority": "P0",
      "status": "open",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    },
    {
      "id": "n2",
      "text": "冲突提示 UI 原型",
      "acceptance": "设计稿走查通过，空态/单冲突/多冲突三态齐全",
      "priority": "P1",
      "status": "open",
      "at": "2026-03-02T09:30:00.000Z",
      "by": "dsh:deepseek-v4"
    }
  ],
  "constraints": [
    "不要升级 prosemirror 到 1.9：和 Yjs 绑定层不兼容",
    "所有写操作必须经过 store.js，方便回放"
  ],
  "files": [
    {
      "path": "src/crdt/ydoc.js",
      "why": "Yjs 文档封装与持久化"
    },
    {
      "path": "src/store.js",
      "why": "所有写操作入口"
    },
    {
      "path": "bench/ crdt-compare.md",
      "why": "选型压测记录"
    }
  ],
  "commands": {
    "install": "pnpm install",
    "test": "pnpm test",
    "build": "pnpm build",
    "run": "pnpm dev"
  },
  "deps": [],
  "git": {
    "branch": "feat/crdt",
    "head": "a1b2c3d",
    "commits": 42,
    "headSubject": "wip: reconnect merge skeleton",
    "lastCommits": [
      {
        "sha": "a1b2c3d",
        "date": "2026-03-02",
        "subject": "wip: reconnect merge skeleton"
      },
      {
        "sha": "9f8e7d6",
        "date": "2026-03-01",
        "subject": "feat: local yjs sync"
      },
      {
        "sha": "1c2b3a4",
        "date": "2026-02-28",
        "subject": "chore: crdt bench"
      }
    ],
    "dirtyFiles": [
      {
        "code": " M",
        "path": "src/crdt/reconnect.js"
      },
      {
        "code": "??",
        "path": "src/crdt/reconnect.test.js"
      }
    ],
    "dirtyCount": 2,
    "diffStat": " src/crdt/reconnect.js      | 48 +++++++++++++++++++---\n src/crdt/reconnect.test.js | 31 +++++++++++++++"
  },
  "summary": {
    "phase": "handoff",
    "goal": "给笔记应用加协作编辑，先把离线冲突处理做对",
    "sequence": 2,
    "done": 3,
    "doing": 1,
    "todo": 2,
    "blocked": 1,
    "decisions": 1,
    "ideas": 3,
    "questions": 1,
    "next": 2,
    "files": 3,
    "updatedAt": "2026-03-02T10:00:00.000Z"
  }
}
```

<!-- relay:json:end -->
