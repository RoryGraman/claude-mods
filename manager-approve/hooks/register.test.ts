import { pendingCards, pickManagers, repostText } from './register'
import { expect, test } from 'claude-code/testing'

const T = `
<cross-session-message from="local_a" from-name="A">
CARD WAITING: Fix one thing, task_111
</cross-session-message>
<cross-session-message from="local_b" from-name="B">
CARD WAITING: Plan two, task_222
</cross-session-message>
<cross-session-message from="local_b" from-name="B">
CARD STARTED: Plan two, local_x
</cross-session-message>
<cross-session-message from="local_c" from-name="C">
CARD WAITING: Already running, task_333
</cross-session-message>`

test('only managers with a card that waits are shown', () => {
  const rows = [
    { sessionId: 'local_a', title: 'A' },
    { sessionId: 'local_b', title: 'B' },
    { sessionId: 'local_c', title: 'C' },
    { sessionId: 'local_x', title: 'Already running' },
  ]
  const got = pickManagers(rows, pendingCards(T, rows))
  expect(got.map(m => m.id)).toEqual(['local_a'])
  expect(got[0]?.cards).toEqual([{ title: 'Fix one thing', taskId: 'task_111' }])
})

test('the repost message names the card and its old task id', () => {
  const t = repostText({ title: 'Fix one thing', taskId: 'task_111' })
  expect(t.startsWith('REPOST CARD: Fix one thing')).toBe(true)
  expect(t.includes('dismiss_task task_111')).toBe(true)
})

test('a card closes on "CARD STARTED and DONE:" with words before the colon', () => {
  const t = `<cross-session-message from="local_m" from-name="M">
CARD WAITING: Test: count Earn docs pages, task_05e2bbea
</cross-session-message>
<cross-session-message from="local_m" from-name="M">
CARD STARTED and DONE: Test: count Earn docs pages, local_f8e4
</cross-session-message>`
  const rows = [{ sessionId: 'local_m', title: 'M' }]
  expect(pickManagers(rows, pendingCards(t, rows))).toEqual([])
})

test('the orchestrator line "No card waits now" closes every card', () => {
  const t = `<cross-session-message from="local_m" from-name="M">
CARD WAITING: A, task_1
</cross-session-message>
[assistant] No card waits now.`
  const rows = [{ sessionId: 'local_m', title: 'M' }]
  expect(pickManagers(rows, pendingCards(t, rows))).toEqual([])
})

test('a new CARD WAITING for the same title replaces the old task id', () => {
  const t = `<cross-session-message from="local_m" from-name="M">
CARD WAITING: A, task_1
</cross-session-message>
<cross-session-message from="local_m" from-name="M">
CARD WAITING: A, task_2
</cross-session-message>`
  const rows = [{ sessionId: 'local_m', title: 'M' }]
  expect(pickManagers(rows, pendingCards(t, rows))[0]?.cards).toEqual([{ title: 'A', taskId: 'task_2' }])
})
