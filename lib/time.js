/**
 * 日期与「when」解析。
 *
 * 一律用本地时区的 `YYYY-MM-DD` 字符串（可带 `HH:MM`），不用 Date 跨进程传，
 * 避免时区漂移。日期运算走 UTC 毫秒，绕开夏令时。
 *
 * 解析偏保守：看不懂就返回 null，由日历放进「待定时间」或直接追问，绝不猜。
 */

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function pad2(n) {
  return String(n).padStart(2, '0')
}

/** 本地时区（或配置时区）的今天，YYYY-MM-DD。 */
export function todayKey(opts, now) {
  const d = now instanceof Date ? now : new Date()
  const tz = opts && opts.timezone
  if (tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d)
      const pick = (type) => (parts.find((part) => part.type === type) || {}).value
      const y = pick('year')
      const m = pick('month')
      const day = pick('day')
      if (y && m && day) return `${y}-${m}-${day}`
    } catch {
      /* 非法时区名：退回系统本地时区 */
    }
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function utcOf(key) {
  const [y, m, d] = String(key).split('-').map(Number)
  return Date.UTC(y, (m || 1) - 1, d || 1)
}

export function addDays(key, days) {
  const date = new Date(utcOf(key) + Math.trunc(Number(days) || 0) * 86400000)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** to - from，整天数。 */
export function diffDays(fromKey, toKey) {
  return Math.round((utcOf(toKey) - utcOf(fromKey)) / 86400000)
}

export function weekdayLabel(key) {
  return `周${WEEKDAYS[new Date(utcOf(key)).getUTCDay()]}`
}

export function isValidDateKey(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key))) return false
  const [y, m, d] = String(key).split('-').map(Number)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const date = new Date(utcOf(key))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function build(dateKey, time) {
  return time ? `${dateKey} ${time}` : dateKey
}

/**
 * 解析用户给的「when」。
 * 接受：YYYY-MM-DD、YYYY-MM-DD HH:MM、今天/明天/后天、周X/下周X、
 * M月D日、M/D，以及上面的日期后面跟 HH:MM / H点(半)。
 * 看不懂返回 null。
 */
export function parseWhen(raw, today) {
  if (raw === null || raw === undefined) return null
  let s = String(raw)
    .trim()
    .replace(/[，,]/g, ' ')
    .replace(/[Tt]/g, ' ')
    .replace(/\s+/g, ' ')
  if (!s) return null

  let time = ''
  const colon = /(?:^|\s)(\d{1,2})[:：](\d{2})$/.exec(s)
  if (colon) {
    const hh = Number(colon[1])
    const mm = Number(colon[2])
    if (hh > 23 || mm > 59) return null
    time = `${pad2(hh)}:${pad2(mm)}`
    s = s.slice(0, colon.index).trim()
  } else {
    const cn = /(?:^|\s)(\d{1,2})点(半)?$/.exec(s)
    if (cn) {
      let hh = Number(cn[1])
      if (/下午|晚上|傍晚/.test(s) && hh < 12) hh += 12
      if (hh > 23) return null
      time = `${pad2(hh)}:${cn[2] ? '30' : '00'}`
      s = s.slice(0, cn.index).trim()
    }
  }

  s = s.replace(/^(在|到|于)\s*/, '').trim()
  if (!s) return null

  const relative = {
    今天: 0,
    今日: 0,
    今晚: 0,
    明天: 1,
    明日: 1,
    后天: 2,
    大后天: 3,
  }
  if (Object.prototype.hasOwnProperty.call(relative, s)) {
    return build(addDays(today, relative[s]), time)
  }

  const weekday = /^(下)?(?:周|星期|礼拜)([一二三四五六日天])$/.exec(s)
  if (weekday) {
    const want = weekday[2] === '天' ? '日' : weekday[2]
    const idx = WEEKDAYS.indexOf(want)
    if (idx < 0) return null
    const cur = new Date(utcOf(today)).getUTCDay()
    let delta = (idx - cur + 7) % 7
    if (weekday[1] && delta === 0) delta = 7
    return build(addDays(today, delta), time)
  }

  const monthDay = /^(\d{1,2})月(\d{1,2})[日号]?$/.exec(s)
  const slash = /^(\d{1,2})[/.-](\d{1,2})$/.exec(s)
  if (monthDay || slash) {
    const m = Number((monthDay || slash)[1])
    const d = Number((monthDay || slash)[2])
    const key = `${today.slice(0, 4)}-${pad2(m)}-${pad2(d)}`
    return isValidDateKey(key) ? build(key, time) : null
  }

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (iso) {
    const key = `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`
    return isValidDateKey(key) ? build(key, time) : null
  }

  return null
}

/** 截稿日只留日期（有时间也丢掉）。 */
export function parseDeadline(raw, today) {
  if (raw === null || raw === undefined) return null
  if (!String(raw).trim()) return null
  const when = parseWhen(raw, today)
  if (!when) return null
  const key = when.slice(0, 10)
  return isValidDateKey(key) ? key : null
}
