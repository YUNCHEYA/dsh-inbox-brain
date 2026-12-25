/**
 * Host half of dsh-inbox-brain —— 「收件箱 · 倒一下脑子」。
 *
 * 纯本地：任务存在 $DSH_HOME/inbox-brain/state.json。
 * 宿主提供三样东西：
 *   - `inbox` 工具（scan / capture / card / update）
 *   - `inbox-brain` skill（触发词：倒一下脑子 / 收件箱 / 今天清空）
 *   - GET/POST /dsh-inbox-brain/calendar-marks（右侧栏「日历」面板读、勾选写）
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { dshHome, inboxFilePath, resolveOptions } from './config.js'
import { createStore } from './store.js'
import { scanInbox } from './inbox-md.js'
import { buildCard, panelPayload, renderCard } from './card.js'
import { applyUpdate, captureTasks, findTask, missingFields } from './tasks.js'
import { isValidDateKey, todayKey } from './time.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL_PATH = join(HERE, '..', 'skills', 'inbox-brain', 'SKILL.md')
const ROUTE_STATE = '/dsh-inbox-brain/calendar-marks'

/** 把 SKILL.md 拆成 {name, description, whenToUse?, content}；解析失败返回 null。 */
function parseSkillText(text) {
  const normalised = String(text).replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalised)
  if (match === null) return null

  const front = match[1] || ''
  const field = (key) => {
    const value = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(front)?.[1]
    return value === undefined ? undefined : value.trim().replace(/^["']|["']$/g, '')
  }

  const name = field('name')
  const description = field('description')
  if (!name || !description) return null
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return null

  const content = normalised.slice(match[0].length).trim()
  if (!content) return null

  const whenToUse = field('whenToUse')
  return {
    name,
    description,
    ...(whenToUse ? { whenToUse } : {}),
    content,
  }
}

function loadSkill() {
  try {
    return parseSkillText(readFileSync(SKILL_PATH, 'utf8'))
  } catch {
    return null
  }
}

/** 工具调用所在会话的工作目录（用于相对路径的 inbox.md）。 */
function sessionCwd(ctx, exec) {
  try {
    const id = exec && exec.agent && exec.agent.id
    if (typeof id === 'string' && id) {
      const header = ctx.get('sessions')?.get(id)?.header
      if (header && typeof header.cwd === 'string' && header.cwd) return header.cwd
    }
  } catch {
    /* 拿不到就用进程目录 */
  }
  return process.cwd()
}

/** 最近阅读索引：给「文献放太久没动」的风险标记用；拿不到就返回空。 */
async function fetchReadMap() {
  try {
    const res = await fetch('http://127.0.0.1:23119/api/users/0/items?limit=50', {
      signal: AbortSignal.timeout(1500),
    })
    if (!res.ok) return []
    const payload = await res.json()
    const items = Array.isArray(payload) ? payload : payload.items || []
    return items
      .map((item) => {
        const data = (item && item.data) || {}
        return { title: data.title || (item && item.title) || '', lastRead: data.lastRead || (item && item.lastRead) || null }
      })
      .filter((item) => item.title)
  } catch {
    return []
  }
}

function sendJson(res, status, payload) {
  try {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  } catch {
    /* 连接已经断了 */
  }
}

function runInboxAction(action, args, env) {
  const { opts, store, ctx, exec } = env
  // card 允许用 date 参数查看/模拟别的日子；其余动作一律用真实的今天。
  const asked = typeof args.date === 'string' ? args.date : ''
  const today = asked && isValidDateKey(asked) ? asked : todayKey(opts)
  const state = store.get()

  if (action === 'scan') {
    const file = inboxFilePath(opts, sessionCwd(ctx, exec))
    const result = scanInbox(file, state.seenLines, opts.maxScanLines)
    if (!result.ok) {
      return { text: `没读到 ${file}：${result.error}。也可以直接在对话里把事说给我。` }
    }
    if (!result.entries.length) {
      return { text: `inbox.md 没有新碎片（共 ${result.total} 行，已处理 ${result.skipped} 行）。` }
    }
    store.patch({
      pendingScan: {
        file,
        at: Date.now(),
        entries: result.entries.map((entry) => ({ line: entry.line, hash: entry.hash, text: entry.text })),
      },
    })
    const lines = result.entries.map((entry) => `${entry.line}. ${entry.text}`).join('\n')
    const more = result.overflow ? `\n（还有 ${result.overflow} 行这次没列，先处理这些。）` : ''
    return {
      text:
        `inbox.md 有 ${result.entries.length} 条新碎片（${file}）：\n${lines}${more}\n\n` +
        '把它们拆成任务后调用 capture（source="inbox.md"，lines=[处理过的行号]；整份都处理完可省略 lines）。',
    }
  }

  if (action === 'capture') {
    const items = Array.isArray(args.items) ? args.items : []
    if (!items.length) {
      return { text: 'capture 需要 items[]。每条至少给 action；论文任务再给 paper / stage / deadline。' }
    }

    const sourceRaw = String(args.source || 'chat')
    const source = ['chat', 'paste', 'screenshot', 'inbox.md'].includes(sourceRaw) ? sourceRaw : 'chat'
    const result = captureTasks(state.tasks, items, { today, source })
    let st = store.patch({ tasks: result.tasks })

    if (source === 'inbox.md' && st.pendingScan) {
      const entries = st.pendingScan.entries || []
      let hashes
      if (Array.isArray(args.lines) && args.lines.length) {
        const wanted = new Set(args.lines.map(Number))
        hashes = entries.filter((entry) => wanted.has(entry.line)).map((entry) => entry.hash)
      } else {
        hashes = entries.map((entry) => entry.hash)
      }
      st = store.patch({
        seenLines: [...new Set([...st.seenLines, ...hashes])].slice(-5000),
        pendingScan: null,
      })
    }

    const parts = []
    if (result.created.length) {
      parts.push(
        `新建 ${result.created.length} 条：\n` +
          result.created
            .map((task) => `- ${task.id}  ${task.action}${task.when ? `（${task.when}）` : ''}`)
            .join('\n'),
      )
    }
    if (result.merged.length) {
      parts.push(
        `合并进已有 ${result.merged.length} 条：\n` +
          result.merged.map((task) => `- ${task.id}  ${task.action}`).join('\n'),
      )
    }
    if (result.rejected.length) {
      parts.push(`没入库 ${result.rejected.length} 条：\n` + result.rejected.map((reason) => `- ${reason}`).join('\n'))
    }
    if (result.warnings.length) {
      parts.push('注意：\n' + result.warnings.map((warning) => `- ${warning}`).join('\n'))
    }

    const gaps = st.tasks.filter(
      (task) =>
        task &&
        (task.status === 'inbox' || task.status === 'today') &&
        missingFields(task).length > 0,
    ).length
    parts.push(gaps ? `还有 ${gaps} 条缺字段，卡片会放进「待补齐」。` : '字段齐了，用 card 出今日卡。')
    return { text: parts.join('\n\n') }
  }

  if (action === 'card') {
    let st = state
    if (args.clear) {
      const nextTasks = st.tasks.map((task) => {
        if (!task) return task
        if (task.status === 'inbox') return { ...task, status: 'today', updatedAt: Date.now() }
        const day = task.when ? String(task.when).slice(0, 10) : null
        if (task.status === 'today' && day && day < today) {
          return { ...task, deferCount: (task.deferCount || 0) + 1 }
        }
        return task
      })
      st = store.patch({ tasks: nextTasks, lastCardDate: today })
    } else if (st.lastCardDate !== today) {
      st = store.patch({ lastCardDate: today })
    }
    return { text: renderCard(buildCard(st, today)) }
  }

  if (action === 'update') {
    const found = findTask(state.tasks, args.id)
    if (found.error) return { text: found.error }
    const updated = applyUpdate(found.task, args, today, state.tasks)
    if (updated.error) return { text: updated.error }
    store.patch({
      tasks: state.tasks.map((task) => (task.id === found.task.id ? updated.task : task)),
    })
    const when = updated.task.when ? `（${updated.task.when}）` : ''
    return { text: `已更新 ${updated.task.id}：${updated.changes.join('、')}\n- ${updated.task.action}${when}` }
  }

  return { text: `不认识的动作：${action}（可选 scan / capture / card / update）` }
}

function apply(ctx, config) {
  const opts = resolveOptions(config)
  const store = createStore(join(dshHome(), 'inbox-brain', 'state.json'), {
    tasks: [],
    seenLines: [],
    pendingScan: null,
    lastCardDate: null,
  })

  // skill：注册进宿主注册表（内存），插件卸载时自动摘掉
  const skill = loadSkill()
  if (skill) {
    try {
      const skills = ctx.get('skills')
      if (skills) {
        const dispose = skills.register({
          ...skill,
          invocation: { modelInvocable: true, userInvocable: true },
        })
        if (typeof dispose === 'function') ctx.on('dispose', dispose)
      } else {
        console.warn('[dsh-inbox-brain] skills 服务不可用，skill 未注册')
      }
    } catch (err) {
      console.warn('[dsh-inbox-brain] skill 注册失败：', err)
    }
  } else {
    console.warn('[dsh-inbox-brain] 读不到或解析不了 skills/inbox-brain/SKILL.md')
  }

  ctx.inject(['tools'], (toolScoped) => {
    toolScoped.tools.register({
      name: 'inbox',
      description:
        '收件箱「倒一下脑子」：把碎片写成任务，排成一张按天排列的日历（不做评价、不建议删）。' +
        'action=scan 读 inbox.md 里没处理过的行（带行号）；' +
        'action=capture 把 items 记下（source=chat/paste/screenshot/inbox.md；source=inbox.md 时用 lines 标记处理过的行，整份都处理完可省略）；' +
        'action=card 出日历（clear=true 把收件箱里的任务归到今日，只在用户说「今天清空」时用）；' +
        'action=update 改一条（id + status=done/dropped/today/inbox，或 when/deadline/paper/stage/title）。' +
        'items 每条：kind=normal/paper、action（祈使句，必填）、when（YYYY-MM-DD 或 YYYY-MM-DD HH:MM）、paper、stage、deadline、after（前置任务 id）、raw（原话）。' +
        '论文任务尽量带 paper/stage/deadline，缺了也能存，会标出缺哪项。别臆造没说的字段。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['scan', 'capture', 'card', 'update'],
            description: '要做的动作。',
          },
          items: {
            type: 'array',
            description: 'capture：要收进收件箱的任务。',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['normal', 'paper'], description: '普通任务 / 论文任务。' },
                action: { type: 'string', description: '祈使句，动词开头（例：改引言第二段）。' },
                when: { type: 'string', description: 'YYYY-MM-DD 或 YYYY-MM-DD HH:MM；不确定就省略。' },
                paper: { type: 'string', description: '论文任务：文献短名。' },
                stage: { type: 'string', description: '论文任务：读文献/选题/实验/分析/写作/改稿/投稿/返修/组会。' },
                deadline: { type: 'string', description: '论文任务：截稿日 YYYY-MM-DD。' },
                after: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '前置任务 id（如 ["t_1208_1"]），表示「等它做完再做这条」。',
                },
                raw: { type: 'string', description: '用户原话（那一件）。' },
              },
              required: ['action'],
              additionalProperties: false,
            },
          },
          source: {
            type: 'string',
            enum: ['chat', 'paste', 'screenshot', 'inbox.md'],
            description: 'capture：这批碎片从哪来，默认 chat。',
          },
          lines: {
            type: 'array',
            items: { type: 'number' },
            description: 'capture：source=inbox.md 时，这次处理掉的行号。',
          },
          date: { type: 'string', description: 'card：看哪一天，YYYY-MM-DD，默认今天。' },
          clear: { type: 'boolean', description: 'card：true = 把收件箱里的任务归到今日（「今天清空」）。' },
          id: { type: 'string', description: 'update：任务 id。' },
          status: {
            type: 'string',
            enum: ['done', 'dropped', 'today', 'inbox'],
            description: 'update：done 完成 / dropped 不做 / today 进今日 / inbox 回收件箱。',
          },
          when: { type: 'string', description: 'update：新时间。' },
          deadline: { type: 'string', description: 'update：新截稿日。' },
          paper: { type: 'string', description: 'update：补/改文献。' },
          stage: { type: 'string', description: 'update：补/改阶段。' },
          title: { type: 'string', description: 'update：改动作文字。' },
          after: {
            type: 'array',
            items: { type: 'string' },
            description: 'update：前置任务 id 列表；传 [] 清空。',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
          additionalProperties: false,
        },
        render(_args, value) {
          return [{ type: 'text', text: String((value && value.text) || '') }]
        },
      },
      presentCall(args) {
        const action = String((args && args.action) || 'card').toLowerCase()
        return { card: 'terminal', title: action === 'card' ? '🧹 今日清空卡' : `inbox ${action}` }
      },
      async execute(args, exec) {
        const action = String((args && args.action) || 'card').toLowerCase()
        return runInboxAction(action, args || {}, { opts, store, ctx, exec })
      },
    })
  })

  ctx.inject(['webServer'], (scoped) => {
    let off
    try {
      off = scoped.webServer.register({
      kind: 'exact',
      path: ROUTE_STATE,
      handler: async (req, res) => {
        const method = String((req && req.method) || 'GET').toUpperCase()
        const headers = (req && req.headers) || {}
        if (String(headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
          res.statusCode = 403
          res.end()
          return
        }

        if (method === 'GET' || method === 'HEAD') {
          const st = store.get()
          const readMap = await fetchReadMap()
          sendJson(res, 200, {
            ok: true,
            revision: st.revision || 0,
            updatedAt: st.updatedAt || 0,
            ...panelPayload(buildCard(st, todayKey(opts), { readMap })),
          })
          return
        }

        if (method === 'POST') {
          let raw = ''
          req.on('data', (chunk) => {
            raw += chunk
            if (raw.length > 1024 * 1024) req.destroy()
          })
          req.on('end', async () => {
            let body = {}
            try {
              body = raw.trim() ? JSON.parse(raw) : {}
            } catch {
              sendJson(res, 400, { ok: false, error: '请求体不是 JSON' })
              return
            }

            const st = store.get()
            const today = todayKey(opts)
            const found = findTask(st.tasks, body.id)
            if (found.error) {
              sendJson(res, 404, { ok: false, error: found.error })
              return
            }

            let status
            if (body.op === 'toggle') {
              status = body.done
                ? 'done'
                : found.task.when && String(found.task.when).slice(0, 10) <= today
                  ? 'today'
                  : 'inbox'
            } else if (typeof body.status === 'string' && ['done', 'dropped', 'today', 'inbox'].includes(body.status)) {
              status = body.status
            }
            if (!status) {
              sendJson(res, 400, { ok: false, error: '不认识的操作（要 op:"toggle" 或 status）' })
              return
            }

            const nextTasks = st.tasks.map((task) =>
              task.id === found.task.id
                ? {
                    ...task,
                    status,
                    completedAt: status === 'done' ? today : null,
                    updatedAt: Date.now(),
                  }
                : task,
            )
            const next = store.patch({ tasks: nextTasks })
            const readMap = await fetchReadMap()
            sendJson(res, 200, {
              ok: true,
              revision: next.revision || 0,
              updatedAt: next.updatedAt || 0,
              ...panelPayload(buildCard(next, today, { readMap })),
            })
          })
          return
        }

        res.statusCode = 405
        res.end()
      },
      })
    } catch (err) {
      // 热重载时旧实例注册的路由可能尚未摘除，重复 (kind, path) 会抛错；
      // 这里降级为跳过，避免整个插件加载失败（重启后自然恢复）。
      console.warn('[dsh-inbox-brain] webServer 路由注册失败：', (err && err.message) || err)
      return
    }

    ctx.on('dispose', () => {
      try {
        off()
      } catch {
        /* already gone */
      }
    })
  })
}

export { apply, ROUTE_STATE }
