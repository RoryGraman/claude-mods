import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// Invented sessions. No real session appears here.
const LIST = [
  {
    sessionId: 'local_orch',
    title: 'Demo Orchestrator',
    state: 'working',
    live: true,
    prNumber: 10,
    prState: 'MERGED',
    lastActivityAt: '2026-01-10T11:59:00Z',
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
    link: 'claude://example/local_orch',
  },
  {
    sessionId: 'local_m1',
    title: 'Feature A manager',
    state: 'needs_input',
    live: true,
    prNumber: 11,
    prState: 'OPEN',
    lastActivityAt: '2026-01-10T11:58:00Z',
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
    link: 'claude://example/local_m1',
  },
  {
    sessionId: 'local_c1',
    title: 'Child task 1',
    state: 'unread',
    nestedUnder: 'local_m1',
    startedBy: 'local_m1',
    live: true,
    lastActivityAt: '2026-01-10T11:55:00Z',
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
  },
]

const LAYOUT = {
  main_window: { tab: 'code', sidebar_collapsed: false, panes: [{ index: 0, col: 0, row: 0, kind: 'session', session_id: 'local_orch', focused: true, is_this_session: true }] },
  popout_windows: { sessions: [], other_windows: 0 },
  this_session: { session_id: 'local_orch', on_screen: true, shown_in: 'the main pane' },
}

const text = (v: unknown) => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify(v) }] } })

const PANE = {
  plugin: 'mission-control',
  component: 'Pane',
  requestId: 'mission-control',
  props: { title: 'Mission Control', isFocused: false, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const BAND = {
  plugin: 'mission-control',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 107, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const

type Call = { server: string; tool: string; args: Record<string, unknown> }

// The app's tools, answered from the invented list; `self` is the row the session is.
function app(on: On, self: Record<string, unknown>, calls: Call[]) {
  on('mcp.call', (_, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })
    if (e.tool === 'list_groups') return text([{ id: 'g1', name: '🟩 Current Tasks 🟩', session_count: 3, order: 0 }, { id: 'g2', name: '🟧 Pending Completion 🟧', session_count: 0, order: 1 }])
    if (e.tool === 'list_sessions') {
      const rows = LIST.filter(r => r.sessionId !== self.sessionId)

      return text(typeof e.args.group === 'string' ? rows.filter(r => r.group.name === e.args.group) : rows.slice(0, 1))
    }
    if (e.tool === 'get_session') return text(self)
    if (e.tool === 'get_window_layout') return text(LAYOUT)
    if (e.tool === 'open_session_in') return text({ ok: true })

    return { value: { isError: true, content: [{ type: 'text', text: `no such tool ${e.tool}` }] } }
  })
  on('command.register', () => ({ value: { command: 'mission-control' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

test('in the orchestrator session the pane lists the managers and their children, on every surface', async ($, on) => {
  const calls: Call[] = []
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  app(on, LIST[0]!, calls)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(calls.some(c => c.server === 'ccd_sidebar' && c.tool === 'list_groups')).toBe(true)
  // Each shown section is read by its exact name, so no list grows past the engine's cap.
  expect(calls.filter(c => c.tool === 'list_sessions').map(c => c.args.group)).toEqual([undefined, '🟩 Current Tasks 🟩', '🟧 Pending Completion 🟧'])
  expect(calls.some(c => c.tool === 'get_session' && c.args.session_id === 'self')).toBe(true)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect((await ui.find({ type: 'Text', text: /Demo Orchestrator/ }))?.text).toContain('Demo Orchestrator')
    expect((await ui.find({ type: 'Text', text: /Feature A manager/ }))?.text).toContain('Feature A manager')
    expect((await ui.find({ type: 'Text', text: /Child task 1/ }))?.text).toContain('Child task 1')
    expect((await ui.find({ type: 'Text', text: /PR 11 open/ }))?.text).toContain('PR 11 open')
    expect((await ui.find({ type: 'Text', text: /1 need input/ }))).toBeDefined()
    // The orchestrator moves the managers it started.
    expect(await ui.find({ type: 'Button', key: 'focus:local_m1' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'orchestrator-large' })).toBeDefined()
    // A child is not moved on its own.
    expect(await ui.find({ type: 'Button', key: 'focus:local_c1' })).toBeUndefined()
    await ui.unmount()
  }
})

test('the Large button asks the app to show the manager in the main pane', async ($, on) => {
  const calls: Call[] = []
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  app(on, LIST[0]!, calls)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'focus:local_m1' })
  expect(calls.find(c => c.tool === 'open_session_in')?.args).toEqual({ session_id: 'local_m1', target: 'focus' })

  await ui.press({ key: 'window:local_m1' })
  expect(calls.filter(c => c.tool === 'open_session_in').at(-1)?.args).toEqual({ session_id: 'local_m1', target: 'window' })

  await ui.press({ key: 'orchestrator-large' })
  expect(calls.filter(c => c.tool === 'open_session_in').at(-1)?.args).toEqual({ session_id: 'local_orch', target: 'focus' })
  await ui.unmount()
})

test('in a manager session the band shows the orchestrator and a way back, and the pane offers no move buttons', async ($, on) => {
  const calls: Call[] = []
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  app(on, LIST[1]!, calls)
  // The band draws under what the engine draws.
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
    expect(await band.find({ type: 'Button', key: 'band-back' })).toBeDefined()
    expect((await band.find({ type: 'Text', text: /Demo Orchestrator/ }))).toBeDefined()
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await pane.find({ type: 'Button', key: 'focus:local_m1' })).toBeUndefined()
    expect(await pane.find({ type: 'Button', key: 'back' })).toBeDefined()
    await pane.unmount()
  }
})

test('the orchestrator session draws no band row of its own', async ($, on) => {
  const calls: Call[] = []
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  app(on, LIST[0]!, calls)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await band.find({ type: 'Button', key: 'band-back' })).toBeUndefined()
  expect((await band.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await band.unmount()
})

test('a capped list result is read back from the file the engine saved', async ($, on) => {
  const calls: Call[] = []
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  on('mcp.call', (_, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })
    if (e.tool === 'list_groups') return text([{ id: 'g1', name: '🟩 Current Tasks 🟩' }])
    if (e.tool === 'list_sessions') return { value: { isError: false, content: [{ type: 'text', text: 'Error: result (87,038 characters across 2,576 lines) exceeds maximum allowed tokens. Output has been saved to /tmp/saved-list.txt.\nFormat: Plain text' }] } }
    if (e.tool === 'get_session') return text(LIST[0])
    if (e.tool === 'get_window_layout') return text(LAYOUT)

    return { value: { isError: true, content: [] } }
  })
  on('fs.read', (_, e) => ({ value: e.path === '/tmp/saved-list.txt' ? JSON.stringify(LIST.slice(1)) : '' }))
  on('command.register', () => ({ value: { command: 'mission-control' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /Feature A manager/ }))?.text).toContain('Feature A manager')
  await ui.unmount()
})

test('a refused session list leaves a note and no board', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-01-10T12:00:00Z') })
  on('mcp.call', () => ({ value: { isError: true, content: [{ type: 'text', text: 'the app is away' }] } }))
  on('command.register', () => ({ value: { command: 'mission-control' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /the app is away/ }))).toBeDefined()
  await ui.unmount()
})
