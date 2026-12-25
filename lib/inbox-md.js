/**
 * 读本地 inbox.md 里「还没处理过」的行。
 *
 * 只读，不回写。已处理按行内容的 sha1 记：用户改一个字，那一行会重新出现，
 * 这是刻意的——宁可重复问，也不要静默吞掉。
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

function hashLine(text) {
  return createHash('sha1').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex')
}

export function scanInbox(file, seenLines, maxLines) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    const code = err && err.code === 'ENOENT' ? '文件不存在' : String((err && err.message) || err)
    return { ok: false, error: code }
  }

  const seen = new Set(Array.isArray(seenLines) ? seenLines : [])
  const limit = Math.max(1, Number(maxLines) || 40)
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  const entries = []
  let total = 0
  let skipped = 0
  let overflow = 0

  lines.forEach((raw, index) => {
    const text = raw.trim()
    if (!text) return
    total += 1

    // 标题与注释不是待办
    if (/^#{1,6}\s/.test(text)) return
    if (/^<!--.*-->$/.test(text) || /^<!--/.test(text)) return
    // 引用块只是备注，不当任务
    if (/^>/.test(text)) return

    const hash = hashLine(text)
    if (seen.has(hash)) {
      skipped += 1
      return
    }
    if (entries.length >= limit) {
      overflow += 1
      return
    }
    entries.push({ line: index + 1, hash, text })
  })

  return { ok: true, file, total, skipped, entries, overflow }
}
