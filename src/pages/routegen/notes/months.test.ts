import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { expect, it } from 'vitest'
import { AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { speak } from '@/test/speak'
import { byMonth, inListOrder } from './months'

const NOW = new Date('2026-12-24T12:00:00Z')
const on = (start: string) =>
  create(AnnotationSchema, { id: start, text: start, startTime: timestampFromDate(new Date(start)) })
const under = (starts: string[], timeZone: string) =>
  byMonth(inListOrder(starts.map(on), NOW), timeZone, NOW).map(({ label, notes }) => [label, ...notes.map(n => n.id)])

it('lists what is planned first, the nearest on top, and then the newest first', () => {
  const starts = [
    '2026-10-02T09:00:00Z',
    '2026-12-03T09:00:00Z',
    '2026-12-20T09:00:00Z',
    '2026-12-28T09:00:00Z',
    '2027-02-01T09:00:00Z',
  ]
  expect(under(starts, 'UTC')).toEqual([
    ['Coming up', '2026-12-28T09:00:00Z', '2027-02-01T09:00:00Z'],
    ['December 2026', '2026-12-20T09:00:00Z', '2026-12-03T09:00:00Z'],
    ['October 2026', '2026-10-02T09:00:00Z'],
  ])
})

it('puts a note in the month it is in where the project is', () => {
  const lateNovember = '2026-11-30T20:00:00Z'
  expect(under([lateNovember], 'UTC')).toEqual([['November 2026', lateNovember]])
  expect(under([lateNovember], 'Asia/Kolkata')).toEqual([['December 2026', lateNovember]])
})

it('starts a heading with a capital in a language that writes months without one', () => {
  speak('ru')
  const note = '2026-12-20T09:00:00Z'
  expect(under([note], 'UTC')).toEqual([['Декабрь 2026 г.', note]])
})
