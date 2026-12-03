/**
 * 接力档案（`.relay/relay.json`）的数据模型：默认结构、规范化、采集合并、
 * 接力包合并、快照与摘要。
 *
 * 本模块是纯函数 + 只依赖 node 内置能力，因此插件工具、独立 CLI、单测
 * 三处共用同一套逻辑，不会出现「插件写出来的包 CLI 读不懂」的漂移。
 *
 * @module dsh-handoff-relay/model
 */

export const SCHEMA = 'dsh.handoff-relay/1'
export const PACKAGE_KIND = 'handoff-package'
export const VERSION = '0.1.0'

/** 交接时的阶段标签，渲染和 CLI 都按这里的顺序展示。 */
export const PHASES = ['planning', 'implementing', 'verifying', 'blocked', 'handoff', 'done']

/** 单条进度状态。 */
export const PROGRESS_STATES = ['done', 'doing', 'todo', 'blocked', 'dropped']

/** 想法/风险的分类。 */
export const IDEA_KINDS = ['idea', 'risk', 'question', 'decision', 'bug', 'enhancement']

/** 条目生命周期状态。 */
export const ITEM_STATUSES = ['open', 'doing', 'done', 'adopted', 'dropped']

/** 优先级，P0 最高。 */
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3']

export const PHASE_LABELS = {
  planning: '规划中',
  implementing: '实现中',
  verifying: '验证中',
  blocked: '受阻',
  handoff: '待交接',
  done: '已完成'
}

export const STATE_LABELS = {
  done: '已完成',
  doing: '进行中',
  todo: '待办',
  blocked: '阻塞',
  dropped: '已放弃'
}

export const KIND_LABELS = {
  idea: '想法',
  risk: '风险',
  question: '问题',
  decision: '决策',
  bug: '缺陷',
  enhancement: '增强'
}

export const STATUS_LABELS = {
  open: '待处理',
  doing: '处理中',
  done: '已完成',
  adopted: '已采纳',
  dropped: '已放弃'
}

/** 快照上限与历史上限，防止档案无限膨胀。 */
const MAX_SNAPSHOTS = 100
const MAX_HISTORY = 500
const MAX_TEXT = 4000

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 转成清洗过的字符串（去首尾空白、限长）。 */
export function str(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return fallback
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
}

/** 转成数组；非数组一律当空数组。 */
export function list(value) {
  return Array.isArray(value) ? value : []
}

/** 归一化文本，用于判重（忽略大小写与多余空白）。 */
export function norm(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[`*_>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 生成 ISO 时间戳；测试可传固定时间。 */
export function nowIso(at) {
  if (typeof at === 'string' && at !== '') return at
  if (typeof at === 'number' && Number.isFinite(at)) return new Date(at).toISOString()
  return new Date().toISOString()
}

/** 安全比较两个 ISO 时间，缺值时视为 0。 */
export function timeOf(value) {
  const stamp = Date.parse(value ?? '')
  return Number.isFinite(stamp) ? stamp : 0
}

/** 把作者信息压成进档案里的短标签，例如 `dsh:deepseek-v4`。 */
export function authorLabel(author) {
  if (typeof author === 'string' && author.trim() !== '') return author.trim().slice(0, 80)
  if (!isObject(author)) return 'unknown'
  const tool = str(author.tool, 'ai')
  const agent = str(author.agent, '')
  const name = agent === '' ? tool : `${tool}:${agent}`
  return name.slice(0, 80)
}

/** 把任意标题转成可做文件名的 slug。 */
export function slugify(value, fallback = 'relay') {
  const text = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return text === '' ? fallback : text.slice(0, 48)
}

/** 截断长文本，保留可读性。 */
export function clip(value, max = 120) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}

/**
 * 计算集合内下一个短 id（p1/p2、d1、i1、q1、n1）。
 * @param {Array<object>} items 现有条目
 * @param {string} prefix 单字母前缀
 * @returns {string} 新 id
 */
export function nextId(items, prefix) {
  let max = 0
  for (const item of list(items)) {
    const match = /^([a-z])(\d+)$/.exec(String(item?.id ?? ''))
    if (match !== null && match[1] === prefix) max = Math.max(max, Number(match[2]))
  }
  return `${prefix}${max + 1}`
}

/** 空档案。 */
export function emptyDoc(project = {}, at = nowIso()) {
  return {
    schema: SCHEMA,
    project: {
      name: str(project.name, 'project'),
      root: str(project.root, ''),
      createdAt: at
    },
    createdAt: at,
    updatedAt: at,
    sequence: 0,
    goal: str(project.goal),
    phase: 'planning',
    state: emptyState(),
    snapshots: [],
    history: [],
    lastExport: null,
    lastImport: null
  }
}

function emptyState() {
  return {
    progress: [],
    decisions: [],
    ideas: [],
    questions: [],
    next: [],
    constraints: [],
    files: [],
    commands: {},
    deps: [],
    handoffNote: ''
  }
}

function normalizeProgress(raw) {
  return list(raw)
    .filter((item) => isObject(item) && str(item.text) !== '')
    .map((item) => ({
      id: /^p\d+$/.test(String(item.id)) ? item.id : '',
      state: PROGRESS_STATES.includes(item.state) ? item.state : 'todo',
      text: str(item.text),
      evidence: str(item.evidence),
      at: nowIso(item.at),
      by: str(item.by, 'unknown'),
      migrated: item.migrated === true
    }))
    .map((item) => (item.id === '' ? { ...item, id: '' } : item))
    .slice(-500)
}

function normalizeDecisions(raw) {
  return list(raw)
    .filter((item) => isObject(item) && (str(item.decision) !== '' || str(item.title) !== ''))
    .map((item) => ({
      id: /^d\d+$/.test(String(item.id)) ? item.id : '',
      title: str(item.title) || clip(str(item.decision), 40),
      decision: str(item.decision) || str(item.title),
      why: str(item.why),
      alternatives: str(item.alternatives),
      consequences: str(item.consequences),
      at: nowIso(item.at),
      by: str(item.by, 'unknown')
    }))
    .slice(-200)
}

function normalizeIdeas(raw) {
  return list(raw)
    .filter((item) => isObject(item) && str(item.text) !== '')
    .map((item) => ({
      id: /^i\d+$/.test(String(item.id)) ? item.id : '',
      kind: IDEA_KINDS.includes(item.kind) ? item.kind : 'idea',
      text: str(item.text),
      priority: PRIORITIES.includes(item.priority) ? item.priority : 'P2',
      status: ITEM_STATUSES.includes(item.status) ? item.status : 'open',
      source: str(item.source),
      at: nowIso(item.at),
      by: str(item.by, 'unknown')
    }))
    .slice(-500)
}

function normalizeQuestions(raw) {
  return list(raw)
    .filter((item) => isObject(item) && str(item.text) !== '')
    .map((item) => ({
      id: /^q\d+$/.test(String(item.id)) ? item.id : '',
      text: str(item.text),
      owner: str(item.owner, 'next-ai'),
      status: ITEM_STATUSES.includes(item.status) ? item.status : 'open',
      at: nowIso(item.at),
      by: str(item.by, 'unknown')
    }))
    .slice(-200)
}

function normalizeNext(raw) {
  return list(raw)
    .filter((item) => isObject(item) && str(item.text) !== '')
    .map((item) => ({
      id: /^n\d+$/.test(String(item.id)) ? item.id : '',
      text: str(item.text),
      acceptance: str(item.acceptance),
      priority: PRIORITIES.includes(item.priority) ? item.priority : 'P1',
      status: ITEM_STATUSES.includes(item.status) ? item.status : 'open',
      at: nowIso(item.at),
      by: str(item.by, 'unknown')
    }))
    .slice(-200)
}

function normalizeFiles(raw) {
  return list(raw)
    .filter((item) => isObject(item) && str(item.path) !== '')
    .map((item) => ({ path: str(item.path), why: str(item.why) }))
    .slice(-400)
}

function normalizeCommands(raw) {
  const source = isObject(raw) ? raw : {}
  const commands = {}
  for (const key of ['test', 'build', 'run', 'lint', 'install']) {
    const value = str(source[key])
    if (value !== '') commands[key] = value
  }
  return commands
}

/** 任意来源（磁盘、接力包、损坏文件）都先经过这里，保证结构可预测。 */
export function normalizeDoc(raw, fallback = {}) {
  if (!isObject(raw)) return emptyDoc(fallback)
  const base = emptyDoc(fallback, nowIso(raw.createdAt))
  const state = isObject(raw.state) ? raw.state : {}
  const doc = {
    schema: SCHEMA,
    project: {
      name: str(raw.project?.name, base.project.name),
      root: str(raw.project?.root, base.project.root),
      createdAt: nowIso(raw.project?.createdAt)
    },
    createdAt: nowIso(raw.createdAt),
    updatedAt: nowIso(raw.updatedAt),
    sequence: Number.isSafeInteger(raw.sequence) && raw.sequence >= 0 ? raw.sequence : 0,
    goal: str(raw.goal),
    phase: PHASES.includes(raw.phase) ? raw.phase : 'planning',
    state: {
      progress: normalizeProgress(state.progress),
      decisions: normalizeDecisions(state.decisions),
      ideas: normalizeIdeas(state.ideas),
      questions: normalizeQuestions(state.questions),
      next: normalizeNext(state.next),
      constraints: list(state.constraints).map((item) => str(item)).filter((item) => item !== '').slice(-100),
      files: normalizeFiles(state.files),
      commands: normalizeCommands(state.commands),
      deps: list(state.deps).map((item) => str(item)).filter((item) => item !== '').slice(-100),
      handoffNote: str(state.handoffNote)
    },
    snapshots: list(raw.snapshots).filter(isObject).slice(-MAX_SNAPSHOTS),
    history: list(raw.history)
      .filter(isObject)
      .map((item) => ({
        at: nowIso(item.at),
        action: str(item.action, 'note'),
        by: str(item.by, 'unknown'),
        note: str(item.note)
      }))
      .slice(-MAX_HISTORY),
    lastExport: isObject(raw.lastExport) ? raw.lastExport : null,
    lastImport: isObject(raw.lastImport) ? raw.lastImport : null
  }
  // 缺 id 的老数据补 id，保证后续按 id 合并稳定。
  backfillIds(doc)
  return doc
}

function backfillIds(doc) {
  for (const [key, prefix] of [
    ['progress', 'p'],
    ['decisions', 'd'],
    ['ideas', 'i'],
    ['questions', 'q'],
    ['next', 'n']
  ]) {
    for (const item of doc.state[key]) {
      if (item.id === '') item.id = nextId(doc.state[key], prefix)
    }
  }
}

/** 档案摘要：给工具文本、快照、状态行共用。 */
export function summaryOf(doc) {
  const state = doc.state ?? emptyState()
  const count = (collection, predicate = () => true) => collection.filter(predicate).length
  return {
    phase: doc.phase,
    goal: doc.goal,
    sequence: doc.sequence,
    done: count(state.progress, (item) => item.state === 'done'),
    doing: count(state.progress, (item) => item.state === 'doing'),
    todo: count(state.progress, (item) => item.state === 'todo'),
    blocked: count(state.progress, (item) => item.state === 'blocked'),
    decisions: state.decisions.length,
    ideas: count(state.ideas, (item) => item.status === 'open' || item.status === 'doing'),
    questions: count(state.questions, (item) => item.status === 'open'),
    next: count(state.next, (item) => item.status === 'open' || item.status === 'doing'),
    files: state.files.length,
    updatedAt: doc.updatedAt
  }
}

/** 未完成的高优先级下一步，交接文本里优先展示。 */
export function openNext(doc, limit = 5) {
  const order = { P0: 0, P1: 1, P2: 2, P3: 3 }
  return list(doc.state?.next)
    .filter((item) => item.status === 'open' || item.status === 'doing')
    .sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9) || timeOf(a.at) - timeOf(b.at))
    .slice(0, limit)
}

/** 未决想法/风险，交接文本里挑 P0/P1 展示。 */
export function openIdeas(doc, limit = 8) {
  return list(doc.state?.ideas)
    .filter((item) => item.status === 'open' || item.status === 'doing')
    .slice(-limit)
}

function noteChange(changed, kind, item, verb) {
  changed.push(`${kind} ${item.id}（${verb}）：${clip(item.text ?? item.title ?? item.decision, 80)}`)
}

function findByText(items, text) {
  const target = norm(text)
  return items.find((item) => norm(item.text ?? item.title ?? item.decision) === target)
}

/**
 * 把一次采集输入合并进档案，并生成检查点快照。
 *
 * 顶层语义是「增量」：同名条目更新，新条目追加，不会清空已有进度。
 * @param {object} doc 已规范化的档案
 * @param {object} input 采集输入（字段均为可选）
 * @param {{at?: string, author?: object|string, title?: string}} options
 * @returns {{doc: object, seq: number, snapshot: object, changed: string[]}}
 */
export function applyCapture(doc, input = {}, options = {}) {
  const at = nowIso(options.at)
  const by = authorLabel(options.author)
  const next = structuredClone(doc)
  const changed = []
  const seq = (next.sequence ?? 0) + 1

  const upsertProgress = (raw, state) => {
    for (const entry of list(raw)) {
      const source = typeof entry === 'string' ? { text: entry } : entry
      if (!isObject(source)) continue
      const text = str(source.text)
      if (text === '') continue
      const evidence = str(source.evidence)
      const existing = findByText(next.state.progress, text)
      if (existing !== undefined) {
        const before = `${existing.state}|${existing.evidence}`
        if (existing.state !== state) existing.state = state
        if (evidence !== '') existing.evidence = evidence
        existing.at = at
        existing.by = by
        if (`${existing.state}|${existing.evidence}` !== before) noteChange(changed, '进度', existing, '更新')
        continue
      }
      const item = {
        id: nextId(next.state.progress, 'p'),
        state,
        text,
        evidence,
        at,
        by
      }
      next.state.progress.push(item)
      noteChange(changed, '进度', item, '新增')
    }
  }

  upsertProgress(input.done, 'done')
  upsertProgress(input.doing, 'doing')
  upsertProgress(input.todo, 'todo')
  upsertProgress(input.blocked, 'blocked')

  const upsertDecision = (entry) => {
    const source = typeof entry === 'string' ? fromDecisionShorthand(entry) : entry
    if (!isObject(source)) return
    const decision = str(source.decision) || str(source.title)
    if (decision === '') return
    const existing = findByText(next.state.decisions, decision) ?? findByText(next.state.decisions, str(source.title))
    if (existing !== undefined) {
      for (const key of ['title', 'why', 'alternatives', 'consequences']) {
        const value = str(source[key])
        if (value !== '') existing[key] = value
      }
      existing.at = at
      existing.by = by
      noteChange(changed, '决策', existing, '更新')
      return
    }
    const item = {
      id: nextId(next.state.decisions, 'd'),
      title: str(source.title) || clip(decision, 40),
      decision,
      why: str(source.why),
      alternatives: str(source.alternatives),
      consequences: str(source.consequences),
      at,
      by
    }
    next.state.decisions.push(item)
    noteChange(changed, '决策', item, '新增')
  }
  for (const entry of list(input.decisions)) upsertDecision(entry)

  const upsertIdea = (entry, kind) => {
    const source = typeof entry === 'string' ? { text: entry } : entry
    if (!isObject(source)) return
    const parsed = extractPriority(str(source.text), PRIORITIES.includes(source.priority) ? source.priority : 'P2')
    const text = parsed.text
    if (text === '') return
    const existing = findByText(next.state.ideas, text)
    const priority = parsed.priority
    if (existing !== undefined) {
      existing.kind = IDEA_KINDS.includes(source.kind) ? source.kind : existing.kind
      existing.priority = priority
      if (ITEM_STATUSES.includes(source.status)) existing.status = source.status
      existing.at = at
      existing.by = by
      noteChange(changed, '想法', existing, '更新')
      return
    }
    const item = {
      id: nextId(next.state.ideas, 'i'),
      kind: IDEA_KINDS.includes(source.kind) ? source.kind : kind,
      text,
      priority,
      status: ITEM_STATUSES.includes(source.status) ? source.status : 'open',
      source: str(source.source),
      at,
      by
    }
    next.state.ideas.push(item)
    noteChange(changed, '想法', item, '新增')
  }
  for (const entry of list(input.ideas)) upsertIdea(entry, 'idea')
  for (const entry of list(input.risks)) upsertIdea(isObject(entry) ? { ...entry, kind: 'risk' } : { text: entry, kind: 'risk' }, 'risk')

  const upsertQuestion = (entry) => {
    const source = typeof entry === 'string' ? { text: entry } : entry
    if (!isObject(source)) return
    const text = str(source.text)
    if (text === '') return
    const existing = findByText(next.state.questions, text)
    if (existing !== undefined) {
      if (isObject(source) && ITEM_STATUSES.includes(source.status)) existing.status = source.status
      existing.at = at
      existing.by = by
      noteChange(changed, '问题', existing, '更新')
      return
    }
    const item = {
      id: nextId(next.state.questions, 'q'),
      text,
      owner: str(source.owner, 'next-ai'),
      status: 'open',
      at,
      by
    }
    next.state.questions.push(item)
    noteChange(changed, '问题', item, '新增')
  }
  for (const entry of list(input.questions)) upsertQuestion(entry)

  const upsertNext = (entry) => {
    const source = typeof entry === 'string' ? fromNextShorthand(entry) : entry
    if (!isObject(source)) return
    const parsed = extractPriority(str(source.text), PRIORITIES.includes(source.priority) ? source.priority : 'P1')
    const text = parsed.text
    if (text === '') return
    const existing = findByText(next.state.next, text)
    const priority = parsed.priority
    if (existing !== undefined) {
      const acceptance = str(source.acceptance)
      if (acceptance !== '') existing.acceptance = acceptance
      existing.priority = priority
      if (ITEM_STATUSES.includes(source.status)) existing.status = source.status
      existing.at = at
      existing.by = by
      noteChange(changed, '下一步', existing, '更新')
      return
    }
    const item = {
      id: nextId(next.state.next, 'n'),
      text,
      acceptance: str(source.acceptance),
      priority,
      status: ITEM_STATUSES.includes(source.status) ? source.status : 'open',
      at,
      by
    }
    next.state.next.push(item)
    noteChange(changed, '下一步', item, '新增')
  }
  for (const entry of list(input.next)) upsertNext(entry)

  for (const raw of list(input.constraints)) {
    const text = str(raw)
    if (text !== '' && !next.state.constraints.some((item) => norm(item) === norm(text))) {
      next.state.constraints.push(text)
      changed.push(`约束（新增）：${clip(text, 80)}`)
    }
  }

  for (const raw of list(input.files)) {
    const source = typeof raw === 'string' ? fromFileShorthand(raw) : raw
    if (!isObject(source)) continue
    const path = str(source.path)
    if (path === '') continue
    const existing = next.state.files.find((item) => item.path === path)
    if (existing !== undefined) {
      const why = str(source.why)
      if (why !== '') existing.why = why
      continue
    }
    next.state.files.push({ path, why: str(source.why) })
    changed.push(`文件地图（新增）：${clip(path, 80)}`)
  }

  if (isObject(input.commands)) {
    for (const key of ['test', 'build', 'run', 'lint', 'install']) {
      const value = str(input.commands[key])
      if (value !== '' && next.state.commands[key] !== value) {
        next.state.commands[key] = value
        changed.push(`命令（${key}）：${clip(value, 80)}`)
      }
    }
  }

  for (const raw of list(input.deps)) {
    const text = str(raw)
    if (text !== '' && !next.state.deps.includes(text)) {
      next.state.deps.push(text)
      changed.push(`依赖（新增）：${clip(text, 60)}`)
    }
  }

  if (str(input.goal) !== '') {
    if (next.goal !== str(input.goal)) {
      next.goal = str(input.goal)
      changed.push(`目标：${clip(next.goal, 100)}`)
    }
  }
  if (PHASES.includes(input.phase) && next.phase !== input.phase) {
    next.phase = input.phase
    changed.push(`阶段：${PHASE_LABELS[next.phase] ?? next.phase}`)
  }
  if (str(input.handoffNote) !== '' && next.state.handoffNote !== str(input.handoffNote)) {
    next.state.handoffNote = str(input.handoffNote)
    changed.push('交接叮嘱已更新')
  }

  const snapshot = {
    id: `cp-${seq}`,
    seq,
    at,
    by,
    title: str(input.title) || (seq === 1 ? '首次采集' : `检查点 ${seq}`),
    phase: next.phase,
    git: isObject(input.git) ? input.git : null,
    summary: summaryOf(next)
  }
  next.sequence = seq
  next.updatedAt = at
  next.snapshots = [...next.snapshots, snapshot].slice(-MAX_SNAPSHOTS)
  next.history = [
    ...next.history,
    { at, action: 'capture', by, note: `${snapshot.id} ${snapshot.title}` }
  ].slice(-MAX_HISTORY)

  return { doc: next, seq, snapshot, changed }
}

/** 从「… （P1）」这样的结尾里拆出优先级。 */
export function extractPriority(value, fallback = 'P2') {
  const text = str(value)
  const match = /[（(]\s*(P[0-3])\s*[）)]\s*$/.exec(text)
  if (match === null) return { text, priority: fallback }
  return { text: text.slice(0, match.index).trim(), priority: match[1] }
}

/** 把「标题：决定｜理由：…｜备选：…｜代价：…」这种速记拆成结构化决策。 */
export function fromDecisionShorthand(entry) {
  const text = str(entry)
  if (text === '') return null
  const sep = text.search(/[：:]/)
  let title = ''
  let rest = text
  if (sep > 0 && sep <= 40) {
    title = text.slice(0, sep).trim()
    rest = text.slice(sep + 1).trim()
  }
  const fields = { decision: '', why: '', alternatives: '', consequences: '' }
  for (const part of rest.split(/[｜|]/).map((value) => value.trim()).filter((value) => value !== '')) {
    const match = /^(决定|理由|备选|代价|decision|why|alternatives|consequences)[：:]\s*([\s\S]*)$/i.exec(part)
    if (match === null) {
      if (fields.decision === '') fields.decision = part
      continue
    }
    const key = { 决定: 'decision', 理由: 'why', 备选: 'alternatives', 代价: 'consequences' }[match[1]] ?? match[1].toLowerCase()
    if (key in fields) fields[key] = match[2].trim()
  }
  if (fields.decision === '') fields.decision = rest
  return {
    title: title || clip(fields.decision, 40),
    decision: fields.decision,
    why: fields.why,
    alternatives: fields.alternatives,
    consequences: fields.consequences
  }
}

/** 「做 X — 验收：Y」「(P0) 做 X」「做 X（P1）」这类速记。 */
export function fromNextShorthand(entry) {
  let text = str(entry)
  if (text === '') return null
  let acceptance = ''
  const acceptanceMatch = /(?:—|-{1,2}\s*)?验收[：:]\s*([\s\S]+)$/.exec(text)
  if (acceptanceMatch !== null) {
    acceptance = acceptanceMatch[1].trim()
    text = text.slice(0, acceptanceMatch.index).replace(/\s*[—|-]+\s*$/, '').trim()
  }
  let priority = 'P1'
  const leading = /^[（(]\s*(P[0-3])\s*[）)]\s*/.exec(text)
  if (leading !== null) {
    priority = leading[1]
    text = text.slice(leading[0].length)
  }
  const parsed = extractPriority(text, priority)
  return { text: parsed.text, acceptance, priority: parsed.priority }
}

/** 「lib/x.js — 作用」拆成文件地图条目。 */
export function fromFileShorthand(entry) {
  const text = str(entry)
  if (text === '') return null
  const match = /^(`?[^`—]+`?)\s*(?:—|-{1,2}|::)\s*([\s\S]*)$/.exec(text)
  if (match === null) return { path: text.replace(/`/g, ''), why: '' }
  return { path: match[1].replace(/`/g, '').trim(), why: match[2].trim() }
}

/**
 * 校验接力包是否可导入。
 * @returns {string[]} 问题列表，空数组表示可用
 */
export function validatePackage(pkg) {
  const issues = []
  if (!isObject(pkg)) return ['接力包不是 JSON 对象']
  if (str(pkg.schema) !== SCHEMA) {
    issues.push(`schema 不匹配：${str(pkg.schema, '(缺失)')}，本工具支持 ${SCHEMA}`)
  }
  if (str(pkg.kind) !== '' && str(pkg.kind) !== PACKAGE_KIND) {
    issues.push(`kind 不是 ${PACKAGE_KIND}：${str(pkg.kind)}`)
  }
  if (!isObject(pkg.project) && typeof pkg.project !== 'string') issues.push('缺少 project 字段')
  const hasPayload = ['progress', 'decisions', 'ideas', 'questions', 'next', 'goal', 'handoffNote'].some(
    (key) => (Array.isArray(pkg[key]) && pkg[key].length > 0) || str(pkg[key]) !== ''
  )
  if (!hasPayload) issues.push('接力包里没有任何可合并的内容')
  return issues
}

/**
 * 从档案生成可导出的接力包对象（JSON 附录里那份）。
 * @param {object} doc 档案
 * @param {{to?: string, exportedAt?: string, brief?: string, git?: object, from?: object, project?: object}} options
 */
export function packageFromDoc(doc, options = {}) {
  const exportedAt = nowIso(options.exportedAt)
  const seq = doc.sequence ?? 0
  return {
    schema: SCHEMA,
    kind: PACKAGE_KIND,
    id: `hp-${String(seq).padStart(3, '0')}-${Date.parse(exportedAt).toString(36)}`,
    seq,
    exportedAt,
    updatedAt: doc.updatedAt,
    to: str(options.to, 'generic'),
    from: isObject(options.from) ? options.from : { tool: 'dsh' },
    project: {
      name: doc.project?.name ?? 'project',
      root: doc.project?.root ?? '',
      ...(isObject(options.project) ? options.project : {})
    },
    goal: doc.goal,
    phase: doc.phase,
    handoffNote: doc.state.handoffNote,
    brief: str(options.brief),
    progress: doc.state.progress,
    decisions: doc.state.decisions,
    ideas: doc.state.ideas,
    questions: doc.state.questions,
    next: doc.state.next,
    constraints: doc.state.constraints,
    files: doc.state.files,
    commands: doc.state.commands,
    deps: doc.state.deps,
    git: isObject(options.git) ? options.git : null,
    summary: summaryOf(doc)
  }
}

function keyOfItem(item) {
  const id = str(item?.id)
  if (/^[a-z]\d+$/.test(id)) return `id:${id}`
  return `text:${norm(item?.text ?? item?.decision ?? item?.title ?? '')}`
}

function mergeFields(target, incoming, fields, incomingAt) {
  const targetAt = timeOf(target.at)
  const updated = []
  for (const { key, empty } of fields) {
    const value = incoming[key]
    const isEmpty = typeof empty === 'function' ? empty(value) : value === undefined || value === ''
    if (isEmpty) continue
    if (value === target[key]) continue
    if (incomingAt >= targetAt) {
      target[key] = value
      updated.push(key)
    }
  }
  return updated
}

/**
 * 把另一个 AI 交回来的接力包合并进本档案。
 *
 * 合并原则：
 * - 同 id（或同文本）视为同一条：按时间新者覆盖旧字段；
 * - id 相同但内容不同（另一分支的编号撞车）视为冲突，保留双方并给新来者重新编号；
 * - 只增不减：本档案里被对方漏掉的条目不会被删除。
 *
 * @param {object} doc 本档案
 * @param {object} pkg 接力包
 * @param {{at?: string, author?: object|string, mode?: 'merge'|'replace'}} options
 * @returns {{doc: object, report: {added: string[], updated: string[], conflicts: string[], skipped: string[], pkg: object}}}
 */
export function mergePackage(doc, pkg, options = {}) {
  const at = nowIso(options.at)
  const by = authorLabel(options.author)
  const mode = options.mode === 'replace' ? 'replace' : 'merge'
  const incomingAt = timeOf(pkg.updatedAt) || timeOf(pkg.exportedAt) || 0
  const next = mode === 'replace' ? structuredClone(emptyDoc(doc.project)) : structuredClone(doc)
  next.project = { ...doc.project }
  next.createdAt = doc.createdAt
  const report = { added: [], updated: [], conflicts: [], skipped: [], pkg: { id: pkg.id ?? null, seq: pkg.seq ?? 0, to: pkg.to ?? null, exportedAt: pkg.exportedAt ?? null } }

  const stampItem = (item, prefix) => {
    const id = str(item.id)
    return {
      ...item,
      id,
      at: nowIso(item.at) || at,
      by: str(item.by) || by
    }
  }

  const mergeCollection = (key, prefix, requiredKey) => {
    const targetList = next.state[key]
    const incomingList = list(pkg[key])
    for (const raw of incomingList) {
      if (!isObject(raw)) continue
      const primary = str(raw[requiredKey])
      if (primary === '') continue
      const item = stampItem(raw, prefix)
      const existing = targetList.find((candidate) => keyOfItem(candidate) === keyOfItem(item))
      if (existing === undefined) {
        const textClash = targetList.find((candidate) => norm(candidate[requiredKey]) === norm(primary))
        if (textClash !== undefined) {
          const updated = mergeFields(textClash, item, [{ key: 'evidence', empty: (v) => str(v) === '' }, { key: 'state' }, { key: 'priority' }, { key: 'acceptance' }, { key: 'status' }], incomingAt)
          if (updated.length > 0) report.updated.push(`${prefix}${textClash.id.slice(1)} ${clip(primary, 60)}（按文本匹配）`)
          else report.skipped.push(`${clip(primary, 60)}（按文本匹配，内容相同或来包更旧）`)
          continue
        }
        const fresh = { ...item, id: nextId(targetList, prefix) }
        targetList.push(fresh)
        report.added.push(`${prefix}${fresh.id.slice(1)} ${clip(primary, 60)}`)
        continue
      }
      if (norm(existing[requiredKey]) !== norm(primary)) {
        const fresh = { ...item, id: nextId(targetList, prefix) }
        targetList.push(fresh)
        report.conflicts.push(`id ${item.id} 撞车：本地「${clip(existing[requiredKey], 40)}」vs 来包「${clip(primary, 40)}」，已另编为 ${fresh.id}`)
        continue
      }
      const fields =
        key === 'progress'
          ? [{ key: 'state' }, { key: 'evidence', empty: (v) => str(v) === '' }]
          : key === 'decisions'
            ? [{ key: 'title', empty: (v) => str(v) === '' }, { key: 'decision' }, { key: 'why', empty: (v) => str(v) === '' }, { key: 'alternatives', empty: (v) => str(v) === '' }, { key: 'consequences', empty: (v) => str(v) === '' }]
            : key === 'ideas'
              ? [{ key: 'kind' }, { key: 'priority' }, { key: 'status' }]
              : key === 'questions'
                ? [{ key: 'status' }, { key: 'owner' }]
                : [{ key: 'acceptance', empty: (v) => str(v) === '' }, { key: 'priority' }, { key: 'status' }]
      const changed = mergeFields(existing, item, fields, incomingAt)
      if (changed.length > 0) {
        existing.at = item.at
        existing.by = item.by
        report.updated.push(`${prefix}${existing.id.slice(1)} ${clip(primary, 60)}`)
      } else {
        report.skipped.push(`${primary.slice(0, 60)}（内容相同或来包更旧）`)
      }
    }
  }

  mergeCollection('progress', 'p', 'text')
  mergeCollection('decisions', 'd', 'decision')
  mergeCollection('ideas', 'i', 'text')
  mergeCollection('questions', 'q', 'text')
  mergeCollection('next', 'n', 'text')

  if (mode === 'replace') {
    // replace 下先用本地数据兜底，再用包内容覆盖：保留历史快照与 project 元数据。
    next.snapshots = doc.snapshots
    next.history = doc.history
  }
  // 无论合并还是替换，档案的采集序号不应小于来包，否则状态看起来比实际旧。
  next.sequence = Math.max(next.sequence ?? 0, doc.sequence ?? 0, Number(pkg.seq) || 0)

  const pkgNewer = incomingAt >= timeOf(doc.updatedAt)
  if (str(pkg.goal) !== '' && (pkgNewer || next.goal === '')) {
    if (next.goal !== str(pkg.goal)) {
      next.goal = str(pkg.goal)
      report.updated.push('目标')
    }
  } else if (str(pkg.goal) !== '' && next.goal !== '' && next.goal !== str(pkg.goal)) {
    report.conflicts.push(`目标不一致：本地「${clip(next.goal, 40)}」vs 来包「${clip(pkg.goal, 40)}」，保留本地`)
  }
  if (PHASES.includes(pkg.phase) && (pkgNewer || next.phase === 'planning')) {
    if (next.phase !== pkg.phase) {
      next.phase = pkg.phase
      report.updated.push(`阶段：${PHASE_LABELS[pkg.phase] ?? pkg.phase}`)
    }
  }
  if (str(pkg.handoffNote) !== '' && (pkgNewer || next.state.handoffNote === '')) {
    if (next.state.handoffNote !== str(pkg.handoffNote)) {
      next.state.handoffNote = str(pkg.handoffNote)
      report.updated.push('交接叮嘱')
    }
  }

  for (const raw of list(pkg.constraints)) {
    const text = str(raw)
    if (text !== '' && !next.state.constraints.some((item) => norm(item) === norm(text))) {
      next.state.constraints.push(text)
      report.added.push(`约束 ${clip(text, 50)}`)
    }
  }
  for (const raw of list(pkg.files)) {
    if (!isObject(raw)) continue
    const path = str(raw.path)
    if (path === '') continue
    const existing = next.state.files.find((item) => item.path === path)
    if (existing === undefined) next.state.files.push({ path, why: str(raw.why) })
    else if (str(raw.why) !== '' && str(raw.why) !== existing.why) existing.why = str(raw.why)
  }
  if (isObject(pkg.commands)) {
    for (const key of ['test', 'build', 'run', 'lint', 'install']) {
      const value = str(pkg.commands[key])
      if (value !== '' && next.state.commands[key] !== value) {
        next.state.commands[key] = value
        report.updated.push(`命令 ${key}`)
      }
    }
  }
  for (const raw of list(pkg.deps)) {
    const text = str(raw)
    if (text !== '' && !next.state.deps.includes(text)) next.state.deps.push(text)
  }

  next.updatedAt = at
  next.lastImport = {
    at,
    pkgId: pkg.id ?? null,
    seq: Number(pkg.seq) || 0,
    to: str(pkg.to, ''),
    added: report.added.length,
    updated: report.updated.length,
    conflicts: report.conflicts.length
  }
  next.history = [
    ...next.history,
    {
      at,
      action: 'import',
      by,
      note: `导入接力包 ${pkg.id ?? '(无 id)'}：+${report.added.length} ~${report.updated.length} !${report.conflicts.length}`
    }
  ].slice(-MAX_HISTORY)
  return { doc: next, report }
}
