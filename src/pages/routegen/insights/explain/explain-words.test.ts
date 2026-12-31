import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Exclusion } from '@/api/genproto/shared/findings/v1/findings_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import { type FindingParts, findingOf, leftOut } from '@/test/findings-rpc'
import { speak } from '@/test/speak'
import {
  columnHeads,
  comparison,
  comparisonLines,
  hasMoved,
  headline,
  spanTitle,
  usualLine,
  weeksLeftOut,
} from './explain-words'

const { MINUTE, HOUR, DAY, MONTH } = Granularity
const { byNote, unusual, noDataYet } = leftOut

// Wednesday, November 18, 2026 and the days around it, in Kolkata, and the day New York's clocks go back.
const ist = (time: string) => new Date(`2026-11-${time}+05:30`)
const four = (n: number) => [n, n, n, n]
type Asked = Pick<FindingParts, 'from' | 'to' | 'granularity' | 'step' | 'gap' | 'timeZone'>
const hour: Asked = { from: ist('18T16:00'), to: ist('18T17:00') }
const openHour: Asked = { from: ist('18T16:00'), to: ist('18T16:25:40.123') }
const minute: Asked = { from: ist('18T16:05'), to: ist('18T16:06'), granularity: MINUTE }
const overnight: Asked = { from: ist('18T22:00'), to: ist('19T02:00') }
const day: Asked = { from: ist('18T00:00'), to: ist('19T00:00'), granularity: DAY }
const today: Asked = { from: ist('18T00:00'), to: ist('18T15:00:12'), granularity: DAY }
const threeDays: Asked = { from: ist('16T00:00'), to: ist('19T00:00'), granularity: DAY }
const threeDaysSoFar: Asked = { from: ist('16T00:00'), to: ist('18T15:00'), granularity: DAY }
const tenDays: Asked = { from: ist('09T00:00'), to: ist('19T00:00'), granularity: DAY, step: 14 }
const tenDaysSoFar: Asked = { ...tenDays, to: ist('18T15:00') }
const week: Asked = { from: ist('10T00:00'), to: ist('17T00:00'), granularity: DAY }
const weekAfterSurge: Asked = { ...week, gap: 1 }
// As after a note at 15:00.
const weekFromThree: Asked = { from: ist('10T15:00'), to: ist('17T15:00'), granularity: DAY }
const weekSoFar: Asked = { ...weekFromThree, to: ist('17T11:00') }
const month: Asked = { from: ist('01T00:00'), to: ist('30T23:59:59.999'), granularity: MONTH, step: 35 }
const newYork = (from: string, to: string): Asked => ({
  from: new Date(from),
  to: new Date(to),
  timeZone: 'America/New_York',
})
const longDay: Asked = { ...newYork('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'), granularity: DAY }
const longWeek: Asked = { ...newYork('2026-10-28T19:00:00Z', '2026-11-04T20:00:00Z'), granularity: DAY }
const repeatedHour = newYork('2026-11-01T05:00:00Z', '2026-11-01T06:00:00Z')
// As after a note about a new version, which has the moment pug saw it, to the millisecond.
const later = (asked: Asked, ms = 7482): Asked => ({
  ...asked,
  from: new Date(asked.from.getTime() + ms),
  to: new Date(asked.to.getTime() + ms),
})

const zoneOf = ({ timeZone = 'Asia/Kolkata' }: Asked) => timeZone
const titleOf = (asked: Asked) => spanTitle(asked, asked.granularity ?? HOUR, zoneOf(asked))
const comparisonOf = (asked: Asked, weeks: FindingParts['weeks']) => {
  const translate = vi.spyOn(i18n, '_')
  const sentence = comparison(findingOf({ ...asked, count: 1, weeks }), zoneOf(asked))
  // A noun's form goes by its number, in Polish 2 tygodnie but 5 tygodni, so each count needs a plural of its own.
  expect(JSON.stringify(translate.mock.calls)).not.toMatch(/\} (days|weeks)/)
  return sentence
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z') })
  return () => vi.useRealTimers()
})

describe('the title', () => {
  it('starts with a capital in a language that writes weekdays without one', () => {
    speak('ru')
    expect(titleOf(day)).toMatch(/^Среда,/)
  })

  it.each([
    ['an hour', hour, 'Wednesday, Nov 18, 16:00 to 17:00'],
    ['the hour still open', openHour, 'Wednesday, Nov 18, 16:00 to 16:25'],
    ["a day's first hour", { from: ist('18T00:00'), to: ist('18T01:00') }, 'Wednesday, Nov 18, 00:00 to 01:00'],
    ["a day's last hour", { from: ist('18T23:00'), to: ist('19T00:00') }, 'Wednesday, Nov 18, 23:00 to 00:00'],
    // As a range that ends with the day has it.
    ['the same to 23:59', { from: ist('18T23:00'), to: ist('18T23:59:59.999') }, 'Wednesday, Nov 18, 23:00 to 00:00'],
    ['hours over midnight', overnight, 'Nov 18, 22:00 to Nov 19, 02:00'],
    ['a minute', minute, 'Wednesday, Nov 18, 16:05'],
    ['minutes', { ...minute, to: ist('18T16:20') }, 'Wednesday, Nov 18, 16:05 to 16:20'],
    ['a day', day, 'Wednesday, Nov 18'],
    ['a day to 23:59', { ...day, to: ist('18T23:59:59.999') }, 'Wednesday, Nov 18'],
    ['a day of hours', { ...day, granularity: HOUR }, 'Wednesday, Nov 18'],
    ['today', today, 'Wednesday, Nov 18, until 15:00'],
    ['three days', threeDays, 'Nov 16 to Nov 18'],
    ['three days so far', threeDaysSoFar, 'Nov 16, 00:00 to Nov 18, 15:00'],
    ['a week from the middle of a day', weekFromThree, 'Nov 10, 15:00 to Nov 17, 15:00'],
    ["a week from a day's first seconds", later(week), 'Nov 10 to Nov 16'],
    ["a week from a day's last millisecond", later(week, -1), 'Nov 9, 23:59 to Nov 16, 23:59'],
    ["a week from a minute's end", later(weekFromThree, 59_999), 'Nov 10, 15:00 to Nov 17, 15:00'],
    ['a month', month, 'Nov 1 to Nov 30'],
    ['the day the clocks go back', longDay, 'Sunday, Nov 1'],
    ['the hour before they do', repeatedHour, 'Sunday, Nov 1, 01:00 to 02:00'],
    [
      'a day last year',
      { from: new Date('2025-11-18T18:30:00Z'), to: new Date('2025-11-19T18:30:00Z'), granularity: DAY },
      'Wednesday, Nov 19, 2025',
    ],
  ] satisfies [string, Asked, string][])('%s', (_name, asked, title) => {
    expect(titleOf(asked)).toBe(title)
  })
})

describe('what it is compared with', () => {
  it.each([
    ['an hour', hour, four(4), 'From 16:00 to 17:00 on the 4 Wednesdays before there were 4 on average.'],
    [
      'the hour still open',
      openHour,
      four(4),
      'From 16:00 to 16:25 on the 4 Wednesdays before there were 4 on average.',
    ],
    ['a minute', minute, [0, 1, 0, 0], 'At 16:05 on the 4 Wednesdays before there were 0.3 on average.'],
    ['hours over midnight', overnight, four(9), 'In the same hours of the 4 weeks before there were 9 on average.'],
    ['a day', day, [86, 94, 88, 93], 'The 4 Wednesdays before had 90 on average.'],
    ['a busy day', day, four(12_340), 'The 4 Wednesdays before had 12,340 on average.'],
    ['today', today, four(30), 'Until 15:00 on the 4 Wednesdays before there were 30 on average.'],
    ['three days', threeDays, four(260), 'The same days of the 4 weeks before had 260 on average.'],
    [
      'three days so far',
      threeDaysSoFar,
      four(150),
      'In the same hours of the 4 weeks before there were 150 on average.',
    ],
    ['a week', week, four(420), 'The 4 weeks before had 420 on average.'],
    ['a week to 23:59', { ...week, to: ist('16T23:59:59.999') }, four(420), 'The 4 weeks before had 420 on average.'],
    ['a week from the middle of a day', weekFromThree, four(420), 'The 4 weeks before had 420 on average.'],
    ['a week as the clocks go back', longWeek, four(420), 'The 4 weeks before had 420 on average.'],
    ['a week with seconds', later(weekFromThree), four(420), 'The 4 weeks before had 420 on average.'],
    ['one as the clocks go back', later(longWeek), four(420), 'The 4 weeks before had 420 on average.'],
    ["one from a minute's end", later(weekFromThree, 59_999), four(420), 'The 4 weeks before had 420 on average.'],
    ['a quiet week', weekFromThree, four(0), 'The 4 weeks before had none.'],
    ['a week so far', weekSoFar, four(250), 'In the same hours of the 4 weeks before there were 250 on average.'],
    // Its weeks end where the surge began, so that none has any of it.
    ['the week after a surge', weekAfterSurge, four(420), 'The 4 weeks before the note had 420 on average.'],
    ['the week after a long one', { ...week, gap: 4 }, four(420), 'The 4 weeks before the note had 420 on average.'],
    ['ten days', tenDays, four(880), 'The same 10 days 2, 4, 6, and 8 weeks earlier had 880 on average.'],
    [
      'ten days so far',
      tenDaysSoFar,
      four(500),
      'In the same hours 2, 4, 6, and 8 weeks earlier there were 500 on average.',
    ],
    ['a month', month, four(900), 'The same 30 days 5, 10, 15, and 20 weeks earlier had 900 on average.'],
    ['the day the clocks go back', longDay, four(90), 'The 4 Sundays before had 90 on average.'],
    [
      'the hour before they do',
      repeatedHour,
      four(4),
      'From 01:00 to 02:00 on the 4 Sundays before there were 4 on average.',
    ],

    ['one on average', hour, four(1), 'From 16:00 to 17:00 on the 4 Wednesdays before there was 1 on average.'],
    [
      'one decimal under ten',
      hour,
      [9, 10, 10, 10],
      'From 16:00 to 17:00 on the 4 Wednesdays before there were 9.8 on average.',
    ],
    ['none in an hour', hour, four(0), 'From 16:00 to 17:00 on the 4 Wednesdays before there were none.'],
    ['none in a day', day, four(0), 'The 4 Wednesdays before had none.'],
  ] satisfies [string, Asked, number[], string][])('%s', (_name, asked, weeks, sentence) => {
    expect(comparisonOf(asked, weeks)).toBe(sentence)
  })

  it.each([
    ['an hour', hour, 'From 16:00 to 17:00 on 3 of the 4 Wednesdays before there were 4 on average.'],
    ['a minute', minute, 'At 16:05 on 3 of the 4 Wednesdays before there were 4 on average.'],
    ['hours over midnight', overnight, 'In the same hours of 3 of the 4 weeks before there were 4 on average.'],
    ['a day', day, '3 of the 4 Wednesdays before had 4 on average.'],
    ['today', today, 'Until 15:00 on 3 of the 4 Wednesdays before there were 4 on average.'],
    ['three days', threeDays, 'The same days of 3 of the 4 weeks before had 4 on average.'],
    ['a week', week, '3 of the 4 weeks before had 4 on average.'],
    ['the week after a surge', weekAfterSurge, '3 of the 4 weeks before the note had 4 on average.'],
    ['ten days', tenDays, 'The same 10 days 2, 6, and 8 weeks earlier had 4 on average.'],
    ['ten days so far', tenDaysSoFar, 'In the same hours 2, 6, and 8 weeks earlier there were 4 on average.'],
  ] satisfies [string, Asked, string][])('without the second week: %s', (_name, asked, sentence) => {
    expect(comparisonOf(asked, [4, byNote(90), 4, 4])).toBe(sentence)
  })

  it('without the last week, says nothing of a note', () => {
    expect(comparisonOf(week, [byNote(90), 4, 4, 4])).toBe('3 of the 4 weeks before had 4 on average.')
  })

  // In Polish 2 i 4 tygodnie, but 2, 4 i 6 tygodni.
  it('counts the weeks of a list by its last number', () => {
    const pickForm = vi.spyOn(Intl.PluralRules.prototype, 'select')
    expect(comparisonOf(tenDays, [9, 9, 9, byNote(90)])).toBe(
      'The same 10 days 2, 4, and 6 weeks earlier had 9 on average.',
    )
    expect(pickForm).toHaveBeenCalledWith(6)
  })

  it.each([
    ['an hour', hour, 4, 'Wednesday, Nov 11, 16:00 to 17:00 had 4.'],
    ['a day', day, 90, 'Wednesday, Nov 11 had 90.'],
    ['three days', threeDays, 260, 'Nov 9 to Nov 11 had 260.'],
    ['ten days', tenDays, 880, 'Oct 26 to Nov 4 had 880.'],
    ['a week from the middle of a day', weekFromThree, 420, 'Nov 3, 15:00 to Nov 10, 15:00 had 420.'],
    ['none', day, 0, 'Wednesday, Nov 11 had none.'],
  ] satisfies [string, Asked, number, string][])('with the last week alone: %s', (_name, asked, count, sentence) => {
    expect(comparisonOf(asked, [count, noDataYet, noDataYet, noDataYet])).toBe(sentence)
  })

  // The panel holds their room while it waits. Nothing here has a layout, so the numbers are from a browser.
  it.each([
    ['a day', day, 1],
    ['three days', threeDays, 1],
    ['an hour', hour, 2],
    ['today', today, 2],
    ['hours over midnight', overnight, 2],
    ['a week from the middle of a day', weekFromThree, 1],
    ['a week with seconds', later(weekFromThree), 1],
    ['a week so far', weekSoFar, 2],
    ['ten days', tenDays, 2],
  ] satisfies [string, Asked, number][])('takes its lines for %s', (_name, asked, lines) => {
    expect(comparisonLines(asked, asked.granularity ?? HOUR, zoneOf(asked))).toBe(lines)
  })

  it('is nothing without an earlier week that counts', () => {
    expect(comparisonOf(day, [byNote(4), noDataYet, noDataYet, noDataYet])).toBeUndefined()
  })
})

describe('whether it moved', () => {
  it.each([
    ['more than usual', { count: 210, weeks: four(90) }, true],
    ['fewer than usual', { count: 2, weeks: four(90) }, true],
    ['as usual', { count: 93, weeks: four(90), usual: true }, false],
    ['nothing to go by', { count: 210, weeks: [noDataYet, noDataYet] }, false],
  ] satisfies [string, Pick<FindingParts, 'count' | 'weeks' | 'usual'>, boolean][])('%s: %s', (_name, parts, moved) => {
    expect(hasMoved(findingOf({ ...day, ...parts }))).toBe(moved)
  })
})

describe('the headline', () => {
  const FEWER = 'Fewer than usual: 62 visitors.'
  const MORE = 'More than usual: 62 visitors.'
  const says = (parts: Partial<FindingParts>) => headline(findingOf({ ...day, count: 25, weeks: four(6), ...parts }))

  it.each([
    ['more', { count: 210, weeks: four(90) }, 'More than usual: 210 visitors.'],
    ['fewer', { count: 2, weeks: four(90) }, 'Fewer than usual: 2 visitors.'],
    ['one', { count: 1, weeks: four(90) }, 'Fewer than usual: 1 visitor.'],
    ['none', { count: 0, weeks: four(90) }, 'Fewer than usual: no visitors.'],
    ['as usual', { count: 93, weeks: four(90), usual: true }, 'Within the usual range: 93 visitors.'],
    // The weeks before can lie on the other side of a count than its usual range does.
    ['under its range, over the weeks before', { count: 62, weeks: four(60), range: [70, 90] }, FEWER],
    ['over its range, under the weeks before', { count: 62, weeks: four(65), range: [30, 60] }, MORE],
    // A note about a fall makes a count unusual that lies in its range.
    ['in its range, and too few by a note', { count: 62, weeks: four(90), range: [59, 83] }, FEWER],
    ['nothing to go by', { count: 1234, weeks: [noDataYet, noDataYet] }, 'Nothing to compare with: 1,234 visitors.'],
  ] satisfies [string, Partial<FindingParts>, string][])('%s', (_name, parts, text) => {
    expect(says(parts)).toBe(text)
  })

  const { TOTAL, UNIQUE_USERS, UNSPECIFIED } = AggregationType
  it.each([
    ['page_view', UNIQUE_USERS, 'visitors'],
    // A project's own spelling of it.
    ['Page Viewed', UNIQUE_USERS, 'visitors'],
    ['page_view', TOTAL, 'pageviews'],
    ['page_view', UNSPECIFIED, 'pageviews'],
    ['screen_view', UNIQUE_USERS, 'users'],
    ['screen_view', TOTAL, 'screen views'],
    ['order_placed', UNIQUE_USERS, 'users'],
    ['order_placed', TOTAL, 'events'],
  ])('counts %s by %s as %s', (kind, aggregation, noun) => {
    expect(says({ kind, aggregation })).toBe(`More than usual: 25 ${noun}.`)
  })

  // A phrase put into another sentence would reach a translator by itself.
  it('is one message', () => {
    const translate = vi.spyOn(i18n, '_')
    onTestFinished(() => translate.mockRestore())
    says({ count: 210 })
    expect(translate).toHaveBeenCalledOnce()
  })
})

describe('what is usual', () => {
  const says = (parts: Partial<FindingParts>) => usualLine(findingOf({ ...day, count: 25, weeks: four(6), ...parts }))

  it.each([
    ['a count in it', { count: 1200, usual: true, range: [1100, 2450] }, 'Usually 1,100 to 2,450.'],
    ['a count over it', { count: 118, range: [59, 83] }, 'Usually 59 to 83.'],
    ['a count under it', { count: 0, range: [1, 4] }, 'Usually 1 to 4.'],
    ['none being usual', { count: 3, range: [0, 2] }, 'Usually 0 to 2.'],
  ] satisfies [string, Partial<FindingParts>, string][])('is said of %s', (_name, parts, text) => {
    expect(says(parts)).toBe(text)
  })

  it.each([
    ['an older server, which sends no range', { usual: true }],
    ['a count that only a note makes too few', { count: 62, weeks: four(90), range: [59, 83] }],
  ] satisfies [string, Partial<FindingParts>][])('is left out for %s', (_name, parts) => {
    expect(says(parts)).toBeUndefined()
  })
})

describe('the two columns', () => {
  it.each([
    ['an hour', hour, four(4), ['16:00 to 17:00', 'Wednesdays before']],
    ['a minute', minute, four(4), ['16:05', 'Wednesdays before']],
    ['a day', day, four(4), ['Nov 18', 'Wednesdays before']],
    ['today', today, four(4), ['Until 15:00', 'Wednesdays before']],
    ['three days', threeDays, four(4), ['Nov 16 to Nov 18', 'Weeks before']],
    ['hours over midnight', overnight, four(4), ['These hours', 'Weeks before']],
    ['a week', week, four(4), ['Nov 10 to Nov 16', 'Weeks before']],
    ['a week from the middle of a day', weekFromThree, four(4), ['These days', 'Weeks before']],
    ['a week with seconds', later(weekFromThree), four(4), ['These days', 'Weeks before']],
    ['a week so far', weekSoFar, four(4), ['These hours', 'Weeks before']],
    ['a day and one week', day, [4, noDataYet], ['Nov 18', 'Nov 11']],
    ['an hour and one week', hour, [4, noDataYet], ['16:00 to 17:00', 'Nov 11']],
    ['three days and one week', threeDays, [4, noDataYet], ['Nov 16 to Nov 18', 'Nov 9 to Nov 11']],
    ['a week from the middle of a day and one week', weekFromThree, [4, noDataYet], ['These days', 'Nov 3 to Nov 10']],
    ['hours over midnight and one week', overnight, [4, noDataYet], ['These hours', 'Nov 11 to Nov 12']],
    ['a day and no week', day, [noDataYet], ['Nov 18']],
  ] satisfies [string, Asked, FindingParts['weeks'], string[]][])('%s', (_name, asked, weeks, heads) => {
    expect(columnHeads(findingOf({ ...asked, count: 1, weeks }), zoneOf(asked))).toEqual(heads)
  })
})

describe('the weeks left out', () => {
  const said = (asked: Asked, weeks: FindingParts['weeks']) =>
    weeksLeftOut(findingOf({ ...asked, count: 1, weeks }), zoneOf(asked))

  it('has each with its day, its count and its note', () => {
    expect(said(day, [4, byNote(90, 'launch'), unusual(12), 4])).toEqual([
      { when: 'Nov 4', why: Exclusion.NOTE, count: 90, annotationId: 'launch' },
      { when: 'Oct 28', why: Exclusion.UNUSUAL, count: 12, annotationId: '' },
    ])
  })

  it.each([
    ['of a longer span', threeDays, 'Nov 9 to Nov 11'],
    ['alone of one with hours', weekFromThree, 'Nov 3 to Nov 10'],
  ] satisfies [string, Asked, string][])('has the days %s', (_name, asked, days) => {
    expect(said(asked, [byNote(9), 4]).map(({ when }) => when)).toEqual([days])
  })

  // The event has a first day, so all before it are left out for the same reason.
  it('has the latest week before the event came at all, for all of them', () => {
    expect(said(day, [4, noDataYet, noDataYet, noDataYet])).toEqual([
      { when: 'Nov 4', why: Exclusion.NO_DATA_YET, count: 0, annotationId: '' },
    ])
  })
})
