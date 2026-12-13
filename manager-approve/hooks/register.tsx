import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Brief, Card, Manager } from '../types'

const PANE = 'manager-approve'
const TITLE = 'Approve managers'
// A card that waits longer than this has expired in the app.
const CARD_MAX_AGE_MS = 7 * 24 * 3600 * 1000

const managers = atom({ plugin: 'manager-approve', key: 'managers' } as const, [], { shape: 'm-3' })
const error = atom({ plugin: 'manager-approve', key: 'error' } as const, '', { shape: 'e-1' })
// Task ids whose brief is open in the pane.
const open = atom({ plugin: 'manager-approve', key: 'open' } as const, [], { shape: 'o-1' })

type Options = { openIn: RegExp | null; cardsFile: string; refreshMs: number }

// One line of the cards file.
export type CardLine = { ts?: string; task?: string; manager?: string; title?: string; state?: string; brief?: unknown }

const BRIEF_TEXT = ['why', 'limits', 'kind', 'folder', 'base', 'model', 'startOk', 'doneWhen'] as const

// Keeps only the brief fields with the right type: the file is written by other sessions.
function readBrief(raw: unknown): Brief | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const b: Brief = {}
  for (const k of BRIEF_TEXT) if (typeof r[k] === 'string' && r[k] !== '') b[k] = r[k] as string
  if (Array.isArray(r.steps) && r.steps.every(x => typeof x === 'string')) b.steps = r.steps as string[]
  return Object.keys(b).length ? b : undefined
}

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
    const brief = readBrief(line.brief)
    const card: Card = brief ? { title: line.title ?? task, taskId: task, brief } : { title: line.title ?? task, taskId: task }
    byManager.set(line.manager, [...(byManager.get(line.manager) ?? []), card])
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

export function closeText(c: Card): string {
  return (
    `CLOSE CARD: ${c.title} (the person pressed Close in the manager-approve pane). Do not start this task. ` +
    `Call dismiss_task ${c.taskId}, then add a "withdrawn" line for ${c.taskId} to the cards file. ` +
    `If the dismiss says the task started, add a "started" line for ${c.taskId} and tell the orchestrator.`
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
    for (const [id, all] of cards) {
      const waiting = all.filter(c => !closed.has(c.taskId))
      if (!waiting.length) continue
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

async function send($: any, m: Manager, text: string): Promise<string> {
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

// Task ids already reposted or closed: a second press does not send again.
const reposted = new Set<string>()
const closed = new Set<string>()

async function goTo($: any, m: Manager): Promise<string> {
  try {
    await callText($, { tool: 'mcp__ccd_window__open_session_in', session_id: m.id, target: 'split' })
    return ''
  } catch (err) {
    return `open: ${String(err)}`
  }
}

async function approve($: any, m: Manager, cards: Card[]) {
  const failed: string[] = []
  for (const c of cards) {
    if (reposted.has(c.taskId)) continue
    reposted.add(c.taskId)
    const err = await send($, m, repostText(c))
    if (err) failed.push(`${c.title}: ${err}`)
  }
  const err = await goTo($, m)
  if (err) failed.push(err)
  await $.ui.toast(
    failed.length
      ? `Approve problem for ${m.title}: ${failed.join('; ').slice(0, 200)}`
      : `Asked ${m.title} to repost ${cards.length === 1 ? 'the card' : `${cards.length} cards`} at the end. Click ${cards.length === 1 ? 'it' : 'each one'} there.`,
  )
}

async function close($: any, m: Manager, c: Card) {
  if (!closed.has(c.taskId)) {
    closed.add(c.taskId)
    const err = await send($, m, closeText(c))
    if (err) {
      closed.delete(c.taskId)
      await $.ui.toast(`Close problem for ${c.title}: ${err.slice(0, 200)}`)
      return
    }
  }
  await update($, managers, list =>
    list.map(x => (x.id === m.id ? { ...x, cards: x.cards.filter(y => y.taskId !== c.taskId) } : x)).filter(x => x.cards.length),
  )
  await $.ui.toast(`Asked ${m.title} to close ${c.title}.`)
}

async function toggle($: any, taskId: string) {
  await update($, open, ids => (ids.includes(taskId) ? ids.filter(i => i !== taskId) : [...ids, taskId]))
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
    const openIds = await read($, open)
    const total = list.reduce((n, m) => n + m.cards.length, 0)
    const fact = (label: string, value: string | undefined, key: string) =>
      value ? (
        <Text key={key}>
          <Text dimColor>{label}: </Text>
          {value}
        </Text>
      ) : null
    const section = (label: string, body: string | undefined, key: string) =>
      body ? (
        <Box flexDirection="column" key={key}>
          <Text dimColor bold>{label}</Text>
          <Text>{body}</Text>
        </Box>
      ) : null
    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>
          {total === 0 ? 'No request waits for you.' : `${total} ${total === 1 ? 'request waits' : 'requests wait'}. Open one to read why the manager wants it.`}
        </Text>
        {err ? <Text color="red">{err}</Text> : null}
        {list.map(m => (
          <Box flexDirection="column" gap={1} key={m.id}>
            <Text>
              <Text bold>{m.title}</Text>{' '}
              <Text dimColor>
                ({m.state} · {m.cards.length} {m.cards.length === 1 ? 'request' : 'requests'})
              </Text>
            </Text>
            <Box flexDirection="row" gap={1} key={`act-${m.id}`}>
              <Button key={`all-${m.id}`} variant="primary" onPress={() => approve($, m, m.cards)}>
                Approve all
              </Button>
              <Button key={`go-${m.id}`} onPress={async () => { const x = await goTo($, m); if (x) await $.ui.toast(x) }}>
                Go to manager
              </Button>
            </Box>
            {m.cards.map(c => {
              const isOpen = openIds.includes(c.taskId)
              const b = c.brief
              return (
                <Box flexDirection="column" gap={1} key={c.taskId} borderStyle="round" paddingX={1}>
                  <Text bold>{c.title}</Text>
                  {b?.why ? <Text dimColor>Why: {b.why}</Text> : null}
                  <Button key={`t-${c.taskId}`} onPress={() => toggle($, c.taskId)}>
                    {isOpen ? '▴ Hide the full brief' : '▾ Show the full brief'}
                  </Button>
                  {isOpen ? (
                    <Box flexDirection="column" gap={1} key={`b-${c.taskId}`}>
                      {b ? null : <Text dimColor>The manager sent no brief for this card. Go to manager to read it.</Text>}
                      {b?.steps?.length ? (
                        <Box flexDirection="column" key="steps">
                          <Text dimColor bold>What it will do</Text>
                          {b.steps.map((s, i) => (
                            <Text key={`s${i}`}>{`${i + 1}. ${s}`}</Text>
                          ))}
                        </Box>
                      ) : null}
                      {section('Limits', b?.limits, 'limits')}
                      <Box flexDirection="column" key="facts">
                        {fact('Kind', b?.kind, 'kind')}
                        {fact('Folder', b?.folder, 'folder')}
                        {fact('Base branch', b?.base, 'base')}
                        {fact('Model', b?.model, 'model')}
                        {fact('START OK', b?.startOk, 'start')}
                        {fact('Done when', b?.doneWhen, 'done')}
                        <Text dimColor key="task">{c.taskId}</Text>
                      </Box>
                    </Box>
                  ) : null}
                  <Box flexDirection="row" gap={1} key={`a-${c.taskId}`}>
                    <Button key={`ok-${c.taskId}`} variant="primary" onPress={() => approve($, m, [c])}>
                      Approve
                    </Button>
                    <Button key={`no-${c.taskId}`} onPress={() => close($, m, c)}>
                      Close
                    </Button>
                  </Box>
                </Box>
              )
            })}
          </Box>
        ))}
        <Button key="refresh" dimColor onPress={() => refresh($, o)}>Refresh</Button>
      </Box>
    )
  })
}
