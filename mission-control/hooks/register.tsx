import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Layout, Me, Row } from '../types'
import { COLOR, GLYPH, LABEL, age, buildBoard, cut, fit, needs, parseGroups, parseJson, parseRow, parseRows, patternOf, pr } from './model'

const PANE = 'mission-control'
const SESSIONS = 'ccd_session_mgmt'
const SIDEBAR = 'ccd_sidebar'
const WINDOW = 'ccd_window'
// The engine caps a tool result and saves the whole in a file it names.
const CAPPED = /^Error: result .* exceeds .*?(\/\S+\.txt)/s

// Change the tag when a row's fields change: an older stored board is then declined.
const board = atom({ plugin: 'mission-control', key: 'board' } as const, null as Board | null, { shape: 'board-1' })
const layout = atom({ plugin: 'mission-control', key: 'layout' } as const, null as Layout | null)
const me = atom({ plugin: 'mission-control', key: 'me' } as const, null as Me | null)
const now = atom({ plugin: 'mission-control', key: 'now' } as const, 0)
const fetchedAt = atom({ plugin: 'mission-control', key: 'fetchedAt' } as const, 0)
const note = atom({ plugin: 'mission-control', key: 'note' } as const, '')

type Options = { orchestrator: RegExp; groups: string[]; refreshMs: number }

type Target = 'focus' | 'window'

const TARGET_LABEL: Record<Target, string> = { focus: 'Large', window: 'Pop out' }

function readOptions(options: Record<string, unknown>): Options {
  const title = typeof options.orchestratorTitle === 'string' && options.orchestratorTitle !== '' ? options.orchestratorTitle : 'orchestrator'
  const groups = typeof options.groups === 'string' ? parseGroups(options.groups) : []
  const seconds = typeof options.refreshSeconds === 'number' && options.refreshSeconds >= 3 ? options.refreshSeconds : 15

  return {
    orchestrator: patternOf(title),
    groups: groups.length > 0 ? groups : ['Current Tasks', 'Pending Completion', 'Todo'],
    refreshMs: seconds * 1000,
  }
}

// The pane's open call. The desktop app ignores a `columns` request, so none is sent.
function openPane($: EngineInterface, _opts: Options, focus?: true) {
  return $.ui.open({ id: PANE, title: 'Mission Control', ...(focus ? { focus } : {}) })
}

// One app tool, answered as text; `ok` false when the app refused.
async function call($: EngineInterface, server: string, tool: string, args: Record<string, unknown>) {
  try {
    const r = await $.mcp.call(server, tool, args)
    const text = r.content
      .filter(b => b.type === 'text')
      .map(b => b.text ?? '')
      .join('\n')

    return { ok: !r.isError, text }
  } catch (err) {
    return { ok: false, text: String(err) }
  }
}

const ids = (v: unknown): string[] => {
  if (!Array.isArray(v)) return []

  return v
    .map(x => (typeof x === 'string' ? x : typeof x === 'object' && x !== null ? (x as Record<string, unknown>).session_id ?? (x as Record<string, unknown>).sessionId : null))
    .filter((x): x is string => typeof x === 'string')
}

function parseLayout(text: string): Layout | null {
  const o = parseJson<Record<string, unknown> | null>(text, null)
  if (o === null || typeof o !== 'object') return null
  const win = (o.main_window ?? {}) as Record<string, unknown>
  const panes = Array.isArray(win.panes) ? (win.panes as Record<string, unknown>[]) : []
  const sessions = panes.filter(p => p.kind === 'session' && typeof p.session_id === 'string').map(p => p.session_id as string)
  const pop = (o.popout_windows ?? {}) as Record<string, unknown>
  const self = (o.this_session ?? {}) as Record<string, unknown>

  return { main: sessions[0] ?? null, splits: sessions.slice(1), windows: ids(pop.sessions), onScreen: self.on_screen === true }
}

// One list of sessions; a capped result is read back from the file the engine saved.
async function listSessions($: EngineInterface, args: Record<string, unknown>) {
  const r = await call($, SESSIONS, 'list_sessions', args)
  const capped = r.ok ? CAPPED.exec(r.text) : null
  if (capped === null) return r
  try {
    return { ok: true, text: await $.fs.read(capped[1] as string) }
  } catch (err) {
    return { ok: false, text: `capped list: ${String(err)}` }
  }
}

// The exact section names behind the configured words, so each list stays small.
async function sectionNames($: EngineInterface, words: string[]): Promise<string[]> {
  const r = await call($, SIDEBAR, 'list_groups', {})
  const all = parseJson<unknown>(r.ok ? r.text : undefined, [])
  const names = Array.isArray(all)
    ? all.map(g => (typeof g === 'object' && g !== null ? (g as Record<string, unknown>).name : null)).filter((n): n is string => typeof n === 'string')
    : []

  return names.filter(n => words.some(w => n.toLowerCase().includes(w.toLowerCase())))
}

async function readLayout($: EngineInterface) {
  const r = await call($, WINDOW, 'get_window_layout', {})
  await update($, layout, () => (r.ok ? parseLayout(r.text) : null))
}

// Reads the session list and this session, then files the board.
async function refresh($: EngineInterface, options: Options) {
  // One small list per section, plus the newest sessions for the orchestrator.
  const names = await sectionNames($, options.groups)
  const [self, recent, ...lists] = await Promise.all([
    call($, SESSIONS, 'get_session', { session_id: 'self' }),
    listSessions($, { limit: 25 }),
    ...names.map(group => listSessions($, { group, limit: 100 })),
  ])
  const t = await $.clock.now()
  await update($, now, () => t)
  const failed = [recent, ...lists].find(l => !l.ok)
  if (failed !== undefined) {
    await update($, note, () => `Session list: ${cut(failed.text, 120)}`)

    return
  }
  const selfRow = self.ok ? parseRow(parseJson(self.text, null)) : null
  const rows = [...(selfRow ? [selfRow] : []), ...[recent, ...lists].flatMap(l => parseRows(parseJson(l.text, [])))]
  const next = buildBoard(rows, { orchestrator: options.orchestrator, groups: options.groups })
  await update($, board, () => next)
  await update($, fetchedAt, () => t)
  if (selfRow) {
    await update($, me, () => ({ id: selfRow.id, title: selfRow.title, isOrchestrator: options.orchestrator.test(selfRow.title) }))
  }
  await readLayout($)
}

// Shows a session in the main pane, a split pane or a pop-out window.
async function show($: EngineInterface, row: Row, target: Target) {
  const r = await call($, WINDOW, 'open_session_in', { session_id: row.id, target })
  await update($, note, () => `${TARGET_LABEL[target]} ${cut(row.title, 30)}: ${r.ok ? 'done' : cut(r.text, 160)}`)
  if (!r.ok) $.ui.toast(`Mission Control: ${cut(r.text, 120)}`)
  await readLayout($)
}

// Closes the newest split pane this mod opened.
// From a manager session: opens the orchestrator by its app link.
async function goTo($: EngineInterface, row: Row) {
  if (row.link === null) {
    $.ui.toast('Mission Control: the app gave no link for that session.')

    return
  }
  const info = await $.session.info()
  if (info.platform !== 'macos') {
    $.ui.toast(`Mission Control: open ${row.link} to switch.`)

    return
  }
  try {
    const r = await $.process.run(['open', row.link], { timeoutMs: 10_000 })
    await update($, note, () => `Open ${cut(row.title, 30)}: ${r.exitCode === 0 ? 'done' : cut(r.stderr, 120)}`)
  } catch (err) {
    $.ui.toast(`Mission Control: ${cut(String(err), 120)}`)
  }
}

export const register: Register = (on, options) => {
  const opts = readOptions(options as Record<string, unknown>)
  let timer: { cancel: () => void } | null = null

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // Another copy of the mod may hold the command already; the pane still works without it.
    try {
      await $.command.register({ name: 'mission-control', description: 'Open the Mission Control pane of sessions' })
    } catch (err) {
      $.ui.log(`mission-control: command not registered: ${String(err)}`)
    }
    await refresh($, opts)
    const who = await read($, me)
    // The surface may attach after a reload: the timer tries the open again until it is placed.
    let isOpen = who?.isOrchestrator === true ? (await openPane($, opts)).isPlaced : true
    timer?.cancel()
    timer = $.clock.every(opts.refreshMs, () => {
      void refresh($, opts).then(async () => {
        if (!isOpen && (await $.ui.panes()).length === 0) {
          isOpen = (await openPane($, opts)).isPlaced
        }
      })
    })

    return started
  })

  on('command.run', { command: 'mission-control' }, async $ => {
    await refresh($, opts)
    const opened = await openPane($, opts, true)

    return { text: opened.isPlaced ? 'Mission Control pane opened.' : `Mission Control pane waits: ${opened.reason ?? 'no room'}.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const b = await read($, board)
    const lay = await read($, layout)
    const who = await read($, me)
    const t = (await read($, now)) || Date.now()
    const at = await read($, fetchedAt)
    const n = await read($, note)
    const cols = Math.max(40, e.props.bodyColumns)
    const canMove = who?.isOrchestrator === true
    const hhmm = new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

    if (b === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>Mission Control: reading the session list...</Text>
          {n !== '' && <Text color="warning">{n}</Text>}
        </Box>
      )
    }

    const waiting = needs(b)

    if (e.props.placement === 'widget') {
      return (
        <Text>
          <Text color={waiting > 0 ? 'warning' : 'success'}>{waiting > 0 ? '?' : '*'}</Text> {waiting} need input, {b.rows} sessions
        </Text>
      )
    }

    const where = (row: Row) =>
      lay === null ? '' : lay.main === row.id ? 'main' : lay.splits.includes(row.id) ? 'split' : lay.windows.includes(row.id) ? 'window' : ''

    // One monospace grid: mark, title, state, PR, age, where, then the buttons.
    // Two buttons per row: Large and Pop out.
    const BUTTONS = 18
    const FIXED = 3 + 1 + 11 + 1 + 13 + 1 + 3 + 1 + 5 + 1
    const titleWidth = Math.max(16, cols - FIXED - (canMove ? BUTTONS : 8))

    const line = (row: Row, depth: number, isManager: boolean, isLast = false) => {
      const prefix = depth === 0 ? `${GLYPH[row.state]}  ` : `   ${isLast ? '`' : '|'}- ${GLYPH[row.state]} `
      const title = fit(row.title, titleWidth - (prefix.length - 3))

      return (
        <Box key={`row:${row.id}`} flexDirection="row" gap={1}>
          <Text mono wrap="truncate-end">
            <Text color={COLOR[row.state]}>{prefix}</Text>
            <Text>{title}</Text>
            <Text color={COLOR[row.state]}> {fit(LABEL[row.state], 11)}</Text>
            <Text dimColor> {fit(pr(row), 13)} {fit(age(row.lastActivityAt, t), 3)} {fit(where(row), 5)}</Text>
          </Text>
          {canMove && isManager && (
            <Box flexDirection="row" gap={1}>
              <Button key={`focus:${row.id}`} onPress={() => show($, row, 'focus')}>Large</Button>
              <Button key={`window:${row.id}`} onPress={() => show($, row, 'window')}>Pop out</Button>
            </Box>
          )}
          {!canMove && isManager && depth === 0 && (
            <Button key={`open:${row.id}`} onPress={() => goTo($, row)}>Open</Button>
          )}
        </Box>
      )
    }

    const blank = (key: string) => (
      <Text key={key} mono>
        {' '}
      </Text>
    )

    // 'xs' is the smallest step the surface offers; the mod API has no pixel unit.
    return (
      <Box flexDirection="column" rowGap="xs">
        <Box flexDirection="row" gap={1}>
          <Text mono>MISSION CONTROL</Text>
          <Text mono dimColor>{hhmm}  {waiting} need input  {b.rows} sessions</Text>
          <Button key="refresh" hotkey="r" onPress={() => refresh($, opts)}>Refresh</Button>
          {canMove && b.orchestrator !== null && (
            <Button key="orchestrator-large" hotkey="o" onPress={() => show($, b.orchestrator as Row, 'focus')}>Orchestrator large</Button>
          )}
          {!canMove && b.orchestrator !== null && (
            <Button key="back" hotkey="o" onPress={() => goTo($, b.orchestrator as Row)}>Back to orchestrator</Button>
          )}
        </Box>
        {blank('blank:top')}
        {b.orchestrator !== null ? line(b.orchestrator, 0, false) : <Text mono dimColor>No orchestrator session found. Set its title word in the plugin settings.</Text>}
        {b.sections.map(s => (
          <Box key={`section:${s.name}`} flexDirection="column" rowGap="xs">
            {blank(`blank:${s.name}`)}
            <Text mono dimColor>{s.name.toUpperCase()}</Text>
            {s.managers.length === 0 && <Text mono dimColor>   none</Text>}
            {s.managers.map(m => (
              <Box key={`manager:${m.row.id}`} flexDirection="column" rowGap="xs">
                {line(m.row, 0, true)}
                {m.children.map((c, i) => line(c, 1, false, i === m.children.length - 1))}
              </Box>
            ))}
          </Box>
        ))}
        {n !== '' && blank('blank:note')}
        {n !== '' && <Text mono dimColor wrap="truncate-end">{n}</Text>}
      </Box>
    )
  })

  // In a manager session: one row with the orchestrator's state and a way back.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const base = await next(e)
    if (e.props.hasSurvey) return base
    const b = await read($, board)
    const who = await read($, me)
    if (b === null || b.orchestrator === null || who === null || who.isOrchestrator) return base
    const o = b.orchestrator
    const { Box, Text, Button } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {base}
        <Box flexDirection="row" gap={1}>
          <Text mono dimColor>Mission Control </Text>
          <Text mono>
            <Text color={COLOR[o.state]}>{GLYPH[o.state]}</Text> {cut(o.title, 30)} <Text color={COLOR[o.state]}>{LABEL[o.state]}</Text>
          </Text>
          <Text mono dimColor> {needs(b)} need input</Text>
          <Button key="band-back" onPress={() => goTo($, o)}>Back to orchestrator</Button>
          <Button key="band-board" onPress={() => openPane($, opts, true)}>Board</Button>
        </Box>
      </Box>
    )
  })
}
