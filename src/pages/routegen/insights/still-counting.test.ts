import { describe, expect, it } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { nextZoneBucket } from '@/lib/timezone'
import { openEnd } from './still-counting'

const at = (time: string) => new Date(`2026-12-${time}Z`)
const hoursOf = (day: string, count: number) =>
  Array.from({ length: count }, (_, hour) => at(`${day}T${String(hour).padStart(2, '0')}:00:00`))
const endOfHour = (start: Date) => nextZoneBucket(start, Granularity.HOUR, 'UTC')
const endOfDay = (start: Date) => nextZoneBucket(start, Granularity.DAY, 'UTC')

describe('which buckets are open', () => {
  // Hours from midnight to 15:00, with 15:20 as the time of asking.
  const hours = hoursOf('31', 16)
  const TWENTY_PAST = at('31T15:20:00')

  it.each<[string, string | undefined, string, string, number | undefined]>([
    ['the running hour of a period that goes on', 'Last 24 hours', '31T15:20:00', '31T15:20:05', 15],
    // Asked again with the end it was picked with: what came after that is missing, though the hour is over by now.
    ['the same after the hour', 'Last 24 hours', '31T15:20:00', '31T16:40:00', 15],
    ['none of a day that is over', 'Yesterday', '31T15:59:59.999', '31T17:00:00', undefined],
    ['none of dates that end inside an hour, once it is over', undefined, '31T15:20:00', '31T16:40:00', undefined],
    ['the running hour of dates that end inside it', undefined, '31T15:20:00', '31T15:40:00', 15],
    ['the running hour of today, picked in the calendar', undefined, '31T23:59:59.999', '31T15:20:00', 15],
    // A range ends a millisecond short of its last bucket.
    ['none at the last moment of the hour', 'Last 24 hours', '31T15:59:59.999', '31T15:59:59.999', undefined],
  ])('finds %s', (_, label, to, asked, from) => {
    const range = { from: hours[0], to: at(to), label }
    expect(openEnd(hours, { range, at: at(asked) }, endOfHour)?.from).toBe(from)
  })

  it('is none without the dates it was asked for, or without buckets', () => {
    expect(openEnd(hours, undefined, endOfHour)).toBeUndefined()
    const range = { from: hours[0], to: TWENTY_PAST, label: 'Last 24 hours' }
    expect(openEnd([], { range, at: TWENTY_PAST }, endOfHour)).toBeUndefined()
  })

  it('is every bucket past the time of a stored answer', () => {
    // A board opened on an answer from the evening before.
    const range = { from: hours[0], to: at('31T15:20:00'), label: 'Today' }
    expect(openEnd(hours, { range, at: at('31T13:10:00') }, endOfHour)?.from).toBe(13)
  })
})

describe('when the last bucket is final', () => {
  const days = [at('29T00:00:00'), at('30T00:00:00'), at('31T00:00:00')]

  it.each<[string, string | undefined, string, string]>([
    ['at its end, for a period that goes on', 'Last 7 days', '31T15:20:00', '32T00:00:00'],
    ['at its end, for days picked in the calendar', undefined, '31T23:59:59.999', '31T23:59:59.999'],
    ['at the end of dates that stop inside it', undefined, '31T18:00:00', '31T18:00:00'],
  ])('is %s', (_, label, to, final) => {
    const open = openEnd(days, { range: { from: days[0], to: at(to), label }, at: at('31T15:20:00') }, endOfDay)
    const expected = final === '32T00:00:00' ? new Date('2027-01-01T00:00:00Z') : at(final)
    expect(open?.endOf(2)).toEqual(expected)
  })

  it('counts up to when it was asked, or to the end of its dates', () => {
    const upTo = (to: string, label?: string) =>
      openEnd(days, { range: { from: days[0], to: at(to), label }, at: at('31T15:20:00') }, endOfDay)?.to
    expect(upTo('31T15:19:00', 'Last 7 days')).toEqual(at('31T15:19:00'))
    expect(upTo('31T23:59:59.999')).toEqual(at('31T15:20:00'))
  })
})
