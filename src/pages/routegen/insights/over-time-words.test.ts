import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { defaultRange, last3MonthsRange } from '@/lib/date-presets'
import {
  averageText,
  bucketFunnelText,
  eachText,
  finalText,
  firstFinalText,
  giveText,
  noLineText,
  noneFinalText,
  quietText,
  sameTimeText,
  showText,
} from './over-time-words'

const { HOUR, DAY, WEEK, MONTH } = Granularity

describe('a bucket of a funnel over time', () => {
  // A unit without words of its own would read as a day.
  it.each([
    [HOUR, 'in an average hour', 'the hours that are final', 'No hour has had its 1 day yet', 'people an hour'],
    [DAY, 'on an average day', 'the days that are final', 'No day has had its 1 day yet', 'people a day'],
    [WEEK, 'in an average week', 'the weeks that are final', 'No week has had its 1 day yet', 'people a week'],
    [MONTH, 'in an average month', 'the months that are final', 'No month has had its 1 day yet', 'people a month'],
  ])('is called what granularity %s calls it', (granularity, average, final, none, people) => {
    expect(averageText(granularity)).toBe(average)
    expect(finalText('Dec 1 – Dec 24', 2, granularity)).toBe(`Dec 1 – Dec 24, ${final}`)
    expect(noneFinalText('1 day', granularity)).toBe(none)
    expect(quietText(60, granularity, true)).toBe(`about 60 ${people}, so its line jumps`)
    expect(noLineText(10, granularity, true)).toBe(`Too few ${people} for a line: a point needs 10`)
    const tries = people.replace('people ', '')
    expect(quietText(60, granularity, false)).toBe(`about 60 ${tries}, so its line jumps`)
    expect(noLineText(10, granularity, false)).toBe(`Too few ${tries} for a line: a point needs 10`)
  })

  it.each([
    [HOUR, 'hour'],
    [DAY, 'day'],
    [WEEK, 'week'],
    [MONTH, 'month'],
  ])('has the same name in the settings and on a button, by granularity %s', (granularity, unit) => {
    expect(eachText('7 days', granularity)).toBe(`Each ${unit} counts by itself, and everyone gets 7 days to convert.`)
    expect(sameTimeText(granularity)).toBe(`Every ${unit} needs the same time to convert`)
    expect(bucketFunnelText(granularity)).toBe(`This ${unit}'s funnel`)
  })

  it('can be the only one', () => {
    const finals = [HOUR, DAY, WEEK, MONTH].map(granularity => finalText('Dec 24', 1, granularity))
    expect(finals).toEqual(['hour', 'day', 'week', 'month'].map(unit => `Dec 24, the ${unit} that is final`))
  })
})

describe('when the first one is final', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-30T15:20:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    ['2026-12-30T18:00:00Z', 'UTC', 'at 18:00'],
    ['2026-12-31T00:00:00Z', 'UTC', 'on Dec 31'],
    ['2026-12-31T09:30:00Z', 'UTC', 'on Dec 31 at 09:30'],
    // A range from the calendar ends a millisecond before midnight.
    ['2026-12-30T23:59:59.999Z', 'UTC', 'on Dec 31'],
    ['2026-12-30T18:30:00Z', 'Asia/Kolkata', 'on Dec 31'],
  ])('says so for %s in %s', (end, timeZone, when) => {
    const text = `The first one is final ${when}. Until then the whole line can still rise.`
    expect(firstFinalText(new Date(end), timeZone)).toBe(text)
  })
})

describe('what makes one final', () => {
  it('is named by what it does', () => {
    expect(giveText('1 day')).toBe('Give everyone 1 day')
    expect(showText(defaultRange())).toBe('Show the last 30 days')
    expect(showText(last3MonthsRange())).toBe('Show the last 3 months')
  })
})
