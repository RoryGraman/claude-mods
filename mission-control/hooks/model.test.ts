import { expect, test } from 'claude-code/testing'

import { age, buildBoard, needs, parseGroups, parseJson, parseRows, patternOf, pr } from './model'

const T0 = Date.parse('2026-01-10T12:00:00Z')
const at = (minutesAgo: number) => new Date(T0 - minutesAgo * 60_000).toISOString()

// Invented sessions: an orchestrator, two managers, two children and a finished one.
const LIST = [
  {
    sessionId: 'local_orch',
    title: 'Demo Orchestrator',
    state: 'working',
    live: true,
    prNumber: 10,
    prState: 'MERGED',
    lastActivityAt: at(1),
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
    link: 'claude://example/local_orch',
  },
  {
    sessionId: 'local_m1',
    title: 'Feature A manager',
    state: 'working',
    live: true,
    prNumber: 11,
    prState: 'OPEN',
    lastActivityAt: at(2),
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
  },
  {
    sessionId: 'local_m2',
    title: 'Feature B manager',
    state: 'needs_input',
    live: true,
    lastActivityAt: at(30),
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
  },
  {
    sessionId: 'local_c1',
    title: 'Child task 1',
    state: 'unread',
    nestedUnder: 'local_m1',
    startedBy: 'local_m1',
    live: true,
    prNumber: 12,
    prState: 'OPEN',
    lastActivityAt: at(5),
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
  },
  {
    sessionId: 'local_c2',
    title: 'Child task 2',
    state: 'failed',
    nestedUnder: 'local_m1',
    startedBy: 'local_m1',
    live: false,
    lastActivityAt: at(50),
    group: { id: 'g1', name: '🟩 Current Tasks 🟩' },
  },
  {
    sessionId: 'local_done',
    title: 'Old work',
    state: 'idle',
    live: false,
    lastActivityAt: at(3000),
    group: { id: 'g3', name: '🟩 Finished Projects 🟩' },
  },
  {
    sessionId: 'local_idea',
    title: 'An idea',
    state: 'idle',
    live: false,
    lastActivityAt: at(600),
    group: { id: 'g4', name: '🟩 Todo 🟩' },
  },
  { title: 'no id, dropped' },
]

const OPTIONS = { orchestrator: patternOf('orchestrator'), groups: parseGroups('Current Tasks, Pending Completion, Todo') }

test('rows parse from the list, and a row with no id is dropped', () => {
  const rows = parseRows(LIST)

  expect(rows.length).toBe(7)
  expect(rows[0]!.title).toBe('Demo Orchestrator')
  expect(rows[0]!.group).toBe('🟩 Current Tasks 🟩')
  expect(rows[3]!.nestedUnder).toBe('local_m1')
  expect(rows[1]!.prNumber).toBe(11)
  expect(rows[2]!.prNumber).toBe(null)
  expect(rows[0]!.lastActivityAt).toBe(T0 - 60_000)
})

test('the board finds the orchestrator by title and files managers under their sections', () => {
  const board = buildBoard(parseRows(LIST), OPTIONS)

  expect(board.orchestrator?.id).toBe('local_orch')
  expect(board.sections.map(s => s.name)).toEqual(['Current Tasks', 'Pending Completion', 'Todo'])
  // Needs-input first, then working.
  expect(board.sections[0]!.managers.map(m => m.row.id)).toEqual(['local_m2', 'local_m1'])
  // Children sort the same way: failed before unread.
  expect(board.sections[0]!.managers[1]!.children.map(c => c.id)).toEqual(['local_c2', 'local_c1'])
  expect(board.sections[1]!.managers.length).toBe(0)
  expect(board.sections[2]!.managers.map(m => m.row.id)).toEqual(['local_idea'])
  // Finished Projects is not a shown section.
  expect(board.rows).toBe(6)
  expect(needs(board)).toBe(2)
})

test('a row nested under the orchestrator is a manager of its own', () => {
  const rows = parseRows([...LIST, { sessionId: 'local_m3', title: 'Nested manager', state: 'idle', nestedUnder: 'local_orch', lastActivityAt: at(4), group: { id: 'g1', name: '🟩 Current Tasks 🟩' } }])
  const board = buildBoard(rows, OPTIONS)

  expect(board.sections[0]!.managers.map(m => m.row.id)).toEqual(['local_m2', 'local_m1', 'local_m3'])
})

test('a nested row with no section sits in its parent section', () => {
  const rows = parseRows([...LIST, { sessionId: 'local_c3', title: 'New child', state: 'working', nestedUnder: 'local_m2', lastActivityAt: at(1) }])
  const board = buildBoard(rows, OPTIONS)

  expect(board.sections[0]!.managers[0]!.children.map(c => c.id)).toEqual(['local_c3'])
  // A child of the orchestrator with no section shows in the orchestrator's section.
  const more = parseRows([...LIST, { sessionId: 'local_m4', title: 'Fresh manager', state: 'working', nestedUnder: 'local_orch', lastActivityAt: at(1) }])
  expect(buildBoard(more, OPTIONS).sections[0]!.managers.map(m => m.row.id)).toContain('local_m4')
})

test('the count of sessions that wait includes the orchestrator', () => {
  const rows = parseRows(LIST.map(r => (r.sessionId === 'local_orch' ? { ...r, state: 'needs_input' } : r)))

  expect(needs(buildBoard(rows, OPTIONS))).toBe(3)
})

test('a duplicate row counts once, and a self row joins the list', () => {
  const rows = parseRows([...LIST, LIST[1]])
  const board = buildBoard(rows, OPTIONS)

  expect(board.sections[0]!.managers.length).toBe(2)
})

test('with no orchestrator the board still lists the managers', () => {
  const board = buildBoard(parseRows(LIST), { ...OPTIONS, orchestrator: patternOf('nothing matches') })

  expect(board.orchestrator).toBe(null)
  // The old orchestrator row is then one more top-level row.
  expect(board.sections[0]!.managers.length).toBe(3)
})

test('ages read in one unit', () => {
  expect(age(T0 - 45_000, T0)).toBe('45s')
  expect(age(T0 - 3 * 60_000, T0)).toBe('3m')
  expect(age(T0 - 2 * 3600_000, T0)).toBe('2h')
  expect(age(T0 - 5 * 86400_000, T0)).toBe('5d')
  expect(age(0, T0)).toBe('')
})

test('the PR label and the JSON reader', () => {
  const rows = parseRows(LIST)

  expect(pr(rows[1]!)).toBe('PR 11 open')
  expect(pr(rows[2]!)).toBe('')
  expect(parseJson('[1]', [])).toEqual([1])
  expect(parseJson('not json', [])).toEqual([])
  expect(parseJson(undefined, 'x')).toBe('x')
})

test('a bad pattern falls back to a plain match', () => {
  expect(patternOf('[').test('a [ b')).toBe(true)
  expect(patternOf('ORCH').test('my orchestrator')).toBe(true)
})
