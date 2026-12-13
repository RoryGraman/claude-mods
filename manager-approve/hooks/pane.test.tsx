import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'manager-approve',
  component: 'Pane',
  requestId: 'manager-approve',
  props: { title: 'Approve managers', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const CARDS = JSON.stringify({
  ts: '2026-12-13T05:00:00Z',
  task: 'task_1',
  manager: 'local_a',
  title: 'Fix races',
  state: 'waiting',
  brief: { why: 'Two races', steps: ['Write the grid'], limits: 'Reconnect file only' },
})

test('pressing a request title opens and closes its brief', async ($, on) => {
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false, name: 'repo' } }))
  on('fs.read', () => ({ value: CARDS }))
  on('clock.now', () => ({ value: Date.parse('2026-12-13T06:00:00Z') }))
  on('tool.call', () => ({ result: { sessionId: 'local_a', title: 'Fix the audit', state: 'idle' } }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ type: 'Text', text: /Why: Two races/ }))?.text).toBe('Why: Two races')
  expect(await ui.find({ type: 'Text', text: /Write the grid/ })).toBeUndefined()

  await ui.press({ key: 't-task_1' })
  expect((await ui.find({ type: 'Text', text: /Write the grid/ }))?.text).toBe('1. Write the grid')

  await ui.press({ key: 't-task_1' })
  expect(await ui.find({ type: 'Text', text: /Write the grid/ })).toBeUndefined()
  await ui.unmount()
})
