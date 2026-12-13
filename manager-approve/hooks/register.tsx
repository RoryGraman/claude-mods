import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Card, Manager } from '../types'

const PANE = 'manager-approve'
const TITLE = 'Approve managers'
// The engine caps a long tool result and saves the whole in a file it names.
const CAPPED = /^Error: result .* exceeds .*?(\/\S+\.txt)/s

const managers = atom({ plugin: 'manager-approve', key: 'managers' } as const, [], { shape: 'm-3' })
const error = atom({ plugin: 'manager-approve', key: 'error' } as const, '', { shape: 'e-1' })

type Options = { orchestrator: RegExp; openIn: RegExp | null; group: string; refreshMs: number }

type Row = {
  sessionId: string
  title: string
  state?: string
  link?: string
  isArchived?: boolean
}

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function readOptions(options: Record<string, unknown>): Options {
  const title = typeof options.orchestratorTitle === 'string' && options.orchestratorTitle !== '' ? options.orchestratorTitle : 'orchestrator'
  const group = typeof options.group === 'string' && options.group !== '' ? options.group : 'Current Tasks'
  const seconds = typeof options.refreshSeconds === 'number' && options.refreshSeconds >= 10 ? options.refreshSeconds : 60
  const openIn = typeof options.openIn === 'string' ? options.openIn : 'orchestrator'
  return {
    orchestrator: new RegExp(escape(title), 'i'),
    openIn: openIn === '' ? null : new RegExp(escape(openIn), 'i'),
    group,
    refreshMs: seconds * 1000,
  }
}

const norm = (t: string) => t.trim().replace(/^["'`]|["'`.]$/g, '').toLowerCase()

// Reads the orchestrator transcript in order. A CARD WAITING from a manager opens a card
// (a new task id for the same title replaces it). CARD STARTED, WITHDRAWN, DISMISSED or
// REFUSED from that manager closes it, as does the orchestrator's "No card waits now" or a
// session with the card's title.
export function pendingCards(transcript: string, rows: Row[]): Map<string, Card[]> {
  const open = new Map<string, Card[]>()
  let from = ''
  for (const line of transcript.split('\n')) {
    const start = /<cross-session-message from="(local_[^"]+)"/.exec(line)
    if (start) from = start[1] ?? ''
    if (/No card waits now/i.test(line)) open.clear()
    if (from) {
      const wait = /CARD WAITING:\s*(.+?),\s*(task_[0-9a-z]+)/i.exec(line)
      const done = /CARD (?:STARTED|WITHDRAWN|DISMISSED|REFUSED)\b[^:\n]*:\s*([^,\n]+)/i.exec(line)
      const list = open.get(from) ?? []
      if (wait) {
        const title = (wait[1] ?? '').trim()
        open.set(from, [...list.filter(c => norm(c.title) !== norm(title)), { title, taskId: wait[2] ?? '' }])
      } else if (done) {
        open.set(from, list.filter(c => norm(c.title) !== norm(done[1] ?? '')))
      }
    }
    if (line.includes('</cross-session-message>')) from = ''
  }
  const started = new Set(rows.map(r => norm(r.title)))
  for (const [id, list] of open) open.set(id, list.filter(c => !started.has(norm(c.title))))
  return open
}

export function pickManagers(rows: Row[], cards: Map<string, Card[]>): Manager[] {
  return rows
    .filter(r => !r.isArchived && (cards.get(r.sessionId)?.length ?? 0) > 0)
    .map(r => ({
      id: r.sessionId,
      title: r.title,
      state: r.state ?? '?',
      link: r.link ?? '',
      cards: cards.get(r.sessionId) ?? [],
    }))
}

export function repostText(c: Card): string {
  return (
    `REPOST CARD: ${c.title} (the person pressed Approve in the manager-approve pane). ` +
    `Post the card again at the end of your transcript, then dismiss_task ${c.taskId}. ` +
    `Send the orchestrator CARD WAITING: ${c.title}, <new task_id>. ` +
    `If the dismiss says the old task started, withdraw the new card and send CARD STARTED.`
  )
}

async function callText($: any, input: Record<string, unknown>): Promise<string> {
  const res = await $.tool.call(input)
  if ('deny' in res && res.deny) throw new Error(res.deny)
  const text = typeof res.text === 'string' ? res.text : JSON.stringify(res.result)
  const capped = CAPPED.exec(text)
  return capped ? await $.fs.read(capped[1] as string) : text
}

function jsonArray<T>(text: string): T[] {
  const start = text.indexOf('[')
  return start < 0 ? [] : JSON.parse(text.slice(start, text.lastIndexOf(']') + 1))
}

async function sectionName($: any, word: string): Promise<string | undefined> {
  const groups = jsonArray<{ name?: string }>(await callText($, { tool: 'mcp__ccd_sidebar__list_groups' }))
  return groups.map(g => g.name ?? '').find(n => n.toLowerCase().includes(word.toLowerCase()))
}

async function self($: any): Promise<Row | null> {
  try {
    const text = await callText($, { tool: 'mcp__ccd_session_mgmt__get_session', session_id: 'self' })
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Row
  } catch {
    return null
  }
}

// The orchestrator transcript; list_events cannot read this session, so its own rows come from the engine.
async function orchestratorText($: any, id: string): Promise<string> {
  const me = await self($)
  if (me?.sessionId === id) {
    const rows = await $.session.messages({ last: 400 })
    return Array.isArray(rows) ? rows.map((r: { text?: string }) => r.text ?? '').join('\n') : ''
  }
  return callText($, { tool: 'mcp__ccd_session_mgmt__list_events', session_id: id, limit: 400 })
}

async function refresh($: any, o: Options) {
  try {
    const group = await sectionName($, o.group)
    const rows = jsonArray<Row>(
      await callText($, { tool: 'mcp__ccd_session_mgmt__list_sessions', limit: 100, ...(group ? { group } : {}) }),
    )
    // Recent sessions in every section: a started card's child may be filed elsewhere.
    const recent = jsonArray<Row>(await callText($, { tool: 'mcp__ccd_session_mgmt__list_sessions', limit: 60 }))
    const orchestrator = rows.find(r => o.orchestrator.test(r.title))
    if (!orchestrator) throw new Error(`no session title matches "${o.orchestrator.source}"`)
    const transcript = await orchestratorText($, orchestrator.sessionId)
    const picked = pickManagers(rows, pendingCards(transcript, [...rows, ...recent]))
    await update($, managers, () => picked)
    await update($, error, () => '')
  } catch (err) {
    await update($, error, () => `Cannot read sessions: ${String(err)}`)
  }
}

async function sendRepost($: any, m: Manager, c: Card): Promise<string> {
  const text = repostText(c)
  try {
    const r = await $.session.send({ to: m.id, text })
    if (r.isDelivered) return ''
  } catch {
    // fall through to the app tool
  }
  try {
    await callText($, { tool: 'mcp__ccd_session_mgmt__send_message', session_id: m.id, message: text })
    return ''
  } catch (err) {
    return String(err)
  }
}

// Task ids already reposted: a second press on the same card only opens the manager.
const reposted = new Set<string>()

async function approve($: any, m: Manager) {
  const failed: string[] = []
  for (const c of m.cards) {
    if (reposted.has(c.taskId)) continue
    reposted.add(c.taskId)
    const err = await sendRepost($, m, c)
    if (err) failed.push(`${c.title}: ${err}`)
  }
  try {
    await callText($, { tool: 'mcp__ccd_window__open_session_in', session_id: m.id, target: 'split' })
  } catch (err) {
    failed.push(`open: ${String(err)}`)
  }
  await $.ui.toast(
    failed.length
      ? `Approve problem for ${m.title}: ${failed.join('; ').slice(0, 200)}`
      : `Asked ${m.title} to repost its card at the end. It is open beside this chat.`,
  )
}

let ticking = false

async function openPane($: any, o: Options) {
  await $.ui.open({ id: PANE, title: TITLE })
  await refresh($, o)
  if (!ticking) {
    ticking = true
    $.clock.every(o.refreshMs, () => refresh($, o))
  }
}

export const register: Register = (on, options) => {
  const o = readOptions(options as Record<string, unknown>)

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'approve-managers', description: 'Open the manager Approve pane' })
    const me = await self($)
    if (o.openIn && me && o.openIn.test(me.title)) void openPane($, o)
    return next(e)
  })

  on('command.run', { command: 'approve-managers' }, async $ => {
    await openPane($, o)
    return { text: 'Manager Approve pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = await read($, managers)
    const err = await read($, error)
    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>
          Each row is a manager with a card that waits. Approve asks the manager to repost its card at the end, and
          opens it beside this chat. Click the new card there.
        </Text>
        {err ? <Text color="red">{err}</Text> : null}
        {list.length === 0 && !err ? <Text dimColor>No card waits for you.</Text> : null}
        {list.map(m => (
          <Box flexDirection="column" key={m.id}>
            <Text>
              <Text bold>{m.title}</Text> <Text dimColor>({m.state})</Text>
            </Text>
            <Button key={`approve-${m.id}`} variant="primary" onPress={() => approve($, m)}>
              Approve
            </Button>
            {m.cards.map(c => (
              <Text dimColor key={c.taskId}>  card: {c.title}</Text>
            ))}
          </Box>
        ))}
        <Button key="refresh" dimColor onPress={() => refresh($, o)}>Refresh</Button>
      </Box>
    )
  })
}
