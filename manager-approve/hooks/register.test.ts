import { closeText, repostText, waitingCards } from './register'
import { expect, test } from 'claude-code/testing'

const NOW = Date.parse('2026-12-13T06:00:00Z')
const line = (o: object) => JSON.stringify(o)

test('a card waits while its newest line says waiting', () => {
  const text = [
    line({ ts: '2026-12-13T05:00:00Z', task: 'task_1', manager: 'local_a', title: 'Fix one thing', state: 'waiting' }),
    line({ ts: '2026-12-13T05:00:00Z', task: 'task_2', manager: 'local_b', title: 'Plan two', state: 'waiting' }),
    line({ ts: '2026-12-13T05:10:00Z', task: 'task_2', manager: 'local_b', title: 'Plan two', state: 'started' }),
  ].join('\n')
  const got = waitingCards(text, NOW)
  expect([...got.keys()]).toEqual(['local_a'])
  expect(got.get('local_a')).toEqual([{ title: 'Fix one thing', taskId: 'task_1' }])
})

test('a repost withdraws the old task and the new task waits', () => {
  const text = [
    line({ ts: '2026-12-13T05:00:00Z', task: 'task_1', manager: 'local_a', title: 'A', state: 'waiting' }),
    line({ ts: '2026-12-13T05:20:00Z', task: 'task_1', manager: 'local_a', title: 'A', state: 'withdrawn' }),
    line({ ts: '2026-12-13T05:20:00Z', task: 'task_9', manager: 'local_a', title: 'A', state: 'waiting' }),
  ].join('\n')
  expect(waitingCards(text, NOW).get('local_a')).toEqual([{ title: 'A', taskId: 'task_9' }])
})

test('bad lines and cards older than 7 days are skipped', () => {
  const text = [
    'not json',
    line({ ts: '2026-12-01T05:00:00Z', task: 'task_old', manager: 'local_a', title: 'Old', state: 'waiting' }),
  ].join('\n')
  expect(waitingCards(text, NOW).size).toBe(0)
})

test('the repost message names the card and its old task id', () => {
  const t = repostText({ title: 'Fix one thing', taskId: 'task_111' })
  expect(t.startsWith('REPOST CARD: Fix one thing')).toBe(true)
  expect(t.includes('dismiss_task task_111')).toBe(true)
})

test('a waiting card carries its brief', () => {
  const brief = { why: 'Test the card flow', steps: ['Count the docs', 'Send the number'], limits: 'Read only', model: 'haiku' }
  const text = line({ ts: '2026-12-13T05:00:00Z', task: 'task_1', manager: 'local_a', title: 'Count', state: 'waiting', brief })
  expect(waitingCards(text, NOW).get('local_a')).toEqual([{ title: 'Count', taskId: 'task_1', brief }])
})

test('a brief with wrong field types keeps only the text fields', () => {
  const text = line({ ts: '2026-12-13T05:00:00Z', task: 'task_1', manager: 'local_a', title: 'C', state: 'waiting', brief: { why: 5, steps: 'one', limits: 'Read only' } })
  expect(waitingCards(text, NOW).get('local_a')).toEqual([{ title: 'C', taskId: 'task_1', brief: { limits: 'Read only' } }])
})

test('the close message tells the manager to dismiss and withdraw the card', () => {
  const t = closeText({ title: 'Fix one thing', taskId: 'task_111' })
  expect(t.startsWith('CLOSE CARD: Fix one thing')).toBe(true)
  expect(t.includes('dismiss_task task_111')).toBe(true)
  expect(t.includes('"withdrawn" line for task_111')).toBe(true)
})
