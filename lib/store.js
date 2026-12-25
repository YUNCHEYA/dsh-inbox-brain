/**
 * 本地状态：任务、已处理行、上次出卡日期。
 *
 * 放宿主：Agent 写一次，右侧栏轮询到就变；面板里勾一下，下一次工具调用也读得到。
 * 原子写：先写临时文件再 rename，读的人不会撞上写了一半的文件。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const SEEN_LINES_MAX = 5000

export function createStore(file, defaults) {
  const fallback = JSON.parse(JSON.stringify(defaults || {}))
  let state = { ...fallback }

  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const key of Object.keys(fallback)) {
        if (key in parsed) state[key] = parsed[key]
      }
      if (Number.isFinite(parsed.revision)) state.revision = parsed.revision
      if (Number.isFinite(parsed.updatedAt)) state.updatedAt = parsed.updatedAt
    }
  } catch {
    /* 第一次跑没有文件，用默认值 */
  }

  function normalize() {
    if (!Array.isArray(state.tasks)) state.tasks = []
    state.tasks = state.tasks.filter((task) => task && typeof task === 'object' && typeof task.id === 'string')
    if (!Array.isArray(state.seenLines)) state.seenLines = []
    state.seenLines = state.seenLines.filter((hash) => typeof hash === 'string').slice(-SEEN_LINES_MAX)
    if (state.pendingScan && !Array.isArray(state.pendingScan.entries)) state.pendingScan = null
  }

  normalize()

  function get() {
    normalize()
    return JSON.parse(JSON.stringify(state))
  }

  /** 只合并默认值里声明过的键，其余忽略；写盘失败不影响返回值。 */
  function patch(partial) {
    normalize()
    const next = { ...state }
    for (const [key, value] of Object.entries(partial || {})) {
      if (!(key in fallback)) continue
      next[key] = value
    }
    next.updatedAt = Date.now()
    next.revision = (Number(state.revision) || 0) + 1
    state = next
    normalize()

    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
      renameSync(tmp, file)
    } catch {
      /* 写不进去也不该把对话拖垮 */
    }

    return get()
  }

  return { get, patch, file }
}
