import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it, vi } from 'vitest'
import {
  type Annotation,
  AnnotationSchema,
  type ComparedWindowSchema,
  CompareRequestSchema,
  ComparisonSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Exclusion } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import { validator } from '@/network/validator'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { speakTestLanguage } from '@/test/test-language'
import { comparisonWords, hasOneFigure, isCount, isOneBucket, mayCompare } from './note-comparison'
import { DAY_MS, HOUR_MS, MINUTE_MS } from './note-ranges'

const { PERSON, TRAFFIC_SOURCE, BURST, TRAFFIC_GAP, MILESTONE, PAGE_LAUNCH, COOKIELESS_SHIFT, RELEASE } = Origin
const { NO_DATA_YET, NOTE, UNUSUAL } = Exclusion

const noted = (origin: Origin, start: Date, end?: Date, ongoing = false) =>
  create(AnnotationSchema, {
    origin,
    startTime: timestampFromDate(start),
    endTime: end && timestampFromDate(end),
    ongoing,
  })

describe('mayCompare', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms)

  it.each<[string, Annotation, boolean]>([
    ['a moment a minute short of a day ago', noted(PERSON, ago(DAY_MS - MINUTE_MS)), false],
    ['a moment a day ago', noted(PERSON, ago(DAY_MS)), true],
    ['a moment tomorrow', noted(PERSON, ago(-DAY_MS)), false],
    ['one that is ongoing', noted(PERSON, ago(9 * DAY_MS), undefined, true), false],
    ['a range with an hour to go', noted(PERSON, ago(2 * DAY_MS), ago(-HOUR_MS)), false],
    ['a range that is just over', noted(PERSON, ago(HOUR_MS), now), true],
    ['a range of 35 days', noted(PERSON, ago(36 * DAY_MS), ago(DAY_MS)), true],
    [
      'a range of 35 days and an hour, as over a clock change',
      noted(PERSON, ago(36 * DAY_MS + HOUR_MS), ago(DAY_MS)),
      true,
    ],
    ['a range of 36 days', noted(PERSON, ago(37 * DAY_MS), ago(DAY_MS)), false],
    ['a surge that ended a day ago', noted(TRAFFIC_SOURCE, ago(3 * DAY_MS), ago(DAY_MS)), true],
    ['a surge that ended 23 hours ago', noted(TRAFFIC_SOURCE, ago(3 * DAY_MS), ago(23 * HOUR_MS)), false],
    ['a new version seen a day ago', noted(RELEASE, ago(DAY_MS + HOUR_MS), ago(DAY_MS)), true],
    ['a new version seen 23 hours ago', noted(RELEASE, ago(DAY_MS), ago(23 * HOUR_MS)), false],
    ...[BURST, TRAFFIC_GAP, MILESTONE, PAGE_LAUNCH, COOKIELESS_SHIFT].map((origin): [string, Annotation, boolean] => [
      `pug's own, of kind ${Origin[origin]}`,
      noted(origin, ago(90 * DAY_MS), ago(89 * DAY_MS)),
      false,
    ]),
  ])('%s', (_name, note, may) => {
    expect(mayCompare(note, now)).toBe(may)
  })
})

describe('hasOneFigure', () => {
  const { TRENDS, SEGMENTATION, FUNNEL } = InsightType
  const kinds = (...names: string[]) => names.map(kind => ({ event: { kind } }))
  const path = [{ property: '$pathname' }]

  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, boolean]>([
    ['one event', { insightType: TRENDS, events: kinds('sign_up') }, true],
    ['its segmentation', { insightType: SEGMENTATION, events: kinds('sign_up') }, true],
    [
      'a sum',
      {
        insightType: TRENDS,
        events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
      },
      true,
    ],
    ['one event by path', { insightType: TRENDS, events: kinds('sign_up'), breakdowns: path }, true],
    ['sessions', { insightType: TRENDS, session: { metric: SessionMetric.SESSIONS } }, true],
    ['a bounce rate', { insightType: SEGMENTATION, session: { metric: SessionMetric.BOUNCE_RATE } }, true],
    ['two events', { insightType: TRENDS, events: kinds('sign_up', 'purchase') }, false],
    ['a saved event', { insightType: TRENDS, events: kinds(SIGNED_UP_KIND) }, false],
    ['a formula', { insightType: TRENDS, events: kinds('purchase'), formulas: [{ expression: 'A * 2' }] }, false],
    ['a funnel of one step', { insightType: FUNNEL, events: kinds('sign_up') }, false],
    ['entry pages', { insightType: TRENDS, session: { metric: SessionMetric.ENTRY }, breakdowns: path }, false],
    ['exit pages', { insightType: TRENDS, session: { metric: SessionMetric.EXIT }, breakdowns: path }, false],
  ])('%s, as the request itself is checked', (_name, spec, one) => {
    const chartQuery = create(InsightQuerySpecSchema, spec)
    const request = create(CompareRequestSchema, { id: '0123456789abcdefghij', chartQuery })
    expect(validator.validate(CompareRequestSchema, request).kind).toBe(one ? 'valid' : 'invalid')
    expect(hasOneFigure(chartQuery)).toBe(one)
  })
})

describe('isCount', () => {
  const { UNSPECIFIED, TOTAL, UNIQUE_USERS, SUM, AVG, PER_USER_AVG } = AggregationType
  const purchases = (aggregation: AggregationType) => ({ events: [{ event: { kind: 'purchase' }, aggregation }] })

  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, boolean]>([
    ['events', purchases(UNSPECIFIED), true],
    ['events, asked for by name', purchases(TOTAL), true],
    ['people', purchases(UNIQUE_USERS), true],
    ['sessions', { session: { metric: SessionMetric.SESSIONS } }, true],
    ['a sum', purchases(SUM), false],
    ['an average', purchases(AVG), false],
    ['times a person', purchases(PER_USER_AVG), false],
    ['a bounce rate', { session: { metric: SessionMetric.BOUNCE_RATE } }, false],
  ])('%s', (_name, spec, counted) => {
    expect(isCount(create(InsightQuerySpecSchema, spec))).toBe(counted)
  })
})

describe('isOneBucket', () => {
  const now = new Date('2026-12-26T12:00Z')

  // December 6 is a Sunday, and a chart's weeks start on one.
  it.each<[string, string, Origin, string, string | undefined, boolean]>([
    ['a day', 'UTC', PERSON, '2026-12-04T00:00Z', '2026-12-05T00:00Z', true],
    ['a day of 23 hours', 'Europe/London', PERSON, '2027-03-28T00:00Z', '2027-03-28T23:00Z', true],
    ['a day of 25 hours', 'America/New_York', PERSON, '2026-11-01T04:00Z', '2026-11-02T05:00Z', true],
    ['24 hours of two days', 'UTC', PERSON, '2026-12-04T15:00Z', '2026-12-05T15:00Z', false],
    ['two days', 'UTC', PERSON, '2026-12-04T00:00Z', '2026-12-06T00:00Z', false],
    ['an hour', 'Asia/Kolkata', PERSON, '2026-12-04T15:30Z', '2026-12-04T16:30Z', true],
    ['an hour of two', 'Asia/Kolkata', PERSON, '2026-12-04T15:00Z', '2026-12-04T16:00Z', false],
    ['a week', 'UTC', PERSON, '2026-12-06T00:00Z', '2026-12-13T00:00Z', true],
    ['a week from Monday', 'UTC', PERSON, '2026-12-07T00:00Z', '2026-12-14T00:00Z', false],
    ['the days after a Sunday', 'UTC', PERSON, '2026-12-06T00:00Z', undefined, true],
    ['the days after a Monday', 'UTC', PERSON, '2026-12-07T00:00Z', undefined, false],
    ['the days after a Sunday, not over yet', 'UTC', PERSON, '2026-12-20T00:00Z', undefined, false],
    ['the days after a surge of one day', 'UTC', TRAFFIC_SOURCE, '2026-12-06T00:00Z', '2026-12-07T00:00Z', false],
    ['the days after a surge on a Saturday', 'UTC', TRAFFIC_SOURCE, '2026-12-05T00:00Z', '2026-12-06T00:00Z', true],
  ])('%s', (_name, timeZone, origin, start, end, is) => {
    const note = noted(origin, new Date(start), end ? new Date(end) : undefined)
    expect(isOneBucket(note, timeZone, now)).toBe(is)
  })

  it.each([
    ['back', '2026-11-01T04:00Z', '2026-11-08T05:00Z'],
    ['forward', '2027-03-14T05:00Z', '2027-03-21T04:00Z'],
  ])('ends the days after a Sunday with the week when the clocks go %s', (_, sunday, next) => {
    const note = noted(PERSON, new Date(sunday))
    const end = new Date(next)
    const asked = [new Date(end.getTime() - MINUTE_MS), end]
    expect(asked.map(at => isOneBucket(note, 'America/New_York', at))).toEqual([false, true])
  })
})

type Window = MessageInitShape<typeof ComparedWindowSchema>

const START = new Date('2026-12-04T15:00:00Z')
const later = (from: Date, ms: number) => new Date(from.getTime() + ms)
const windowOf = (from: Date, to: Date, value?: number, exclusion?: Exclusion): Window => ({
  timeRange: { from: timestampFromDate(from), to: timestampFromDate(to) },
  value,
  exclusion,
})

interface Case {
  note?: ReturnType<typeof noted>
  // Where the days after the note start and end, and how many days back each earlier window is.
  from?: Date
  to?: Date
  back?: number[]
  after: number | undefined
  // Each week's figure, nearest first, with why where it doesn't count.
  weeks: (number | [figure: number, why: Exclusion])[]
  usual?: boolean
  // Where the range that the chart draws over the same time starts and ends.
  range?: [low: number, high: number]
}

const compared = ({ from = START, to = later(from, 7 * DAY_MS), back = [7, 14, 21, 28], ...rest }: Case) =>
  create(ComparisonSchema, {
    after: windowOf(from, to, rest.after),
    earlier: rest.weeks.map((week, i) => {
      const [figure, why] = Array.isArray(week) ? week : [week, undefined]
      return windowOf(later(from, -back[i] * DAY_MS), later(to, -back[i] * DAY_MS), figure, why)
    }),
    usual: rest.usual,
    usualLow: rest.range?.[0],
    usualHigh: rest.range?.[1],
  })

const said = (given: Case, timeZone = 'UTC', format?: Parameters<typeof comparisonWords>[3]) => {
  const translate = vi.spyOn(i18n, '_')
  const { soFar, rows, closing } = comparisonWords(
    compared(given),
    given.note ?? noted(PERSON, START),
    timeZone,
    format,
  )
  // A noun's form goes by its number, in Polish 2 tygodnie but 5 tygodni, so each count needs a plural of its own.
  expect(JSON.stringify(translate.mock.calls)).not.toMatch(/\} (days|weeks)/)
  return { soFar, says: [...rows.map(({ label, value }) => `${label}: ${value}`), ...closing] }
}

const QUIET = [38, 47, 33, 40]

describe('comparisonWords', () => {
  it.each<[string, Case, string[]]>([
    [
      'an ordinary week',
      { after: 51, weeks: QUIET, usual: true },
      ['7 days after: 51', '7 days before: 38', 'Nothing unusual: the 4 weeks before had 33 to 47.'],
    ],
    [
      'a better one',
      { after: 1290, weeks: QUIET, usual: false },
      ['7 days after: 1,290', '7 days before: 38', 'More than usual: the 4 weeks before had 33 to 47.'],
    ],
    [
      'one with nothing',
      { after: 0, weeks: QUIET, usual: false },
      ['7 days after: 0', '7 days before: 38', 'Fewer than usual: the 4 weeks before had 33 to 47.'],
    ],
    // Beside its weeks before, it would read as an ordinary one.
    [
      'one in which Pug noted a fall',
      { after: 36, weeks: QUIET, usual: false },
      ['7 days after: 36', '7 days before: 38', 'Fewer than usual.'],
    ],
    [
      'weeks all alike',
      { after: 40, weeks: [38, 38, 38, 38], usual: true },
      ['7 days after: 40', '7 days before: 38', 'Nothing unusual: the 4 weeks before had 38 each.'],
    ],
    [
      'a week further back that a note marks',
      { after: 51, weeks: [38, 47, [120, NOTE], 33], usual: true },
      ['7 days after: 51', '7 days before: 38', 'Nothing unusual: the 3 weeks that count had 33 to 47.'],
    ],
    [
      'the week before that a note marks',
      { after: 51, weeks: [[120, NOTE], 40, 33, 47], usual: true },
      [
        '7 days after: 51',
        '8 to 14 days before: 40',
        'Nothing unusual: the 3 weeks that count had 33 to 47.',
        'The nearest week is left out: a note marks it as unusual.',
      ],
    ],
    [
      'the week before far off the others',
      { after: 510, weeks: [[1200, UNUSUAL], 400, 330, 470], usual: true },
      [
        '7 days after: 510',
        '8 to 14 days before: 400',
        'Nothing unusual: the 3 weeks that count had 330 to 470.',
        'The nearest week is left out: it was far off the others.',
      ],
    ],
    [
      'only the oldest week',
      { after: 90, weeks: [[60, NOTE], [70, NOTE], [80, NOTE], 38], usual: false },
      [
        '7 days after: 90',
        '22 to 28 days before: 38',
        'More than usual, going by that one week.',
        'The nearest week is left out: a note marks it as unusual.',
      ],
    ],
    [
      'only the week before',
      { after: 40, weeks: [38, [0, NO_DATA_YET], [0, NO_DATA_YET], [0, NO_DATA_YET]], usual: true },
      ['7 days after: 40', '7 days before: 38', 'Nothing unusual, going by that one week.'],
    ],
    [
      'a chart that is new',
      {
        after: 51,
        weeks: [
          [3, NO_DATA_YET],
          [0, NO_DATA_YET],
          [0, NO_DATA_YET],
          [0, NO_DATA_YET],
        ],
      },
      ['7 days after: 51', 'Nothing to compare with yet: this chart has no data from the weeks before.'],
    ],
    [
      'notes on every week before',
      {
        after: 51,
        weeks: [
          [60, NOTE],
          [70, NOTE],
          [80, NOTE],
          [90, NOTE],
        ],
      },
      ['7 days after: 51', 'Nothing to compare with: notes mark the weeks before as unusual.'],
    ],
    [
      'a new chart, and a note on its first weeks',
      {
        after: 51,
        weeks: [
          [60, NOTE],
          [70, NOTE],
          [0, NO_DATA_YET],
          [0, NO_DATA_YET],
        ],
      },
      [
        '7 days after: 51',
        'Nothing to compare with: the weeks before have no data yet, or a note marks them as unusual.',
      ],
    ],
  ])('a moment, with %s', (_name, given, says) => {
    expect(said(given)).toEqual({ soFar: false, says })
  })

  // The server compares the days after it, so it didn't run for them.
  it('takes a range of under a minute for a moment', () => {
    const note = noted(PERSON, START, later(START, 40_000))
    expect(said({ note, after: 51, weeks: QUIET, usual: true }).says).toEqual([
      '7 days after: 51',
      '7 days before: 38',
      'Nothing unusual: the 4 weeks before had 33 to 47.',
    ])
  })

  it('leaves a surge itself out of both sides', () => {
    const end = later(START, 2 * DAY_MS)
    const surge = { note: noted(TRAFFIC_SOURCE, START, end), from: end, back: [9, 16, 23, 30], usual: true }
    expect(said({ ...surge, after: 450, weeks: [420, 510, 480, 440] }).says).toEqual([
      '7 days after it: 450',
      '7 days before it: 420',
      'Nothing unusual: the 4 weeks before had 420 to 510.',
    ])
    expect(said({ ...surge, after: 450, weeks: [[900, NOTE], 510, 480, 440] }).says[1]).toBe(
      '8 to 14 days before it: 510',
    )
  })

  // It went out within minutes, unlike a surge.
  it('tells the days around a new version as those around a moment', () => {
    const end = later(START, 15 * MINUTE_MS)
    const release = { note: noted(RELEASE, START, end), from: end, usual: true }
    expect(said({ ...release, after: 51, weeks: QUIET }).says).toEqual([
      '7 days after: 51',
      '7 days before: 38',
      'Nothing unusual: the 4 weeks before had 33 to 47.',
    ])
  })

  it('sets part of a week against the same hours', () => {
    const part = { to: later(START, 37 * HOUR_MS), after: 112, weeks: [74, 61, 80, 70], usual: false }
    expect(said(part)).toEqual({
      soFar: true,
      says: [
        '1 day 13 hours after: 112',
        'Same hours last week: 74',
        'More than usual: the 4 weeks before had 61 to 80.',
      ],
    })
    // After a surge of a week and more, the week before the last hours can hold some of it.
    expect(said({ ...part, back: [14, 21, 28, 35] }).says[1]).toBe('Same hours 2 weeks earlier: 74')
  })

  describe('a range', () => {
    const ran = (days: number, given: Omit<Case, 'note' | 'to'>) => {
      const to = later(START, days * DAY_MS)
      return { ...given, note: noted(PERSON, START, to), to }
    }
    const sale = { after: 214, weeks: [121, 98, 130, 110], usual: false }
    const apart = { ...sale, back: [14, 28, 42, 56] }

    it.each<[string, Case, string[]]>([
      [
        'of a weekend',
        ran(3, sale),
        ['While it ran: 214', 'Same days before: 121', 'More than usual: the 4 weeks before had 98 to 130.'],
      ],
      [
        'of a weekend, after one that a note marks',
        ran(3, { ...sale, weeks: [[500, NOTE], 98, 130, 110] }),
        [
          'While it ran: 214',
          'Same days 2 weeks before: 98',
          'More than usual: the 3 weeks that count had 98 to 130.',
          'The nearest week is left out: a note marks it as unusual.',
        ],
      ],
      [
        'of ten days, against ones further back',
        ran(10, apart),
        [
          'While it ran: 214',
          'Same days 2 weeks before: 121',
          'More than usual: the same days 2, 4, 6, and 8 weeks earlier had 98 to 130.',
        ],
      ],
      [
        'of ten days, without the second',
        ran(10, { ...apart, weeks: [121, [500, NOTE], 130, 98] }),
        [
          'While it ran: 214',
          'Same days 2 weeks before: 121',
          'More than usual: the same days 2, 6, and 8 weeks earlier had 98 to 130.',
        ],
      ],
      [
        'of ten days, after ones that a note marks',
        ran(10, { ...apart, weeks: [[500, NOTE], 121, 130, 98] }),
        [
          'While it ran: 214',
          'Same days 4 weeks before: 121',
          'More than usual: the same days 4, 6, and 8 weeks earlier had 98 to 130.',
          'The same days 2 weeks earlier are left out: a note marks them as unusual.',
        ],
      ],
      [
        'of ten days, after ones far off the others',
        ran(10, { ...apart, weeks: [[500, UNUSUAL], 121, 130, 98] }),
        [
          'While it ran: 214',
          'Same days 4 weeks before: 121',
          'More than usual: the same days 4, 6, and 8 weeks earlier had 98 to 130.',
          'The same days 2 weeks earlier are left out: they were far off the others.',
        ],
      ],
      [
        'of ten days, with only one stretch like it',
        ran(10, { ...apart, weeks: [121, [0, NO_DATA_YET], [0, NO_DATA_YET], [0, NO_DATA_YET]] }),
        ['While it ran: 214', 'Same days 2 weeks before: 121', 'More than usual, going by those days alone.'],
      ],
      [
        'of ten days, against ones all alike',
        ran(10, { ...apart, weeks: [121, 121, 121, 121] }),
        [
          'While it ran: 214',
          'Same days 2 weeks before: 121',
          'More than usual: the same days 2, 4, 6, and 8 weeks earlier had 121 each.',
        ],
      ],
      [
        'of three hours, after one that a note marks',
        ran(3 / 24, { ...sale, weeks: [[500, NOTE], 98, 98, 98] }),
        [
          'While it ran: 214',
          'Same hours 2 weeks before: 98',
          'More than usual: the 3 weeks that count had 98 each.',
          'The nearest week is left out: a note marks it as unusual.',
        ],
      ],
      [
        'of three hours',
        ran(3 / 24, sale),
        ['While it ran: 214', 'Same hours a week before: 121', 'More than usual: the 4 weeks before had 98 to 130.'],
      ],
      [
        'of a week',
        ran(7, sale),
        ['While it ran: 214', 'Same days before: 121', 'More than usual: the 4 weeks before had 98 to 130.'],
      ],
    ])('%s', (_name, given, says) => {
      expect(said(given)).toEqual({ soFar: false, says })
    })

    it.each([
      [
        'a day',
        'UTC',
        '2026-12-04T00:00:00Z',
        '2026-12-05T00:00:00Z',
        'Same day a week before',
        'Same day 2 weeks before',
      ],
      // The clocks go forward on it.
      [
        'a day of 23 hours',
        'Europe/London',
        '2027-03-28T00:00:00Z',
        '2027-03-28T23:00:00Z',
        'Same day a week before',
        'Same day 2 weeks before',
      ],
      // They go back on it.
      [
        'a day of 25 hours',
        'America/New_York',
        '2026-11-01T04:00:00Z',
        '2026-11-02T05:00:00Z',
        'Same day a week before',
        'Same day 2 weeks before',
      ],
      [
        'all but the last hour of that day, which is 24 hours too',
        'America/New_York',
        '2026-11-01T04:00:00Z',
        '2026-11-02T04:00:00Z',
        'Same days before',
        'Same days 2 weeks before',
      ],
      [
        '24 hours of two days',
        'UTC',
        '2026-12-04T15:00:00Z',
        '2026-12-05T15:00:00Z',
        'Same days before',
        'Same days 2 weeks before',
      ],
    ])('of %s is beside the same time of an earlier week', (_name, timeZone, start, end, last, earlier) => {
      const [from, to] = [new Date(start), new Date(end)]
      const given = { ...sale, note: noted(PERSON, from, to), from, to }
      expect(said(given, timeZone).says.slice(0, 2)).toEqual(['While it ran: 214', `${last}: 121`])
      expect(said({ ...given, weeks: [[500, NOTE], 98, 130, 110] }, timeZone).says[1]).toBe(`${earlier}: 98`)
    })

    // In Polish 2 i 4 tygodnie, but 2, 4 i 6 tygodni.
    it('counts the weeks of a list by its last number', () => {
      const pickForm = vi.spyOn(Intl.PluralRules.prototype, 'select')
      const { says } = said(ran(10, { ...apart, weeks: [121, 98, 130, [500, NOTE]] }))
      expect(says).toContain('More than usual: the same days 2, 4, and 6 weeks earlier had 98 to 130.')
      expect(pickForm).toHaveBeenCalledWith(6)
    })
  })

  describe('by the range that the chart draws there, a day', () => {
    const from = new Date('2026-12-04T00:00:00Z')
    const to = later(from, DAY_MS)
    const fair = { note: noted(PERSON, from, to), from, to }

    it.each<[string, Case, string[]]>([
      [
        'inside it, though above every week before',
        { after: 390, weeks: [307, 324, 299, 272], usual: true, range: [295, 399] },
        ['Same day a week before: 307', 'Nothing unusual.', 'Usually 295 to 399.'],
      ],
      [
        'above it',
        { after: 1290, weeks: [940, 1010, 880, 1100], usual: false, range: [812, 1240] },
        ['Same day a week before: 940', 'More than usual.', 'Usually 812 to 1,240.'],
      ],
      [
        'under it, though above every week before',
        { after: 300, weeks: [280, 290, 270, 260], usual: false, range: [310, 450] },
        ['Same day a week before: 280', 'Fewer than usual.', 'Usually 310 to 450.'],
      ],
      [
        'above one that starts at nobody',
        { after: 3, weeks: [1, 0, 0, 2], usual: false, range: [0, 2] },
        ['Same day a week before: 1', 'More than usual.', 'Usually 0 to 2.'],
      ],
      [
        'inside it, where Pug noted a fall',
        { after: 18, weeks: [20, 22, 19, 21], usual: false, range: [2, 30] },
        ['Same day a week before: 20', 'Fewer than usual.'],
      ],
      [
        'after a week that a note marks',
        { after: 121, weeks: [[500, NOTE], 98, 130, 110], usual: true, range: [90, 140] },
        [
          'Same day 2 weeks before: 98',
          'Nothing unusual.',
          'Usually 90 to 140.',
          'The nearest week is left out: a note marks it as unusual.',
        ],
      ],
    ])('%s', (_name, given, says) => {
      expect(said({ ...fair, ...given }).says.slice(1)).toEqual(says)
    })
  })

  it('calls a week over a clock change seven days', () => {
    // London's clocks go back on October 25.
    const from = new Date('2026-10-22T09:00:00Z')
    const to = new Date('2026-10-29T10:00:00Z')
    expect(said({ from, to, after: 51, weeks: QUIET, usual: true }, 'Europe/London')).toMatchObject({
      soFar: false,
      says: ['7 days after: 51', '7 days before: 38', expect.any(String)],
    })
  })

  it('judges only a count, and prints other figures as the chart does', () => {
    const percent = { kind: VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED, decimals: 1 }
    const money = { kind: VisualizationOptions_YAxisFormat.CURRENCY_USD }
    expect(said({ after: 45.23, weeks: [50, 48, 52, 51] }, 'UTC', percent).says).toEqual([
      '7 days after: 45.2%',
      '7 days before: 50.0%',
    ])
    expect(said({ after: 4120.5, weeks: [3870, 48, 52, 51] }, 'UTC', money).says).toEqual([
      '7 days after: $4,120.50',
      '7 days before: $3,870.00',
    ])
    // A day without sessions has no bounce rate.
    expect(said({ after: undefined, weeks: [50, 48, 52, 51] }, 'UTC', percent).says[0]).toBe('7 days after: –')
    expect(said({ after: 45.23, weeks: [[60, NOTE], 48, 52, 51] }, 'UTC', percent).says).toEqual([
      '7 days after: 45.2%',
      '8 to 14 days before: 48.0%',
      'The nearest week is left out: a note marks it as unusual.',
    ])
  })

  it('can be translated whole', () => {
    speakTestLanguage()
    const says = [
      said({ after: 90, weeks: QUIET, usual: false }),
      said({ after: 51, weeks: [[120, NOTE], 40, 40, 40], usual: true }),
      said({ after: 90, weeks: [[60, NOTE], [70, NOTE], [80, NOTE], 38], usual: false }),
      said({
        after: 51,
        weeks: [
          [60, NOTE],
          [70, NOTE],
          [0, NO_DATA_YET],
          [0, NO_DATA_YET],
        ],
      }),
      said({ to: later(START, 37 * HOUR_MS), after: 112, weeks: QUIET }),
      said({ after: 51, weeks: QUIET, usual: true, range: [30, 60] }),
      said({ after: 36, weeks: QUIET, usual: false }),
    ].flatMap(each => each.says)
    expect(says.join('\n')).not.toMatch(/[a-z]/i)
  })
})
