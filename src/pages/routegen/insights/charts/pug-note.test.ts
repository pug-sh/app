import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { type Timestamp, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AnnotationSchema,
  ContentLaunchDetailsSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { speakTestLanguage, wide } from '@/test/test-language'
import { contentName, pugBody, pugTitle, pugTitleParts } from './pug-note'

const at = (month: number, day: number, hour = 0, minute = 0) =>
  timestampFromDate(new Date(Date.UTC(2026, month - 1, day, hour, minute)))

// A date of another year than now's would say which, and a new year starts earlier in Kolkata than in UTC.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-30T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

type Details = MessageInitShape<typeof AnnotationSchema>['details']
const noted = (details: Details, endTime = at(3, 5)) =>
  create(AnnotationSchema, {
    text: 'What the server wrote.',
    origin: Origin.TRAFFIC_SOURCE,
    startTime: at(3, 4),
    endTime,
    details,
  })
const read = (details: Details, end?: Timestamp) => {
  const note = noted(details, end)
  const body = pugBody(note, 'UTC')
  return {
    title: pugTitle(note),
    rows: body?.rows.map(({ label, value }) => `${label}: ${value}`),
    closing: body?.closing,
  }
}
const STORED_TEXT = { title: undefined, rows: undefined, closing: undefined }

const OUTCOME = {
  visitorCount: 60n,
  nextStepVisitorCount: 12n,
  pendingVisitorCount: 0n,
  usualVisitorCount: 1000n,
  usualNextStepVisitorCount: 100n,
  usualNextStepVisitorsInSpan: 4.6,
}
const SOURCE = {
  referrerDomain: 'news.example.com',
  visitorCount: 60n,
  peakDayVisitorCount: 40n,
  dayCount: 1,
  usualDailyVisitors: 1.2,
  landingPage: { path: '/blog/launch' },
  campaign: { utmCampaign: 'spring', utmSource: 'newsletter', utmMedium: 'email' },
  outcome: OUTCOME,
}
const source = (fields = {}): Details => ({ case: 'trafficSource', value: { ...SOURCE, ...fields } })

const BURST = {
  newVisitorCount: 1240n,
  pageViewCount: 1300n,
  referredVisitorCount: 0n,
  setupPeakVisitorCount: 3n,
  hostname: 'shop.example.com',
  browser: 'Chrome',
  browserVersion: '126.0.1',
  os: 'Windows',
  screenSize: '1920x1080',
}
const burst = (fields = {}): Details => ({ case: 'burst', value: { ...BURST, ...fields } })

const BEST_DAY = {
  peakDayVisitorCount: 1310n,
  peakDayStartTime: at(3, 4),
  previousBestDayVisitorCount: 980n,
  previousBestDayStartTime: at(2, 12),
  dayCount: 1,
}
const best = (fields = {}): Details => ({
  case: 'milestone',
  value: { milestone: { case: 'bestDay', value: { ...BEST_DAY, ...fields } } },
})
const firstAi = (visitorCount: bigint): Details => ({
  case: 'milestone',
  value: { milestone: { case: 'firstAiVisit', value: { visitorCount } } },
})

const GAP = {
  usualDailyVisitorCount: 120n,
  firstWindowVisitorCount: 3n,
  secondWindowVisitorCount: 0n,
  visitorCount: 3n,
  averageDailyVisitors: 1.5,
}
const gap = (fields = {}): Details => ({ case: 'trafficGap', value: { ...GAP, ...fields } })
const LONGER = at(3, 7)

const SHIFT = {
  visitorCount: 820n,
  cookielessVisitorCount: 492n,
  previousVisitorCount: 2800n,
  previousCookielessVisitorCount: 140n,
  previousDayCount: 7,
}
const shift = (fields = {}): Details => ({ case: 'cookielessShift', value: { ...SHIFT, ...fields } })

const LAUNCH = {
  path: '/pricing',
  visitorCount: 1234n,
  peakDayVisitorCount: 820n,
  peakDayStartTime: at(3, 4),
  firstViewTime: at(3, 3, 14, 30),
}
const launch = (fields = {}): Details => ({ case: 'pageLaunch', value: { ...LAUNCH, ...fields } })

const CONTENT = {
  idProperty: 'content_id',
  contentId: '73104',
  displayName: 'Harbour Lights',
  firstEventTime: at(3, 4, 8, 42),
  peakDayVisitorCount: 1200n,
  peakDayStartTime: at(3, 4),
  peakDayAppVisitorCount: 3870n,
  usualDailyVisitorCount: 3650n,
  peakDayOtherLaunchCount: 12n,
  goals: [
    { goalId: 'g1', displayName: 'Played a film', visitorCount: 1044n },
    { goalId: 'g2', displayName: 'Signed up', visitorCount: 36n },
  ],
}
const content = (fields = {}): Details => ({ case: 'contentLaunch', value: { ...CONTENT, ...fields } })
const UUID = 'c0a8f3d2-5b0a-4c38-9d52-104477310926'

const site = (fields = {}): Details => ({
  case: 'release',
  value: { target: { case: 'website', value: { hostname: 'app.example.com', versionCount: 1n, ...fields } } },
})
const ANDROID = { platform: 'android', releaseTime: at(3, 4, 10), visitorCount: 214n, platformVisitorCount: 1840n }
const IOS = { platform: 'ios', releaseTime: at(3, 4, 20), visitorCount: 40n, platformVisitorCount: 320n }
const app = (platforms: Partial<typeof ANDROID>[], version = '2.4.0'): Details => ({
  case: 'release',
  value: { target: { case: 'app', value: { version, platforms } } },
})

const KINDS: [string, Details, Timestamp | undefined, ReturnType<typeof read>][] = [
  [
    'a traffic source',
    source(),
    undefined,
    {
      title: '60 visitors from news.example.com',
      rows: [
        'Usual: about 1 a day',
        'Next step: 12 of 60 (20%), usually 5 in that time',
        'Landing page: /blog/launch',
        'Campaign: spring (newsletter, email)',
      ],
      closing: undefined,
    },
  ],
  [
    'a burst',
    burst(),
    undefined,
    {
      title: '1,240 new visitors, likely automated',
      rows: [
        'Usual: at most 3 in half an hour',
        'Setup: Windows, Chrome 126, 1920x1080',
        'Site: shop.example.com',
        'Referrer: none',
        'Pages: about 1 each',
      ],
      closing: undefined,
    },
  ],
  [
    'a new page',
    launch(),
    undefined,
    {
      title: 'New page /pricing',
      rows: ['Visitors: 1,234', 'Busiest day: Mar 4, 820 visitors', 'First view: Mar 3, around 14:30'],
      closing: undefined,
    },
  ],
  [
    'new content',
    content(),
    undefined,
    {
      title: 'New content “Harbour Lights”',
      rows: [
        'Visitors: 1,200 on Mar 4',
        'Share of app: 31% of 3,870 visitors',
        'Usual day: about 3,650 in the app',
        'First seen: Mar 4, around 08:30',
        'Also new: 12 others with 15+ visitors',
        'Played a film: 1,044 of 1,200 (87%)',
        'Signed up: 36 of 1,200 (3%)',
      ],
      closing: 'Goals are counted within a day of first opening it.',
    },
  ],
  [
    "an app's new version",
    app([ANDROID, { ...IOS, releaseTime: at(3, 6, 9) }]),
    undefined,
    {
      title: 'Version 2.4.0 on Android and iOS',
      rows: ['Android: Mar 4, 214 of 1,840 people', 'iOS: Mar 6, 40 of 320 people'],
      closing: 'Counted over its first day on each.',
    },
  ],
  [
    'a best day',
    best(),
    undefined,
    { title: 'Best day yet', rows: ['Visitors: 1,310 on Mar 4', 'Previous best: 980 on Feb 12'], closing: undefined },
  ],
  [
    'a first visit from AI',
    firstAi(12n),
    undefined,
    { title: 'First visitors from AI assistants', rows: ['Visitors: 12'], closing: undefined },
  ],
  [
    'a gap of two days',
    gap({ lastVisitorTime: at(3, 4, 9, 0) }),
    at(3, 6),
    {
      title: 'Visitors fell far below usual',
      rows: [
        'Usual: about 120 a day',
        'First 24 hours: 3 visitors',
        'Next 24 hours: none',
        'Last visitor: Mar 4, around 09:00',
      ],
      closing: 'Tracking may have stopped.',
    },
  ],
  [
    'a longer gap',
    gap({ secondWindowVisitorCount: 1n, visitorCount: 4n, averageDailyVisitors: 1.4 }),
    LONGER,
    {
      title: 'Visitors fell far below usual',
      rows: ['Usual: about 120 a day', 'First 24 hours: 3 visitors', 'Next 24 hours: 1 visitor', 'On average: 1 a day'],
      closing: 'Tracking may have stopped.',
    },
  ],
  [
    'a cookieless shift',
    shift(),
    undefined,
    {
      title: '60% of visitors are cookieless, up from 5%',
      rows: ['Without them: about 380 to 164 a day', 'With them: 400 to 410 a day'],
      closing: 'The consent banner or SDK setup may have changed.',
    },
  ],
]

it.each(KINDS)('reads %s', (_, details, end, reading) => expect(read(details, end)).toEqual(reading))

it('says one visitor from an AI assistant', () =>
  expect(read(firstAi(1n))).toEqual({
    title: 'First visitor from an AI assistant',
    rows: ['Visitors: 1'],
    closing: undefined,
  }))

describe('a traffic source', () => {
  it.each([
    ['with no usual visitors', { usualDailyVisitors: 0 }, 'Usual: none'],
    ['with under one a day', { usualDailyVisitors: 0.3 }, 'Usual: under 1 a day'],
    ['over several days', { dayCount: 3 }, 'Busiest day: 40 visitors'],
    [
      'with a campaign without a medium',
      { campaign: { utmCampaign: 'spring', utmSource: 'newsletter' } },
      'Campaign: spring (newsletter)',
    ],
    ['with a campaign alone', { campaign: { utmCampaign: 'spring' } }, 'Campaign: spring'],
  ])('%s', (_, fields, row) => expect(read(source(fields)).rows).toContain(row))

  it('says one visitor', () => expect(read(source({ visitorCount: 1n })).title).toBe('1 visitor from news.example.com'))

  const nextStep = (outcome: object, dayCount = 1) =>
    read(source({ dayCount, outcome: { ...OUTCOME, ...outcome } })).rows?.find(row => row.startsWith('Next step'))

  // As outcomeSentence words them, in the server's notes/text.go.
  it.each([
    ['over several days', {}, 3, 'Next step: 12 of 60 (20%), usually 5 over those days'],
    [
      'while some still can',
      { pendingVisitorCount: 3n },
      1,
      'Next step: 12 of 60 (20%) so far, usually 5 in that time',
    ],
    [
      'where usually hardly anyone does',
      { usualNextStepVisitorsInSpan: 0.4 },
      1,
      'Next step: 12 of 60 (20%), usually none in that time',
    ],
    ['where none did', { nextStepVisitorCount: 0n }, 1, 'Next step: none of 60'],
    ['where none did yet', { nextStepVisitorCount: 0n, pendingVisitorCount: 60n }, 1, 'Next step: none of 60 so far'],
    [
      'of a share that rounds to nothing',
      { visitorCount: 1400n, nextStepVisitorCount: 1n },
      1,
      'Next step: 1 of 1,400 (under 1%), usually 5 in that time',
    ],
    ['of a share that rounds up', { nextStepVisitorCount: 7n }, 1, 'Next step: 7 of 60 (12%), usually 5 in that time'],
    ['where nobody ever does', { nextStepVisitorCount: 0n, usualNextStepVisitorCount: 0n }, 1, undefined],
    ['where nobody was counted', { visitorCount: 0n, nextStepVisitorCount: 0n }, 1, undefined],
  ])('counts the next step %s', (_, outcome, days, row) => expect(nextStep(outcome, days)).toBe(row))

  it("leaves out what is usual where pug hadn't counted it", () => {
    const { usualNextStepVisitorsInSpan: _, ...older } = OUTCOME
    expect(read(source({ outcome: older })).rows).toContain('Next step: 12 of 60 (20%)')
  })

  // As a newer server may. This build has no words for it.
  it('keeps its text when it counted something other than a next step or goals', () =>
    expect(read(source({ outcome: { visitorCount: 60n } }))).toEqual(STORED_TEXT))

  describe('that counted goals', () => {
    const CONTACT = { goalId: 'g1', displayName: 'Contact', visitorCount: 12n, usualVisitorsInSpan: 4.6 }
    const PRICING = { goalId: 'g2', displayName: 'Pricing', visitorCount: 7n, usualVisitorsInSpan: 3.2 }
    const counted = (...goals: object[]) => source({ outcome: { visitorCount: 60n, goals } })

    it('has a row for each, in place of the next step', () =>
      expect(read(counted(CONTACT, PRICING))).toEqual({
        title: '60 visitors from news.example.com',
        rows: [
          'Usual: about 1 a day',
          'Contact: 12 of 60 (20%), usually 5 in that time',
          'Pricing: 7 of 60 (12%), usually 3',
          'Landing page: /blog/launch',
          'Campaign: spring (newsletter, email)',
        ],
        closing: undefined,
      }))

    // As goalSentences words them, in the server's notes/text.go.
    it.each([
      ['while some still can', { pendingVisitorCount: 3n }, 'Contact: 12 of 60 (20%) so far, usually 5 in that time'],
      [
        'where usually hardly anyone does',
        { usualVisitorsInSpan: 0.4 },
        'Contact: 12 of 60 (20%), usually none in that time',
      ],
      ['without a usual number', { usualVisitorsInSpan: undefined }, 'Contact: 12 of 60 (20%)'],
      ['where none did', { visitorCount: 0n }, 'Contact: none of 60'],
      ["where pug can't tell", { visitorCount: undefined }, 'Landing page: /blog/launch'],
    ])('counts one %s', (_, fields, row) => expect(read(counted({ ...CONTACT, ...fields })).rows?.[1]).toBe(row))

    it('says over how many days', () => {
      const outcome = { visitorCount: 60n, goals: [CONTACT, PRICING] }
      expect(read(source({ dayCount: 3, outcome })).rows?.slice(2, 4)).toEqual([
        'Contact: 12 of 60 (20%), usually 5 over those days',
        'Pricing: 7 of 60 (12%), usually 3',
      ])
    })

    it('says so with the first usual number there is', () => {
      const nobody = { ...CONTACT, visitorCount: 0n }
      const rarely = { ...CONTACT, usualVisitorsInSpan: 0.4 }
      expect(read(counted(nobody, PRICING, rarely)).rows?.slice(1, 4)).toEqual([
        'Contact: none of 60',
        'Pricing: 7 of 60 (12%), usually 3 in that time',
        'Contact: 12 of 60 (20%), usually none',
      ])
    })

    it('has none of them where counting it failed', () =>
      expect(read(source({ outcome: { visitorCount: 0n, goals: [{ ...CONTACT, visitorCount: 0n }] } })).rows).toEqual([
        'Usual: about 1 a day',
        'Landing page: /blog/launch',
        'Campaign: spring (newsletter, email)',
      ]))
  })
})

describe('a burst', () => {
  it.each([
    ['from a setup nobody else has', { setupPeakVisitorCount: 0n }, 'Usual: no one'],
    ['with some referrers', { referredVisitorCount: 12n }, 'Referrer: 12 of 1,240'],
    ['with a referrer each', { referredVisitorCount: 1240n }, 'Referrer: all'],
    ['reading several pages', { pageViewCount: 3100n }, 'Pages: about 3 each'],
    ['with fewer page views than visitors', { pageViewCount: 500n }, 'Pages: about 1 each'],
    ['that says little of itself', { os: '', browserVersion: '', screenSize: '' }, 'Setup: Chrome'],
  ])('%s', (_, fields, row) => expect(read(burst(fields)).rows).toContain(row))

  it('has no row for a setup or a site that said nothing', () =>
    expect(read(burst({ os: '', browser: '', screenSize: '', hostname: '' })).rows).toEqual([
      'Usual: at most 3 in half an hour',
      'Referrer: none',
      'Pages: about 1 each',
    ]))
})

describe('a best day', () => {
  it.each([
    ['the first past a round number', { markVisitorCount: 1000n }, 'First 1,000-visitor day', undefined],
    ['the best in over a year', { historyCut: true, markVisitorCount: 1000n }, 'Best day in over a year', undefined],
    ['of several', { dayCount: 3 }, 'Best days yet', undefined],
    [
      'of several, past a round number',
      { dayCount: 3, markVisitorCount: 1000n },
      'Best days yet',
      'No earlier day reached 1,000.',
    ],
    [
      'of several, in over a year',
      { dayCount: 3, historyCut: true, markVisitorCount: 1000n },
      'Best days in over a year',
      undefined,
    ],
    ['without the bots', { burstsLeftOut: true }, 'Best day yet', "Likely automated visitors aren't counted."],
    [
      'of several, with all of it',
      { dayCount: 3, markVisitorCount: 1000n, burstsLeftOut: true },
      'Best days yet',
      "No earlier day reached 1,000. Likely automated visitors aren't counted.",
    ],
  ])('%s', (_, fields, title, closing) => expect(read(best(fields))).toMatchObject({ title, closing }))
})

describe('a traffic gap', () => {
  const { averageDailyVisitors: _, ...OLDER } = GAP
  it.each([
    ['of no visitors', gap({ visitorCount: 0n, averageDailyVisitors: 0 }), 'On average: none'],
    ['of hardly any', gap({ averageDailyVisitors: 0.7 }), 'On average: under 1 a day'],
    [
      'from before pug kept the average',
      { case: 'trafficGap', value: { ...OLDER, visitorCount: 5n } },
      'Visitors in all: 5',
    ],
  ] satisfies [string, Details, string][])('%s', (_, details, row) => expect(read(details, LONGER).rows).toContain(row))
})

describe('a cookieless shift', () => {
  it.each([
    [
      'up from hardly any',
      { previousCookielessVisitorCount: 1n },
      '60% of visitors are cookieless, up from 0%',
      'Without them: about 400 to 164 a day',
    ],
    [
      'back down',
      { cookielessVisitorCount: 41n, previousCookielessVisitorCount: 1680n },
      '5% of visitors are cookieless, down from 60%',
      'Without them: about 160 to 390 a day',
    ],
    [
      'from cookieless visitors alone',
      { cookielessVisitorCount: 410n, previousCookielessVisitorCount: 2800n },
      '50% of visitors are cookieless, down from 100%',
      'Without them: 0 to about 205 a day',
    ],
  ])('%s', (_, fields, title, row) => {
    const { title: read_, rows } = read(shift(fields))
    expect([read_, rows?.[0]]).toEqual([title, row])
  })
})

describe('new content', () => {
  it.each([
    ['content_id', 'New content'],
    ['contentId', 'New content'],
    ['product_id', 'New product'],
    ['productId', 'New product'],
    ['video_id', 'New video'],
    ['videoId', 'New video'],
    ['audio_id', 'New audio'],
    ['audioId', 'New audio'],
    ['item_id', 'New item'],
    ['itemId', 'New item'],
    // As a newer server may send.
    ['article_id', 'New content'],
  ])('is what its property says, by name, by id or alone: %s', (idProperty, title) => {
    const titles = [{}, { displayName: '' }, { displayName: '', contentId: UUID }].map(
      fields => read(content({ idProperty, ...fields })).title,
    )
    expect(titles).toEqual([`${title} “Harbour Lights”`, `${title} 73104`, title])
  })

  // The server's own text goes by the same rule.
  it.each([
    ['a short number', '71288', true],
    ['words', 'harbour-lights', true],
    ['a long number', '202612250900', true],
    ['a long word', 'WINTERCOLLECTION', true],
    ['eleven letters and digits', 'a1b2c3d4e5f', true],
    ['twelve letters and digits', 'a1b2c3d4e5f6', false],
    ['as many after a word', 'film-A1B2C3D4E5F6', false],
    ['as many in another alphabet', 'зима2026вечер', false],
    ['a UUID', UUID, false],
    ['a UUID in capitals', UUID.toUpperCase(), false],
  ])('has an id for a name only where a person can read it: %s', (_, contentId, isReadable) => {
    const { title, rows } = read(content({ displayName: '', contentId }))
    expect(title).toBe(isReadable ? `New content ${contentId}` : 'New content')
    expect(rows?.[0]).toBe(isReadable ? 'Visitors: 1,200 on Mar 4' : `ID: ${contentId}`)
    const launch = create(ContentLaunchDetailsSchema, { contentId })
    expect(contentName(launch)).toBe(isReadable ? contentId : undefined)
  })

  it('has no row for its id beside its name', () =>
    expect(read(content({ contentId: UUID })).rows?.[0]).toBe('Visitors: 1,200 on Mar 4'))

  it('says so far while its day still runs', () => {
    const { peakDayOtherLaunchCount: _, ...running } = CONTENT
    expect(read({ case: 'contentLaunch', value: running }).rows?.slice(0, 5)).toEqual([
      'Visitors: 1,200 on Mar 4 so far',
      'Share of app: 31% of 3,870 so far',
      'Usual day: about 3,650 in the app',
      'First seen: Mar 4, around 08:30',
      'Played a film: 1,044 of 1,200 (87%)',
    ])
  })

  it("has its days in the project's time zone", () => {
    // Half past five in the morning in Kolkata, a day later there.
    const note = noted(content({ peakDayStartTime: at(3, 3, 18, 30), firstEventTime: at(3, 4, 0, 15) }))
    const values = pugBody(note, 'Asia/Kolkata')?.rows.map(({ value }) => value)
    expect([values?.[0], values?.[3]]).toEqual(['1,200 on Mar 4', 'Mar 4, around 05:30'])
  })

  it.each([
    ['one other', { peakDayOtherLaunchCount: 1n }, ['Also new: 1 other with 15+ visitors']],
    ['no other', { peakDayOtherLaunchCount: 0n }, []],
  ])('has a row for others only where there were some: %s', (_, fields, row) =>
    expect(read(content(fields)).rows?.filter(each => each.startsWith('Also new'))).toEqual(row),
  )

  describe('and a goal', () => {
    const PLAYED = { goalId: 'g1', displayName: 'Played a film' }
    const goals = (...counts: object[]) => {
      const { rows, closing } = read(content({ goals: counts.map(count => ({ ...PLAYED, ...count })) }))
      return { rows: rows?.slice(5), closing }
    }

    // Nobody reached it, or pug couldn't have seen it, and it can't tell the two apart.
    it('without a count has no row, and no word on how goals are counted', () =>
      expect(goals({})).toEqual({ rows: [], closing: undefined }))

    it('beside one with a count leaves that its row', () =>
      expect(goals({}, { displayName: 'Signed up', visitorCount: 36n })).toEqual({
        rows: ['Signed up: 36 of 1,200 (3%)'],
        closing: 'Goals are counted within a day of first opening it.',
      }))

    it('that some can still reach says so far', () =>
      expect(goals({ visitorCount: 1044n, pendingVisitorCount: 3n }).rows).toEqual([
        'Played a film: 1,044 of 1,200 (87%) so far',
      ]))
  })
})

describe('a new version', () => {
  it.each([
    ['one', 1n, 'New version of app.example.com'],
    ['several of a day', 7n, '7 new versions of app.example.com'],
  ])('of a site has all of it in its title: %s', (_, versionCount, title) =>
    expect(read(site({ versionCount }))).toEqual({ title, rows: [], closing: undefined }),
  )

  it('of an app has a row for its system, under the name people know', () =>
    expect(read(app([{ ...ANDROID, platform: 'macos' }]))).toEqual({
      title: 'Version 2.4.0 on macOS',
      rows: ['macOS: 214 of 1,840 people'],
      closing: 'Counted over its first day.',
    }))

  // The second came out at 20:00 UTC, which is half past one the next night in Kolkata.
  it.each([
    ['UTC', ['214 of 1,840 people', '40 of 320 people']],
    ['Asia/Kolkata', ['Mar 4, 214 of 1,840 people', 'Mar 5, 40 of 320 people']],
  ])("of an app says each system's day only where they differ, in %s", (timeZone, values) =>
    expect(pugBody(noted(app([ANDROID, IOS])), timeZone)?.rows.map(({ value }) => value)).toEqual(values),
  )
})

describe('what pug never sent', () => {
  it.each<[string, Details, string[]]>([
    [
      'a traffic source',
      { case: 'trafficSource', value: { referrerDomain: 'x.dev', visitorCount: 20n, dayCount: 3 } },
      [],
    ],
    [
      'a new page',
      { case: 'pageLaunch', value: { path: '/a', visitorCount: 20n, peakDayStartTime: at(3, 4) } },
      ['Visitors: 20'],
    ],
    [
      'new content',
      { case: 'contentLaunch', value: { contentId: '71288', peakDayVisitorCount: 20n, peakDayStartTime: at(3, 4) } },
      ['Visitors: 20 on Mar 4 so far'],
    ],
    ['a burst', { case: 'burst', value: { newVisitorCount: 20n } }, []],
    ['a traffic gap', { case: 'trafficGap', value: { usualDailyVisitorCount: 20n } }, ['Usual: about 20 a day']],
    ["an app's new version", app([{ platform: 'android' }, IOS]), ['iOS: 40 of 320 people']],
    [
      'a best day',
      { case: 'milestone', value: { milestone: { case: 'bestDay', value: { peakDayVisitorCount: 20n } } } },
      ['Visitors: 20'],
    ],
  ])('has no row on %s', (_, details, rows) => expect(read(details, LONGER).rows).toEqual(rows))

  it('leaves a version whose people it never counted without a word on when', () =>
    expect(read(app([{ platform: 'android' }]))).toEqual({
      title: 'Version 2.4.0 on Android',
      rows: [],
      closing: undefined,
    }))

  it.each<[string, Details]>([
    ['a person', { case: undefined }],
    ['a kind of milestone it does not know', { case: 'milestone', value: { milestone: { case: undefined } } }],
    ['a traffic source without its count', { case: 'trafficSource', value: { referrerDomain: 'x.dev' } }],
    ['a page without its path', { case: 'pageLaunch', value: { visitorCount: 20n } }],
    ['a page without its visitors', { case: 'pageLaunch', value: { path: '/a' } }],
    ['content without its id', content({ contentId: '' })],
    ['content without its visitors', content({ peakDayVisitorCount: 0n })],
    ['content without its day', content({ peakDayStartTime: undefined })],
    ['a shift without its days', shift({ previousDayCount: 0 })],
    ['a shift without its visitors', shift({ previousVisitorCount: 0n })],
    ['a version of something it does not know', { case: 'release', value: { target: { case: undefined } } }],
    ['a site without its name', site({ hostname: '' })],
    ['a site without its versions', site({ versionCount: 0n })],
    ['an app without its version', app([ANDROID], '')],
    ['an app without its systems', app([])],
  ])('leaves the text to a note from %s', (_, details) => expect(read(details)).toEqual(STORED_TEXT))
})

describe('for translation', () => {
  it('sets apart what visitors sent', () => {
    const theirs = KINDS.flatMap(([, details, end]) => pugBody(noted(details, end), 'UTC')?.rows ?? [])
      .filter(row => row.translate === 'no')
      .map(row => row.label)
    expect(theirs).toEqual(['Landing page', 'Campaign', 'Setup', 'Site'])
    const [id] = pugBody(noted(content({ displayName: '', contentId: UUID })), 'UTC')?.rows ?? []
    expect(id).toEqual({ label: 'ID', value: UUID, translate: 'no' })
  })

  it.each<[string, Details, string[] | undefined]>([
    ['new content', content(), ['New content ', '“Harbour Lights”', '']],
    ['new content without a name', content({ displayName: '' }), ['New content ', '73104', '']],
    ['new content whose id nobody can read', content({ displayName: '', contentId: UUID }), undefined],
    ["a site's new version", site(), ['New version of ', 'app.example.com', '']],
    ["an app's", app([ANDROID]), ['Version ', '2.4.0', ' on Android']],
    ['a version called as its system is', app([IOS], 'iOS'), ['Version ', 'iOS', ' on iOS']],
    ['one it has no words for', site({ versionCount: 0n }), undefined],
    ['a best day', best(), undefined],
  ])('knows where the name is in the title of %s', (_, details, parts) =>
    expect(pugTitleParts(noted(details))).toEqual(parts),
  )

  // In a language with one form for every count.
  it("counts a site's new versions, and never one", () => {
    speakTestLanguage()
    const titles = [1n, 7n].map(versionCount => pugTitle(noted(site({ versionCount }))))
    expect(titles).toEqual([
      `${wide('New version of')} app.example.com`,
      `7 ${wide('new versions of')} app.example.com`,
    ])
  })

  // Paths, domains, versions, systems, days, and the names of new content and goals are nobody's to mark.
  const plainWords = (text = '') => text.replace(/\S*[./]\S+|[A-Z][a-z]{2} \d+|Android|iOS/g, '').match(/[a-z]+/gi)
  it.each(KINDS)('has every word of ours marked on %s', (_, details, end) => {
    speakTestLanguage()
    const note = noted(details, end)
    const { rows = [], closing } = pugBody(note, 'UTC') ?? {}
    const ours = rows.flatMap(({ label, value, translate, goal }) => [
      goal ? undefined : label,
      translate === 'no' ? undefined : value,
    ])
    const [before, , after] = pugTitleParts(note) ?? [pugTitle(note)]
    expect([before, after, ...ours, closing].flatMap(text => plainWords(text) ?? [])).toEqual([])
    expect(rows.length).toBeGreaterThan(0)
  })
})
