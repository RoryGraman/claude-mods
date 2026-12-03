import type { Board, Manager, Row, Section, SessionState } from '../types'

const STATES: readonly SessionState[] = ['working', 'needs_input', 'failed', 'unread', 'idle']

// Rows sort by how much they need a person: a question first, then a failure.
const RANK: Record<SessionState, number> = {
  needs_input: 0,
  failed: 1,
  working: 2,
  unread: 3,
  idle: 4,
  unknown: 5,
}

// Plain ASCII marks, one per state.
export const GLYPH: Record<SessionState, string> = {
  working: '*',
  needs_input: '?',
  failed: '!',
  unread: '+',
  idle: '-',
  unknown: ' ',
}

export const LABEL: Record<SessionState, string> = {
  working: 'working',
  needs_input: 'needs input',
  failed: 'failed',
  unread: 'unread',
  idle: 'idle',
  unknown: 'unknown',
}

// Theme keys, so the colors follow the person's theme.
export const COLOR: Record<SessionState, string> = {
  working: 'success',
  needs_input: 'warning',
  failed: 'error',
  unread: 'suggestion',
  idle: 'inactive',
  unknown: 'inactive',
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

const state = (v: unknown): SessionState => (STATES.includes(v as SessionState) ? (v as SessionState) : 'unknown')

// One row of the app's session list, read as plain data; a row with no id is dropped.
export function parseRow(v: unknown): Row | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const id = str(o.sessionId)
  if (id === null) return null
  const group = typeof o.group === 'object' && o.group !== null ? str((o.group as Record<string, unknown>).name) : null
  const at = Date.parse(str(o.lastActivityAt) ?? '')

  return {
    id,
    title: str(o.title) ?? id,
    state: state(o.state),
    group,
    nestedUnder: str(o.nestedUnder),
    startedBy: str(o.startedBy),
    prNumber: typeof o.prNumber === 'number' ? o.prNumber : null,
    prState: str(o.prState),
    lastActivityAt: Number.isNaN(at) ? 0 : at,
    live: o.live === true,
    link: str(o.link),
  }
}

// The text of an MCP result, parsed as JSON; `fallback` when it is not JSON.
export function parseJson<T>(text: string | undefined, fallback: T): T {
  if (text === undefined) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export function parseRows(v: unknown): Row[] {
  if (!Array.isArray(v)) return []

  return v.map(parseRow).filter((r): r is Row => r !== null)
}

export function parseGroups(text: string): string[] {
  return text
    .split(',')
    .map(s => s.trim())
    .filter(s => s !== '')
}

export function patternOf(text: string): RegExp {
  try {
    return new RegExp(text, 'i')
  } catch {
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  }
}

const byNeed = (a: Row, b: Row) => RANK[a.state] - RANK[b.state] || b.lastActivityAt - a.lastActivityAt

const inGroup = (row: Row, name: string) => (row.group ?? '').toLowerCase().includes(name.toLowerCase())

// Picks the orchestrator, then files each top-level row under its section with its children.
export function buildBoard(rows: Row[], options: { orchestrator: RegExp; groups: string[] }): Board {
  const seen = new Set<string>()
  const unique = rows.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)))
  const orchestrator =
    unique
      .filter(r => options.orchestrator.test(r.title))
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0] ?? null
  const children = new Map<string, Row[]>()
  for (const r of unique) {
    if (r.nestedUnder !== null) {
      children.set(r.nestedUnder, [...(children.get(r.nestedUnder) ?? []), r])
    }
  }
  // A nested row with no section of its own sits in its parent's section.
  const byId = new Map(unique.map(r => [r.id, r]))
  const groupOf = (r: Row, depth = 0): string | null =>
    r.group !== null || r.nestedUnder === null || depth > 3 ? r.group : groupOf(byId.get(r.nestedUnder) ?? r, depth + 1)
  const manager = (row: Row): Manager => ({ row, children: [...(children.get(row.id) ?? [])].sort(byNeed) })
  // A row nested under the orchestrator itself is a manager too.
  const isTop = (r: Row) => r.nestedUnder === null || (orchestrator !== null && r.nestedUnder === orchestrator.id)
  const sections: Section[] = options.groups.map(name => ({
    name,
    managers: unique
      .filter(r => r.id !== orchestrator?.id && isTop(r) && inGroup({ ...r, group: groupOf(r) }, name))
      .sort(byNeed)
      .map(manager),
  }))
  const count = sections.reduce((n, s) => n + s.managers.reduce((m, g) => m + 1 + g.children.length, 0), 0)

  return { orchestrator, sections, rows: count + (orchestrator ? 1 : 0) }
}

// How long ago, in one unit: 45s, 3m, 2h, 5d.
export function age(at: number, now: number): string {
  if (at <= 0) return ''
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h`

  return `${Math.round(h / 24)}d`
}

export function pr(row: Row): string {
  if (row.prNumber === null) return ''

  return `PR ${row.prNumber}${row.prState ? ` ${row.prState.toLowerCase()}` : ''}`
}

// A text padded or cut to one column width.
export function fit(text: string, width: number): string {
  return cut(text, width).padEnd(width)
}

export function cut(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, Math.max(1, max - 2))}..` : flat
}

// The sessions that wait on a person, for the one-line summary.
export function needs(board: Board): number {
  let n = board.orchestrator !== null && (board.orchestrator.state === 'needs_input' || board.orchestrator.state === 'failed') ? 1 : 0
  for (const s of board.sections) {
    for (const m of s.managers) {
      if (m.row.state === 'needs_input' || m.row.state === 'failed') n++
      for (const c of m.children) if (c.state === 'needs_input' || c.state === 'failed') n++
    }
  }

  return n
}
