import assert from 'node:assert/strict'
import test from 'node:test'
import { groupCalendarEvents } from '../planner-multi-public.js'

const first = Object.freeze({
  id: 'ipcvt-1', source: 'google', sourceCalendarId: 'ipcvt', status: 'confirmed',
  title: 'Dia da Bíblia', startDate: '2026-12-13', endDate: '2026-12-13'
})
const second = Object.freeze({ ...first, id: 'ipb-2', sourceCalendarId: 'ipb', title: 'DIA DA BIBLIA!' })

test('agrupa cópias na exibição e mantém os dois vínculos originais', () => {
  const events = Object.freeze([first, second])
  const visible = groupCalendarEvents(events, true)
  assert.equal(visible.length, 1)
  assert.deepEqual(visible[0].groupedEventIds, [first.id, second.id])
  assert.deepEqual(groupCalendarEvents(events, false), [first, second])
  assert.equal(first.groupedEventIds, undefined)
})

test('preserva horários, durações, datas, eventos manuais e cancelamentos distintos', () => {
  const timed = { ...first, startAt: '2026-12-13T12:00:00Z', endAt: '2026-12-13T13:00:00Z' }
  const events = [first, timed, { ...timed, startAt: '2026-12-13T11:00:00Z' },
    { ...timed, endAt: '2026-12-13T14:00:00Z' }, { ...first, endDate: '2026-12-14' },
    { ...first, startDate: '2026-12-12' }, { ...second, source: 'manual' }, { ...second, status: 'cancelled' }]
  assert.deepEqual(groupCalendarEvents(events, true), events)
})
