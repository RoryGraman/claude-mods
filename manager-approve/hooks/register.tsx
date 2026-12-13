import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Card, Manager } from '../types'

const PANE = 'manager-approve'
const TITLE = 'Approve managers'
// A card that waits longer than this has expired in the app.
const CARD_MAX_AGE_MS = 7 * 24 * 3600 * 1000

const managers = atom({ plugin: 'manager-approve', key: 'managers' } as const, [], { shape: 'm-3' })
const error = atom({ plugin: 'manager-approve', key: 'error' } as const, '', { shape: 'e-1' })

type Options = { openIn: RegExp | null; cardsFile: string; refreshMs: number }

// One line of the cards file.
export type CardLine = { ts?: string; task?: string; manager?: string; title?: string; state?: string }

type Session = { sessionId: string; title: string; state?: string; isArchived?: boolean }

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function readOptions(options: Record<string, unknown>): Options {
  const openIn = typeof options.openIn === 'string' ? options.openIn : 'orchestrator'
  const file = typeof options.cardsFile === 'string' && options.cardsFile !== '' ? options.cardsFile : 'orchestrator/cards.jsonl'
  const seconds = typeof options.refreshSeconds === 'number' && options.refreshSeconds >= 5 ? options.refreshSeconds : 20
  return { openIn: openIn === '' ? null : new RegExp(escape(openIn), 'i'), cardsFile: file, refreshMs: seconds * 1000 }
}

// The newest line for each task wins; a card waits while that line says "waiting".
export function waitingCards(text: string, nowMs: number): Map<string, Card[]> {
  const latest = new Map<string, CardLine>()
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue
    let line: CardLine
    try {
      line = JSON.parse(raw) as CardLine
    } catch {
      continue
    }
    if (typeof line.task === 'string' && line.task !== '') latest.set(line.task, line)
  }
  const byManager = new Map<string, Card[]>()
  for (const [task, line] of latest) {
    if (line.state !== 'waiting' || typeof line.manager !== 'string') continue
    const at = Date.parse(line.ts ?? '')
    if (Number.isFinite(at) && nowMs - at > CARD_MAX_AGE_MS) continue
    byManager.set(line.manager, [...(byManager.get(line.manager) ?? []), { title: line.title ?? task, taskId: task }])
  }
  return byManager
}

export function repostText(c: Card): string {
  return (
    `REPOST CARD: ${c.title} (the person pressed Approve in the manager-approve pane). ` +
    `Post the card again at the end of your transcript, then dismiss_task ${c.taskId}. ` +
    `In the cards file, add a "withdrawn" line for ${c.taskId} and a "waiting" line for the new task_id. ` +
    `If the dismiss says the old task started, withdraw the new card and add a "started" line for ${c.taskId}.`
  )
}

async function callText($: any, input: Record<string, unknown>): Promise<string> {
  const res = await $.tool.call(input)
  if ('deny' in res && res.deny) throw new Error(res.deny)
  return typeof res.text === 'string' ? res.text : JSON.stringify(res.result)
}

async function session($: any, id: string): Promise<Session | null> {
  try {
    const text = await callText($, { tool: 'mcp__ccd_session_mgmt__get_session', session_id: id })
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Session
  } catch {
    return null
  }
}

async function cardsPath($: any, o: Options): Promise<string> {
  if (o.cardsFile.startsWith('/')) return o.cardsFile
  const repo = await $.session.repo()
  if (!repo) throw new Error('this session is not in a git repository')
  return `${repo.root}/${o.cardsFile}`
}

async function refresh($: any, o: Options) {
  try {
    const path = await cardsPath($, o)
    let text = ''
    try {
      text = await $.fs.read(path)
    } catch {
      text = '' // no file yet: no card waits
    }
    const cards = waitingCards(text, await $.clock.now())
    const list: Manager[] = []
    for (const [id, waiting] of cards) {
      const s = await session($, id)
      if (s?.isArchived) continue
      list.push({ id, title: s?.title ?? id, state: s?.state ?? '?', link: '', cards: waiting })
    }
    await update($, managers, () => list)
    await update($, error, () => '')
  } catch (err) {
    await update($, error, () => `Cannot read cards: ${String(err)}`)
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
    const me = await session($, 'self')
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
