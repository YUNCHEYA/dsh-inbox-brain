/**
 * Client half of dsh-inbox-brain —— 右侧栏的「日历」tab。
 *
 * 纯 DOM。任务的真相在宿主（lib/store.js），这里 2 秒轮询：Agent 用 inbox
 * 工具收了东西，面板自己就出来了。
 *
 * 两条视觉线：每天分「论文 / 生活」两条泳道；顶部把依赖链用箭头串起来。
 *
 * ⚠️ 整个模块包在 IIFE 里：DSH 把所有客户端插件拼成一个脚本加载，顶层 const 会撞名。
 */

;(() => {
  const TAB_KIND = 'inbox-brain'
  const TAB_ID = 'dsh-inbox-brain:today'
  const ROUTE = '/dsh-inbox-brain/calendar-marks'

  window.__ModuleLoader__.load({
    id: 'dsh-inbox-brain',
    factory: (require) => {
      const React = require('react')
      const h = React.createElement
      const module = { exports: {} }
      const exports = module.exports
      Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

      const C = {
        bg: 'var(--dsw-alias-bg-base)',
        border: 'var(--dsw-alias-border-l1)',
        text: 'var(--dsw-alias-label-primary)',
        dim: 'var(--dsw-alias-label-secondary)',
        accent: 'var(--dsw-alias-brand-primary, #5a7cff)',
        mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      }

      const emptyText = {
        padding: '6px 10px',
        fontSize: 11.5,
        color: C.dim,
      }

      function InboxPanel() {
        const [card, setCard] = React.useState(null)
        const [error, setError] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        const lastKey = React.useRef('')

        const pull = React.useCallback(() => {
          return fetch(ROUTE)
            .then((response) => response.json())
            .then((payload) => {
              if (!payload || !payload.ok) {
                setError((payload && payload.error) || '读取失败')
                return
              }
              setError('')
              const key = `${payload.revision || 0}:${payload.dateLabel || ''}`
              if (key === lastKey.current) return
              lastKey.current = key
              setCard(payload)
            })
            .catch(() => {
              setError('宿主没响应（插件可能刚重载）')
            })
        }, [])

        React.useEffect(() => {
          pull()
          const timer = setInterval(pull, 2000)
          return () => clearInterval(timer)
        }, [pull])

        const toggle = React.useCallback((id, done) => {
          setBusy(true)
          fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ op: 'toggle', id, done }),
          })
            .then((response) => response.json())
            .then((payload) => {
              if (!payload || !payload.ok) {
                setError((payload && payload.error) || '更新失败')
                return
              }
              setError('')
              lastKey.current = `${payload.revision || 0}:${payload.dateLabel || ''}`
              setCard(payload)
            })
            .catch(() => setError('更新没发出去'))
            .finally(() => setBusy(false))
        }, [])

        const itemRow = (task) =>
          h(
            'li',
            {
              key: task.id,
              style: {
                display: 'flex',
                alignItems: 'flex-start',
                gap: 7,
                padding: '3px 0 3px 6px',
                borderLeft: `2px solid ${task.risk ? '#d64545' : 'transparent'}`,
                marginLeft: 4,
              },
            },
            h('input', {
              type: 'checkbox',
              checked: false,
              onChange: () => toggle(task.id, true),
              style: { marginTop: 3, flex: 'none', cursor: 'pointer' },
            }),
            h(
              'div',
              { style: { flex: '1 1 auto', minWidth: 0 } },
              h(
                'div',
                { style: { fontSize: 12, color: C.text, lineHeight: 1.45, wordBreak: 'break-word' } },
                task.risk ? h('span', { style: { color: '#d64545', marginRight: 4 } }, '●') : null,
                task.whenLabel
                  ? h('span', { style: { color: C.accent, fontFamily: C.mono, fontSize: 11 } }, `${task.whenLabel} `)
                  : null,
                task.action,
              ),
              task.meta
                ? h('div', { style: { fontSize: 10.5, color: C.dim, marginTop: 1, wordBreak: 'break-word' } }, task.meta)
                : null,
              task.missing && task.missing.length
                ? h('div', { style: { fontSize: 10.5, color: C.dim, marginTop: 1 } }, `缺：${task.missing.join('、')}`)
                : null,
              task.dependsOn && task.dependsOn.length
                ? h('div', { style: { fontSize: 10.5, color: C.dim, marginTop: 1 } }, `依赖：${task.dependsOn.join('、')}`)
                : null,
              task.impact && task.impact.length
                ? h(
                    'div',
                    { style: { fontSize: 10.5, color: C.accent, marginTop: 1, wordBreak: 'break-word' } },
                    `改动会带动：${task.impact.join('、')}`,
                  )
                : null,
            ),
          )

        const list = (items) =>
          h(
            'ul',
            { style: { listStyle: 'none', margin: 0, padding: '0 10px 4px' } },
            items.map(itemRow),
          )

        const section = (title, items, empty) =>
          h(
            'div',
            { style: { flex: 'none', borderTop: `1px solid ${C.border}` } },
            h('div', { style: { padding: '6px 10px 2px', fontSize: 11, color: C.dim, letterSpacing: 0.3 } }, title),
            items && items.length ? list(items) : h('div', { style: emptyText }, empty),
          )

        const laneLabel = (lane) =>
          h(
            'div',
            {
              style: {
                padding: '2px 10px 0',
                fontSize: 10.5,
                fontWeight: 600,
                letterSpacing: 0.3,
                color: lane === 'paper' ? C.accent : C.dim,
              },
            },
            lane === 'paper' ? '🧪 论文' : '🏠 生活',
          )

        const railNode = (day) => {
          const startAll = 8 * 60
          const span = 16 * 60
          const toMin = (hhmm) => {
            const parts = String(hhmm || '').split(':')
            return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0)
          }
          const segs = (day.gray || []).map((seg, index) => {
            const a = Math.max(startAll, toMin(seg.start))
            const b = Math.min(startAll + span, seg.end === '24:00' ? 1440 : toMin(seg.end))
            if (b <= a) return null
            return h('span', {
              key: `g${index}`,
              style: {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${(((a - startAll) / span) * 100).toFixed(2)}%`,
                width: `${(((b - a) / span) * 100).toFixed(2)}%`,
                background: seg.kind === 'meeting' ? C.border : C.dim,
                opacity: seg.kind === 'meeting' ? 0.55 : 0.22,
              },
            })
          })
          const ticks = (day.items || [])
            .filter((item) => item.time)
            .map((item, index) => {
              const t = toMin(item.time)
              if (t < startAll || t > startAll + span) return null
              return h('span', {
                key: `t${index}`,
                style: {
                  position: 'absolute',
                  top: -1,
                  width: 2,
                  height: 6,
                  left: `${(((t - startAll) / span) * 100).toFixed(2)}%`,
                  background: C.accent,
                },
              })
            })
          return h(
            'div',
            {
              style: {
                position: 'relative',
                height: 4,
                margin: '3px 10px 4px',
                borderRadius: 2,
                background: C.border,
                overflow: 'hidden',
              },
            },
            segs,
            ticks,
          )
        }

        const dayNode = (day) => {
          const paper = (day.items || []).filter((task) => task.lane === 'paper')
          const life = (day.items || []).filter((task) => task.lane !== 'paper')
          return h(
            'div',
            { key: day.date, style: { flex: 'none', borderTop: `1px solid ${C.border}` } },
            h(
              'div',
              { style: { padding: '6px 10px 2px', fontSize: 11, color: C.dim } },
              `${String(day.date).slice(5)} ${day.weekday}`,
            ),
            railNode(day),
            paper.length ? h('div', null, laneLabel('paper'), list(paper)) : null,
            life.length ? h('div', null, laneLabel('life'), list(life)) : null,
          )
        }

        const chainNode = (chain, index) =>
          h(
            'div',
            {
              key: index,
              style: {
                padding: '2px 10px',
                fontSize: 11,
                lineHeight: 1.6,
                wordBreak: 'break-word',
                color: C.text,
              },
            },
            chain.map((node, i) => {
              const label = `${node.action}${node.date ? `（${String(node.date).slice(5)}）` : '（待定）'}`
              if (!i) {
                return h('span', { key: node.id, style: { color: node.lane === 'paper' ? C.accent : C.text } }, label)
              }
              return h(
                'span',
                { key: node.id },
                h('span', { style: { color: C.dim } }, ' → '),
                h('span', { style: { color: node.lane === 'paper' ? C.accent : C.text } }, label),
              )
            }),
          )

        const header = h(
          'div',
          {
            style: {
              flex: 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderBottom: `1px solid ${C.border}`,
            },
          },
          h('span', { style: { fontSize: 14 } }, '🗓'),
          h(
            'div',
            { style: { flex: '1 1 auto', minWidth: 0 } },
            h('div', { style: { fontSize: 12.5, fontWeight: 600, color: C.text } }, '日历'),
            h('div', { style: { fontSize: 11, color: C.dim, marginTop: 1 } }, card ? card.dateLabel : '读取中…'),
          ),
          h(
            'button',
            {
              type: 'button',
              onClick: () => pull(),
              title: '刷新',
              disabled: busy,
              style: {
                border: `1px solid ${C.border}`,
                background: 'transparent',
                color: C.text,
                borderRadius: 6,
                fontSize: 12,
                padding: '1px 6px',
                cursor: 'pointer',
                opacity: busy ? 0.5 : 1,
              },
            },
            '⟳',
          ),
        )

        const counts = card
          ? h(
              'div',
              { style: { flex: 'none', padding: '6px 10px', fontSize: 11, color: C.dim } },
              `共 ${(card.counts && card.counts.total) || 0} 件` +
                ` · 论文 ${(card.counts && card.counts.paper) || 0}` +
                ` · 生活 ${(card.counts && card.counts.life) || 0}` +
                ((card.counts && card.counts.doneToday) ? ` · 已完成 ${card.counts.doneToday}` : '') +
                ((card.counts && card.counts.beyond) ? ` · 更远 ${card.counts.beyond}` : ''),
            )
          : null

        let body = null
        if (card) {
          const days = (card.days || []).map(dayNode)
          const chains = (card.chains || []).length
            ? h(
                'div',
                { style: { flex: 'none', borderTop: `1px solid ${C.border}`, paddingBottom: 4 } },
                h('div', { style: { padding: '6px 10px 2px', fontSize: 11, color: C.dim, letterSpacing: 0.3 } }, '依赖链'),
                card.chains.map(chainNode),
              )
            : null
          body = h(
            'div',
            { style: { flex: '1 1 auto', overflowY: 'auto' } },
            chains,
            days.length ? days : h('div', { style: emptyText }, '日历上还没有排期。'),
            section('待定时间', card.undated, '没有待定时间的任务。'),
            (card.conflicts || []).length
              ? h(
                  'div',
                  { style: { flex: 'none', borderTop: `1px solid ${C.border}`, paddingBottom: 6 } },
                  h('div', { style: { padding: '6px 10px 2px', fontSize: 11, color: C.dim, letterSpacing: 0.3 } }, '冲突'),
                  h(
                    'ul',
                    { style: { listStyle: 'none', margin: 0, padding: '0 10px' } },
                    card.conflicts.map((line, index) =>
                      h(
                        'li',
                        { key: index, style: { fontSize: 11, color: C.text, lineHeight: 1.5, padding: '2px 0' } },
                        line,
                      ),
                    ),
                  ),
                )
              : null,
            card.beyondCount
              ? h(
                  'div',
                  { style: { padding: '6px 10px 10px', fontSize: 11, color: C.dim } },
                  `另有 ${card.beyondCount} 条在 ${card.rangeDays || 30} 天以外。`,
                )
              : null,
          )
        } else {
          body = h(
            'div',
            { style: { flex: '1 1 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
            h(
              'div',
              { style: { fontSize: 12, color: C.dim, textAlign: 'center', lineHeight: 1.6 } },
              busy ? '读取中…' : '还没有日历。\n把要办的事说给我，或点右上角刷新。',
            ),
          )
        }

        return h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: C.bg, color: C.text } },
          header,
          counts,
          error ? h('div', { style: { padding: '4px 10px', fontSize: 11, color: '#d9534f' } }, error) : null,
          body,
        )
      }

      function InboxBody() {
        return h(InboxPanel)
      }

      function InboxTitle() {
        return h(
          'span',
          { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
          h('span', { 'aria-hidden': 'true' }, '🗓'),
          h('span', null, '日历'),
        )
      }

      const inject = ['slots', 'sidebarRightTabs']

      function apply(ctx) {
        ctx.inject(['sidebarRightTabs'], (scoped) => {
          scoped.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            priority: 'extension',
            title: () => '日历',
            guide: [
              {
                id: TAB_KIND,
                kind: TAB_KIND,
                order: 81,
                title: () => '日历',
                description: () => '论文/生活双泳道 · 依赖链',
                icon: () => h('span', { style: { fontSize: 16 } }, '🗓'),
              },
            ],
          })
        })
        ctx.inject(['slots'], (scoped) => {
          scoped.slots.inject('sidebar.right.pane.tab', () =>
            scoped.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, InboxBody),
          )
          scoped.slots.inject('sidebar.right.pane.tab.title', () =>
            scoped.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID }, InboxTitle),
          )
        })
      }

      exports.inject = inject
      exports.apply = apply
      return module.exports
    },
  })
})()
