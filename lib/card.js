/**
 * 「日历」的分桶与渲染。
 *
 * 只做排布，不做评价：所有待办都落在某一天或「待定时间」里。
 * - 有 when：放当天；早于今天的（逾期）并入今天，标「原定 MM-DD」。
 * - 没有 when 但有 deadline：放截止日，标「截止」。
 * - 都没有：进「待定时间」，由助手追问具体时间。
 * - 30 天以外：进「更远」，只计数与举例，不丢。
 * 冲突只陈述事实：同一天同一时刻有两件事。
 *
 * 两条视觉线：
 * - 泳道：论文任务进「论文」道，其余进「生活」道。
 * - 依赖链：task.after 记录前置任务；日历上方用箭头串起来，并算出每条
 *   任务被改动时会带动哪些下游。
 */

import { addDays, weekdayLabel } from './time.js'
import { missingFields } from './tasks.js'

export const RANGE_DAYS = 30

// 现实性灰区：每天 20:00–次日 09:00 低精力；周三 18:30–20:00 组会。
// 只给界面画颜色，不输出解释。深度论文任务排期避开，琐事不受限。
export const GRAY_LOW = { start: '20:00', end: '09:00' }
export const MEETING = { weekday: 2, start: '18:30', end: '20:00' }
const FUZZY = ['抽空', '回头', '有空', '改天', '找时间', '抽时间']

export function weekdayIndex(date) {
  const parsed = new Date(`${date}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return -1
  return (parsed.getDay() + 6) % 7
}

export function dayGray(date) {
  const segs = [
    { start: '08:00', end: '09:00', kind: 'low' },
    { start: '20:00', end: '24:00', kind: 'low' },
  ]
  if (weekdayIndex(date) === MEETING.weekday) {
    segs.splice(1, 0, { start: MEETING.start, end: MEETING.end, kind: 'meeting' })
  }
  return segs
}

export function isGray(date, time) {
  if (!time) return false
  return dayGray(date).some((seg) => time >= seg.start && time < (seg.end === '24:00' ? '99:99' : seg.end))
}

function stalePaper(paper, readMap, now) {
  if (!Array.isArray(readMap) || !readMap.length) return null
  const words = String(paper || '')
    .replace(/的/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
  if (!words.length) return null
  const hits = readMap.filter(
    (item) => item && item.title && words.some((w) => String(item.title).toLowerCase().includes(w.toLowerCase())),
  )
  if (!hits.length) return null
  const lasts = hits.map((item) => item.lastRead).filter(Boolean)
  if (!lasts.length) return true // 对上了，但从未打开
  return (now - Math.max(...lasts)) / 86400 > 7
}

export function isRisky(task, readMap) {
  if (!task) return false
  if (Number(task.deferCount || 0) > 2) return true
  const action = String(task.action || '')
  if (FUZZY.some((word) => action.includes(word))) return true
  if (task.kind === 'paper' && stalePaper(task.paper, readMap, Date.now() / 1000)) return true
  return false
}


export function laneOf(task) {
  return task && task.kind === 'paper' ? 'paper' : 'life'
}

function dateOf(task) {
  return task && task.when ? String(task.when).slice(0, 10) : ''
}

function timeOf(task) {
  return task && task.when && String(task.when).length > 10 ? String(task.when).slice(11, 16) : ''
}

function deadlineOf(task) {
  return task && task.deadline ? String(task.deadline).slice(0, 10) : ''
}

/** 决定一条任务放在哪：返回日期桶，或 {undated:true}，或 null（30 天以外）。 */
function place(task, today, last) {
  const date = dateOf(task)
  if (date) {
    if (date < today) {
      return { date: today, carried: task.status === 'today', original: date, time: timeOf(task) }
    }
    if (date === today) return { date, time: timeOf(task) }
    if (date <= last) return { date, time: timeOf(task) }
    return null
  }
  const deadline = deadlineOf(task)
  if (deadline) {
    if (deadline <= last) {
      return { date: deadline < today ? today : deadline, deadlineOnly: true, original: deadline < today ? deadline : '' }
    }
    return null
  }
  return { undated: true }
}

function withPlace(spot, task) {
  return {
    ...task,
    _date: spot.date,
    _time: spot.time || '',
    _carried: Boolean(spot.carried),
    _original: spot.original || '',
    _deadlineOnly: Boolean(spot.deadlineOnly),
  }
}

function sortTasks(a, b) {
  const ta = a._time || '99:99'
  const tb = b._time || '99:99'
  if (ta !== tb) return ta.localeCompare(tb)
  return (a.createdAt || 0) - (b.createdAt || 0)
}

/** 只算还在排的任务（inbox / today）。 */
function activeTasks(tasks) {
  return (tasks || []).filter((task) => task && (task.status === 'inbox' || task.status === 'today'))
}

/** after 关系图：next 是「谁依赖我」，prev 是「我依赖谁」。 */
function linkGraph(active) {
  const ids = new Set(active.map((task) => task.id))
  const next = new Map()
  const prev = new Map()
  for (const task of active) {
    const after = Array.isArray(task.after) ? task.after.filter((id) => ids.has(id) && id !== task.id) : []
    if (!after.length) continue
    prev.set(task.id, after)
    for (const id of after) {
      const list = next.get(id) || []
      if (!list.includes(task.id)) list.push(task.id)
      next.set(id, list)
    }
  }
  return { next, prev }
}

function descendants(id, next) {
  const out = []
  const seen = new Set()
  const stack = [...(next.get(id) || [])]
  while (stack.length) {
    const cur = stack.shift()
    if (seen.has(cur)) continue
    seen.add(cur)
    out.push(cur)
    for (const child of next.get(cur) || []) stack.push(child)
  }
  return out
}

/** 把连成线的任务拆成链：有分支就拆成多条。 */
function buildChains(active, placed, links) {
  const byId = new Map(active.map((task) => [task.id, task]))
  const roots = active.filter((task) => !(links.prev.get(task.id) || []).length).map((task) => task.id)
  const out = []
  const seenPaths = new Set()

  const walk = (id, path) => {
    if (path.includes(id) || path.length > 12) return
    const nextPath = [...path, id]
    const outs = (links.next.get(id) || []).filter((child) => !nextPath.includes(child))
    if (!outs.length) {
      if (nextPath.length > 1) {
        const key = nextPath.join('>')
        if (!seenPaths.has(key)) {
          seenPaths.add(key)
          out.push(nextPath)
        }
      }
      return
    }
    for (const child of outs) walk(child, nextPath)
  }

  for (const root of roots) walk(root, [])
  return out.map((ids) =>
    ids.map((id) => {
      const task = byId.get(id)
      const spot = placed.get(id) || {}
      return {
        id,
        action: task.action,
        lane: laneOf(task),
        date: spot.date || '',
        undated: Boolean(spot.undated),
      }
    }),
  )
}

function nodeLabel(node) {
  return node.date ? `${node.action}（${node.date.slice(5)}）` : `${node.action}（待定）`
}

function findConflicts(days) {
  const out = []
  for (const day of days) {
    const byTime = new Map()
    for (const task of day.items) {
      if (!task._time) continue
      const list = byTime.get(task._time) || []
      list.push(task)
      byTime.set(task._time, list)
    }
    for (const [time, list] of byTime) {
      if (list.length < 2) continue
      out.push(`${day.date.slice(5)} ${time} 两件事撞了：${list.map((task) => task.action).join(' / ')}`)
    }
  }
  return out
}

export function buildCard(state, today, options = {}) {
  const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
  const readMap = Array.isArray(options.readMap) ? options.readMap : []
  const active = activeTasks(tasks)
  const links = linkGraph(active)
  const last = addDays(today, RANGE_DAYS)
  const buckets = new Map()
  const undated = []
  const beyond = []
  const placed = new Map()
  const counts = { total: 0, inbox: 0, doneToday: 0, undated: 0, beyond: 0, paper: 0, life: 0 }

  for (const task of tasks) {
    if (!task || typeof task !== 'object') continue
    if (task.status === 'inbox') counts.inbox += 1
    if (task.status === 'done' && task.completedAt === today) counts.doneToday += 1
    if (task.status !== 'inbox' && task.status !== 'today') continue

    counts.total += 1
    if (laneOf(task) === 'paper') counts.paper += 1
    else counts.life += 1

    const spot = place(task, today, last)
    if (!spot) {
      beyond.push(task)
      continue
    }
    if (spot.undated) {
      undated.push(task)
      placed.set(task.id, { undated: true })
      continue
    }
    placed.set(task.id, { date: spot.date })
    const list = buckets.get(spot.date) || []
    list.push(withPlace(spot, task))
    buckets.set(spot.date, list)
  }

  const days = [...buckets.keys()]
    .sort()
    .map((date) => {
      const items = buckets.get(date).sort(sortTasks)
      return { date, weekday: weekdayLabel(date), gray: dayGray(date), items }
    })

  undated.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
  beyond.sort((a, b) => String(dateOf(a) || deadlineOf(a)).localeCompare(String(dateOf(b) || deadlineOf(b))))

  counts.undated = undated.length
  counts.beyond = beyond.length

  return {
    today,
    rangeDays: RANGE_DAYS,
    days,
    undated,
    beyond,
    chains: buildChains(active, placed, links),
    conflicts: findConflicts(days),
    counts,
    _links: links,
    _all: active,
    _readMap: readMap,
  }
}

/** 一条任务的展示信息，面板与文本卡共用。 */
export function taskView(task, today, card) {
  const date = task._date || dateOf(task) || deadlineOf(task)
  const time = task._time || timeOf(task)
  const deadline = deadlineOf(task)

  let whenLabel = ''
  if (task._deadlineOnly) whenLabel = '截止'
  else if (task._original && task._original < today) whenLabel = `原定 ${task._original.slice(5)}${time ? ` ${time}` : ''}`
  else if (date === today) whenLabel = time || '今天'
  else if (time) whenLabel = time

  const meta = []
  if (task._carried && task.deferCount > 0) meta.push(`顺延 ${task.deferCount} 次`)
  if (task._deadlineOnly && task._original && task._original < today) {
    meta.push(`截止 ${task._original.slice(5)}（已过）`)
  } else if (deadline) {
    meta.push(`截止 ${deadline.slice(5)}`)
  }
  if (task.kind === 'paper') {
    if (task.paper) meta.push(`论文：${task.paper}`)
    if (task.stage) meta.push(task.stage)
  }

  const links = (card && card._links) || { next: new Map(), prev: new Map() }
  const byId = new Map(((card && card._all) || []).map((item) => [item.id, item]))
  const dependents = descendants(task.id, links.next)
  const impact = dependents.map((id) => (byId.get(id) || {}).action).filter(Boolean)
  const dependsOn = (links.prev.get(task.id) || []).map((id) => (byId.get(id) || {}).action).filter(Boolean)

  return {
    id: task.id,
    kind: task.kind,
    lane: laneOf(task),
    action: task.action,
    when: task.when,
    status: task.status,
    date,
    time,
    paper: task.paper || '',
    stage: task.stage || '',
    deadline,
    after: Array.isArray(task.after) ? [...task.after] : [],
    dependsOn,
    impact,
    whenLabel,
    meta: meta.join(' · '),
    missing: missingFields(task),
    risk: isRisky(task, card && card._readMap),
  }
}

export function panelPayload(card) {
  const view = (task) => taskView(task, card.today, card)
  return {
    today: card.today,
    dateLabel: `${card.today} ${weekdayLabel(card.today)}`,
    rangeDays: card.rangeDays,
    counts: card.counts,
    days: card.days.map((day) => ({
      date: day.date,
      weekday: day.weekday,
      gray: day.gray || [],
      items: day.items.map(view),
    })),
    undated: card.undated.map(view),
    chains: (card.chains || []).map((chain) =>
      chain.map((node) => ({
        id: node.id,
        action: node.action,
        lane: node.lane,
        date: node.date,
        undated: node.undated,
      })),
    ),
    conflicts: card.conflicts,
    beyondCount: card.beyond.length,
    beyondSample: card.beyond.slice(0, 5).map((task) => ({
      date: dateOf(task) || deadlineOf(task),
      action: task.action,
    })),
  }
}

export function renderCard(card) {
  const { today, days, undated, beyond, conflicts, counts } = card
  const out = []

  out.push(`🗓 日历 · ${today} ${weekdayLabel(today)} 起 ${card.rangeDays} 天`)
  const bits = [`共 ${counts.total} 件待办`]
  if (counts.paper) bits.push(`论文 ${counts.paper}`)
  if (counts.life) bits.push(`生活 ${counts.life}`)
  if (counts.undated) bits.push(`待定时间 ${counts.undated}`)
  if (counts.doneToday) bits.push(`今天已完成 ${counts.doneToday}`)
  out.push(bits.join(' · '))
  out.push('')

  if ((card.chains || []).length) {
    out.push('## 依赖链')
    for (const chain of card.chains) {
      out.push(`- ${chain.map(nodeLabel).join(' → ')}`)
    }
    out.push('')
  }

  for (const day of days) {
    out.push(`## ${day.date.slice(5)} ${day.weekday}`)
    const lanes = [
      ['paper', '论文'],
      ['life', '生活'],
    ]
    for (const [lane, label] of lanes) {
      const items = day.items.filter((task) => laneOf(task) === lane)
      if (!items.length) continue
      out.push(`### ${label}`)
      for (const task of items) {
        const view = taskView(task, today, card)
        const lead = view.whenLabel ? `${view.whenLabel} ` : ''
        out.push(`- [ ] ${lead}${task.action}`)
        if (view.meta) out.push(`      ${view.meta}`)
        if (view.missing.length) out.push(`      缺：${view.missing.join('、')}`)
        if (view.impact.length) out.push(`      改动会带动：${view.impact.join('、')}`)
        out.push(`      id=${task.id}`)
      }
    }
    out.push('')
  }

  if (undated.length) {
    out.push('## 待定时间')
    for (const task of undated) {
      const view = taskView(task, today, card)
      out.push(`- [ ] ${task.action}`)
      if (view.impact.length) out.push(`      改动会带动：${view.impact.join('、')}`)
      out.push('      还没有定哪天；告诉我一个日期或时间段。')
      out.push(`      id=${task.id}`)
    }
    out.push('')
  }

  if (conflicts.length) {
    out.push('## 冲突')
    for (const line of conflicts) out.push(`- ${line}`)
    out.push('')
  }

  if (beyond.length) {
    const sample = beyond.slice(0, 3).map((task) => `${(dateOf(task) || deadlineOf(task)).slice(5)} ${task.action}`)
    out.push(`## 更远`)
    out.push(`另有 ${beyond.length} 条在 ${card.rangeDays} 天以外：${sample.join('、')}${beyond.length > 3 ? '…' : ''}`)
    out.push('')
  }

  if (!days.length && !undated.length) out.push('日历上没有任何待办。')

  return out.join('\n').trimEnd()
}
