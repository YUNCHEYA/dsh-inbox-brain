/**
 * 任务的规范化、去重与更新。
 *
 * 一个任务就是一件能勾掉的事：普通任务「动作 + 时间」，论文任务再加
 * 「文献 + 阶段 + 截稿日」。缺字段不拒绝入库——缺的字段会在日历条目下用小字标出。
 */

import { parseDeadline, parseWhen } from './time.js'

const STAGES = ['读文献', '选题', '实验', '分析', '写作', '改稿', '投稿', '返修', '组会']
const STATUSES = ['done', 'dropped', 'today', 'inbox']

export function normText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
}

/** 依赖：允许数组，也允许「t_a、t_b」或逗号分隔的字符串。 */
export function normAfter(value) {
  const list = Array.isArray(value) ? value : value ? String(value).split(/[,，、;；\s]+/) : []
  const out = []
  for (const item of list) {
    const id = normText(item)
    if (id && !out.includes(id)) out.push(id)
  }
  return out.slice(0, 8)
}

/** 把 after 指向前置图，判断接上 afterIds 后是否会成环。 */
export function wouldCycle(tasks, taskId, afterIds) {
  const byId = new Map((tasks || []).map((t) => [t && t.id, t]))
  const seen = new Set()
  const stack = [...normAfter(afterIds)]
  while (stack.length) {
    const id = stack.pop()
    if (id === taskId) return true
    if (seen.has(id)) continue
    seen.add(id)
    const task = byId.get(id)
    if (task) stack.push(...normAfter(task.after))
  }
  return false
}

export function normalizeItem(raw, today, source) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: '不是对象' }
  }

  const action = normText(raw.action ?? raw.text ?? raw.title)
  if (!action) return { error: '缺 action（这件事要做什么）' }

  const kindRaw = normText(raw.kind).toLowerCase()
  const paperRaw = normText(raw.paper)
  const stageRaw = normText(raw.stage)
  const deadlineRaw = normText(raw.deadline)
  const isPaper =
    kindRaw === 'paper' ||
    kindRaw === '论文' ||
    Boolean(paperRaw || stageRaw || deadlineRaw)

  const whenRaw = normText(raw.when)
  const when = whenRaw ? parseWhen(whenRaw, today) : null
  const deadline = deadlineRaw ? parseDeadline(deadlineRaw, today) : null

  const warnings = []
  if (whenRaw && !when) warnings.push(`when「${whenRaw}」没看懂，先留空`)
  if (deadlineRaw && !deadline) warnings.push(`deadline「${deadlineRaw}」没看懂，先留空`)

  return {
    task: {
      kind: isPaper ? 'paper' : 'normal',
      action,
      when,
      paper: isPaper ? paperRaw || null : null,
      stage: isPaper ? stageRaw || null : null,
      deadline,
      after: normAfter(raw.after),
      source,
      raw: normText(raw.raw) || action,
    },
    warnings,
  }
}

export function missingFields(task) {
  if (!task || typeof task !== 'object') return []
  if (task.kind === 'paper') {
    const gaps = []
    if (!task.paper) gaps.push('文献')
    if (!task.stage) gaps.push('阶段')
    if (!task.deadline) gaps.push('截稿')
    return gaps
  }
  return task.when ? [] : ['时间']
}

/** 同一件事的判定：动作（去掉标点、大小写）+ 文献。时间不参与——改期不改事。 */
export function dedupeKey(task) {
  const action = String(task.action || '')
    .toLowerCase()
    .replace(/[，。,.!?！？；;:：、\s]/g, '')
  const paper = String(task.paper || '').toLowerCase()
  return `${task.kind}|${action}|${paper}`
}

function nextId(list, today) {
  const prefix = `t_${today.slice(5).replace('-', '')}_`
  let max = 0
  for (const task of list) {
    if (!task || typeof task.id !== 'string' || !task.id.startsWith(prefix)) continue
    const n = Number(task.id.slice(prefix.length))
    if (Number.isFinite(n) && n > max) max = n
  }
  return `${prefix}${max + 1}`
}

/** 把 items 合并进任务表；返回新表与逐条结果，不改入参。 */
export function captureTasks(tasks, items, { today, source }) {
  const list = Array.isArray(tasks) ? [...tasks] : []
  const created = []
  const merged = []
  const warnings = []
  const rejected = []
  const now = Date.now()

  for (const raw of items) {
    const norm = normalizeItem(raw, today, source)
    if (norm.error) {
      rejected.push(norm.error)
      continue
    }
    warnings.push(...norm.warnings)

    const key = dedupeKey(norm.task)
    const index = list.findIndex((task) => {
      if (!task || (task.status !== 'inbox' && task.status !== 'today')) return false
      return dedupeKey(task) === key
    })

    if (index >= 0) {
      const prev = list[index]
      const next = { ...prev, updatedAt: now }
      for (const field of ['when', 'paper', 'stage', 'deadline']) {
        if (norm.task[field] && (!prev[field] || (field === 'when' && norm.task[field] !== prev[field]))) {
          next[field] = norm.task[field]
        }
      }
      if (prev.kind === 'normal' && norm.task.kind === 'paper') next.kind = 'paper'
      if (norm.task.after && norm.task.after.length) {
        const merged = normAfter([...(prev.after || []), ...norm.task.after])
        if (merged.length) next.after = merged
      }
      if (!prev.raw) next.raw = norm.task.raw
      list[index] = next
      merged.push({ id: prev.id, action: next.action })
      continue
    }

    const task = {
      id: nextId(list, today),
      kind: norm.task.kind,
      action: norm.task.action,
      when: norm.task.when,
      paper: norm.task.paper,
      stage: norm.task.stage,
      deadline: norm.task.deadline,
      after: norm.task.after,
      status: 'inbox',
      source,
      raw: norm.task.raw,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }
    list.push(task)
    created.push(task)
  }

  return { tasks: list, created, merged, warnings, rejected }
}

export function findTask(tasks, id) {
  const wanted = normText(id)
  if (!wanted) return { error: '需要 id（card 或 capture 回执里有）' }

  const exact = (tasks || []).filter((task) => task && task.id === wanted)
  if (exact.length === 1) return { task: exact[0] }

  const partial = (tasks || []).filter(
    (task) => task && typeof task.id === 'string' && task.id.startsWith(wanted),
  )
  if (partial.length === 1) return { task: partial[0] }
  if (partial.length > 1) {
    return { error: `id 不唯一：${partial.map((task) => task.id).join('、')}` }
  }
  return { error: `找不到 id=${wanted}` }
}

export function applyUpdate(task, args, today, tasks) {
  const next = { ...task, updatedAt: Date.now() }
  const changes = []

  if (args.after !== undefined) {
    const proposed = normAfter(args.after)
    if (wouldCycle(tasks || [task], task.id, proposed)) {
      return { error: '依赖不能成环（这件等那件、那件又等这件）' }
    }
  }

  const status = normText(args.status).toLowerCase()
  if (status) {
    if (!STATUSES.includes(status)) {
      return { error: 'status 只能是 done / dropped / today / inbox' }
    }
    next.status = status
    next.completedAt = status === 'done' ? today : null
    changes.push(`状态=${status}`)
  }

  const fields = [
    ['when', '时间'],
    ['deadline', '截稿'],
    ['paper', '文献'],
    ['stage', '阶段'],
  ]
  for (const [field, label] of fields) {
    const raw = args[field]
    if (raw === undefined || raw === null || !String(raw).trim()) continue
    const value = String(raw).trim()
    if (field === 'when') {
      const parsed = parseWhen(value, today)
      if (!parsed) return { error: `when「${value}」没看懂（用 YYYY-MM-DD 或 YYYY-MM-DD HH:MM）` }
      next.when = parsed
      next.deferCount = 0 // 用户明确改了时间，顺延计数重来
    } else if (field === 'deadline') {
      const parsed = parseDeadline(value, today)
      if (!parsed) return { error: `deadline「${value}」没看懂（用 YYYY-MM-DD）` }
      next.deadline = parsed
    } else {
      next[field] = value
    }
    changes.push(`${label}=${next[field]}`)
  }

  const title = normText(args.title)
  if (title) {
    next.action = title
    changes.push('动作已改')
  }

  if (args.after !== undefined) {
    next.after = normAfter(args.after)
    changes.push(`依赖=${next.after.length ? next.after.join('、') : '无'}`)
  }

  if (!changes.length) {
    return { error: '没给要改的字段（status / when / deadline / paper / stage / title）' }
  }
  return { task: next, changes, stages: STAGES }
}
