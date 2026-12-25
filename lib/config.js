/**
 * 配置与路径。
 *
 * 不导出 Config：避开对 Schemastery 的运行时依赖，也免得 config 行在下一次
 * 升级时被旧的 schema 卡住。所有键在这里合并默认值，非法值静默退回默认。
 */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export const DEFAULTS = {
  inboxFile: 'inbox.md',
  timezone: '',
  maxScanLines: 40,
}

export function resolveOptions(config) {
  const raw = config && typeof config === 'object' ? config : {}
  const opts = { ...DEFAULTS }

  if (typeof raw.inboxFile === 'string' && raw.inboxFile.trim()) {
    opts.inboxFile = raw.inboxFile.trim()
  }
  if (typeof raw.timezone === 'string' && raw.timezone.trim()) {
    opts.timezone = raw.timezone.trim()
  }
  const max = Number(raw.maxScanLines)
  if (Number.isFinite(max) && max > 0) {
    opts.maxScanLines = Math.min(200, Math.floor(max))
  }

  return opts
}

/** inbox.md 的实际路径：绝对路径直接用，否则相对会话工作目录。 */
export function inboxFilePath(opts, cwd) {
  const file = String((opts && opts.inboxFile) || 'inbox.md')
  return isAbsolute(file) ? file : resolve(cwd || process.cwd(), file)
}

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}
