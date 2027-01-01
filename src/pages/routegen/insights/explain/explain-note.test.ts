import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { compileMessage } from '@lingui/message-utils/compileMessage'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { AnnotationSchema, CreateRequestSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { draftFields, type NoteDraft } from '@/data/annotations.atoms'
import { i18n } from '@/lib/language'
import { type FindingParts, findingOf } from '@/test/findings-rpc'
import { speak } from '@/test/speak'
import { speakTestLanguage } from '@/test/test-language'
import { noteTitle } from '../charts/note-text'
import { explainNote } from './explain-note'

const { TOTAL, UNIQUE_USERS } = AggregationType
const { AUTO, CUSTOM, PROFILE, SESSION_ENTRY, SESSION_EXIT } = PropertySource
const { EQUALS, CONTAINS, IN, IS_SET, IS_NOT_SET, NOT_EQUALS, NOT_CONTAINS, NOT_IN } = FilterOperator

const ist = (time: string) => new Date(`2026-11-${time}+05:30`)
const four = (count: number) => [count, count, count, count]

// A Wednesday with half of its usual visitors.
const FALL = {
  from: ist('18T00:00:00'),
  to: ist('19T00:00:00'),
  granularity: Granularity.DAY,
  count: 1200,
  weeks: four(2400),
  dimensions: {
    $referrerDomain: { '': [700, 1300], 'google.com': [300, 700] },
    $pathname: { '/checkout': [90, 900], '/': [1000, 1400] },
    $os: { macOS: [500, 950], Windows: [450, 900] },
  },
  lead: ['$pathname', '/checkout', 90, 900],
} satisfies FindingParts

type Filter = MessageInitShape<typeof PropertyFilterSchema>

// The note for a finding about a chart of one event.
const noteOf = (parts: Partial<FindingParts> = {}, filters: Filter[] = [], operator = LogicalOperator.AND) => {
  const { kind = 'page_view', aggregation = UNIQUE_USERS } = parts
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind }, aggregation }],
    filterGroups: filters.length > 0 ? [{ filters, operator }] : [],
  })
  const finding = { ...findingOf({ ...FALL, ...parts }), spec }
  return explainNote(finding, { spec, event: spec.events[0], timeZone: 'Asia/Kolkata' })
}

const linesOf = ({ text }: NoteDraft) => text.split('\n')
const titleOf = (...args: Parameters<typeof noteOf>) => linesOf(noteOf(...args))[1]
// What it has under its title and the weeks before.
const rowsOf = (dimensions: FindingParts['dimensions'], parts: Partial<FindingParts> = {}) =>
  linesOf(noteOf({ dimensions, ...parts })).slice(3)

const refusals = (note: NoteDraft) =>
  createValidator()
    .validate(CreateRequestSchema, create(CreateRequestSchema, draftFields(note)))
    .violations?.map(String)

it('has an empty line for the reason, then what the answer says', () => {
  expect(noteOf().text).toBe(
    [
      '',
      'Fewer visitors than usual: 1,200',
      'The 4 Wednesdays before had 2,400 on average.',
      '- Page /checkout: 90 instead of 900',
      '- No referrer: 700 instead of 1,300',
      '- macOS: 500 instead of 950',
    ].join('\n'),
  )
})

it('has the usual range, and goes by it where the weeks before lie on the other side', () => {
  const [, title, usual, before] = linesOf(noteOf({ weeks: four(1100), range: [1350, 2600] }))
  expect(title).toBe('Fewer visitors than usual: 1,200')
  expect(usual).toBe('Usually 1,350 to 2,600.')
  expect(before).toBe('The 4 Wednesdays before had 1,100 on average.')
  expect(noteOf({ weeks: four(1100), range: [1350, 2600] }).emoji).toBe(noteOf().emoji)

  expect(titleOf({ weeks: four(1300), range: [700, 1150] })).toBe('More visitors than usual: 1,200')
})

describe('the title', () => {
  it.each([
    ['page_view', UNIQUE_USERS, 'visitors'],
    // A project's own spelling of it.
    ['Page Viewed', UNIQUE_USERS, 'visitors'],
    ['page_view', TOTAL, 'pageviews'],
    ['screen_view', UNIQUE_USERS, 'users'],
    ['screen_view', TOTAL, 'screen views'],
    ['signup', UNIQUE_USERS, 'users with signup'],
    ['signup', TOTAL, 'signup events'],
    // Of every event.
    ['', UNIQUE_USERS, 'users'],
    ['', TOTAL, 'events'],
  ])('of a chart of %j by %s is about %s', (kind, aggregation, noun) => {
    expect(titleOf({ kind, aggregation })).toBe(`Fewer ${noun} than usual: 1,200`)
    expect(titleOf({ kind, aggregation, count: 4800 })).toBe(`More ${noun} than usual: 4,800`)
  })

  it("has an event's name as it came", () => {
    expect(titleOf({ kind: '**signup**', aggregation: TOTAL })).toBe('Fewer `**signup**` events than usual: 1,200')
  })

  it('keeps the marks of two names, which would pair up', () => {
    const source = { property: '$utmSource', source: AUTO, operator: EQUALS, value: 'promo_' }
    const text = titleOf({ kind: '_signup', aggregation: TOTAL }, [source])
    expect(noteTitle(create(AnnotationSchema, { text }))).toBe(
      'Fewer _signup events than usual: 1,200 (utmSource promo_)',
    )
  })

  // The note shows on every chart of its event.
  it.each<[string, Filter, string]>([
    ['a country', { property: '$country', source: AUTO, operator: EQUALS, value: 'IN' }, 'country India'],
    ['pages', { property: '$pathname', source: AUTO, operator: CONTAINS, value: '/docs' }, 'pathname contains /docs'],
    [
      'a page, with a slash at its end and without one',
      { property: '$pathname', source: AUTO, operator: IN, values: ['/pricing', '/pricing/'] },
      'pathname /pricing',
    ],
    ['a list of one country', { property: '$country', source: AUTO, operator: IN, values: ['IN'] }, 'country India'],
    // As a chart's "Direct" part asks. It has no value that could be somebody's.
    ['no referrer', { property: '$referrerDomain', source: AUTO, operator: IS_NOT_SET }, 'referrerDomain is not set'],
    ['any referrer', { property: '$referrerDomain', source: AUTO, operator: IS_SET }, 'referrerDomain is set'],
    // Whoever was counted has another one, or can have.
    [
      'every page but one',
      { property: '$pathname', source: AUTO, operator: NOT_EQUALS, value: '/users/ada' },
      'filtered by pathname',
    ],
    [
      'every page but those with a name in them',
      { property: '$pathname', source: AUTO, operator: NOT_CONTAINS, value: 'ada' },
      'filtered by pathname',
    ],
    [
      'every page that is not on a list',
      { property: '$pathname', source: AUTO, operator: NOT_IN, values: ['/users/ada'] },
      'filtered by pathname',
    ],
    [
      'two countries',
      { property: '$country', source: AUTO, operator: IN, values: ['IN', 'NP'] },
      'filtered by country',
    ],
    // One person can have it, and no erasure reaches a note's words.
    [
      "an event's own property",
      { property: 'email', source: CUSTOM, operator: EQUALS, value: 'ada@example.com' },
      'filtered by email',
    ],
    [
      "a person's property",
      { property: 'email', source: PROFILE, operator: EQUALS, value: 'ada@example.com' },
      'filtered by email',
    ],
    [
      "one of pug's properties that can have a person in it",
      { property: '$url', source: AUTO, operator: CONTAINS, value: 'ada@example.com' },
      'filtered by url',
    ],
    [
      "an event's own property that is called like one of pug's",
      { property: '$country', source: CUSTOM, operator: EQUALS, value: 'IN' },
      'filtered by country',
    ],
    [
      "a person's property that is called like one of pug's",
      { property: '$country', source: PROFILE, operator: EQUALS, value: 'IN' },
      'filtered by country',
    ],
    [
      'the page that visits began on',
      { property: '$pathname', source: SESSION_ENTRY, operator: EQUALS, value: '/docs' },
      'Entry page /docs',
    ],
    [
      'every page but one that visits ended on',
      { property: '$pathname', source: SESSION_EXIT, operator: NOT_EQUALS, value: '/users/ada' },
      'filtered by Exit page',
    ],
    [
      "an event's own property that visits began with",
      { property: 'email', source: SESSION_ENTRY, operator: EQUALS, value: 'ada@example.com' },
      'filtered by email at the start',
    ],
  ])('says that the chart is filtered by %s', (_name, filter, says) => {
    expect(titleOf({}, [filter])).toBe(`Fewer visitors than usual: 1,200 (${says})`)
  })

  it("has a filter's value from the 15 visitors on that a row needs", () => {
    const page = { property: '$pathname', source: AUTO, operator: EQUALS, value: '/users/ada' }
    expect(titleOf({ count: 2, weeks: four(14) }, [page])).toBe('Fewer visitors than usual: 2 (filtered by pathname)')
    expect(titleOf({ count: 2, weeks: four(15) }, [page])).toBe('Fewer visitors than usual: 2 (pathname /users/ada)')
    const views = { aggregation: TOTAL, count: 2, weeks: four(99) }
    expect(titleOf(views, [page])).toBe('Fewer pageviews than usual: 2 (filtered by pathname)')
  })

  it('has no value of two filters where either is enough', () => {
    const country = { property: '$country', source: AUTO, operator: EQUALS, value: 'IN' }
    const system = { property: '$os', source: AUTO, operator: EQUALS, value: 'iOS' }
    expect(titleOf({}, [country, system])).toBe('Fewer visitors than usual: 1,200 (country India, os iOS)')
    expect(titleOf({}, [country, system], LogicalOperator.OR)).toBe(
      'Fewer visitors than usual: 1,200 (filtered by country, filtered by os)',
    )
  })

  it('cuts a long filter', () => {
    const campaign = { property: '$utmCampaign', source: AUTO, operator: EQUALS, value: 'a'.repeat(60) }
    expect(titleOf({}, [campaign])).toBe(`Fewer visitors than usual: 1,200 (utmCampaign ${'a'.repeat(27)}…)`)
  })
})

describe('the first row', () => {
  it.each<[string, Partial<FindingParts>, string[]]>([
    [
      'fell further than the whole, where more fell just as far and some held steady',
      {
        dimensions: { $pathname: { '/a': [1000, 2000], '/b': [1000, 1000] }, $os: { macOS: [20, 900] } },
        lead: ['$pathname', '/b', 1000, 1000],
      },
      ['- macOS: 20 instead of 900', '- Page /a: 1,000 instead of 2,000'],
    ],
    [
      'fell, where another value rose',
      { dimensions: { $os: { Android: [900, 100], iOS: [100, 700] } } },
      ['- iOS: 100 instead of 700'],
    ],
    [
      'rose further than the whole',
      { count: 4800, dimensions: { $pathname: { '/a': [1500, 1000] }, $os: { macOS: [2000, 400] } } },
      ['- macOS: 2,000 instead of 400', '- Page /a: 1,500 instead of 1,000'],
    ],
    [
      'is the largest, where there was nothing before',
      { count: 50, weeks: four(0), dimensions: { $referrerDomain: { 't.co': [20, 0] }, $pathname: { '/a': [45, 0] } } },
      ['- Page /a: 45 instead of 0', '- Referrer t.co: 20 instead of 0'],
    ],
  ])('%s', (_name, { dimensions, ...parts }, rows) => {
    expect(rowsOf(dimensions, parts)).toEqual(rows)
  })
})

describe('the rows', () => {
  // A page's address can be one person's.
  it('name only what 15 had, then or usually', () => {
    expect(rowsOf({ $pathname: { '/a': [14, 14], '/b': [0, 15] } })).toEqual(['- Page /b: 0 instead of 15'])
    expect(rowsOf({ $pathname: { '/a': [14, 14], '/b': [15, 0] } })).toEqual(['- Page /b: 15 instead of 0'])
    expect(rowsOf({ $pathname: { '/a': [14, 14] } })).toEqual([])
  })

  // One person can look at a page of their own 20 times.
  it('name a page by its views from 100 a day on, and anything else from 15', () => {
    const [day, week] = [{ aggregation: TOTAL }, { aggregation: TOTAL, from: ist('12T00:00:00') }]
    expect(rowsOf({ $pathname: { '/a': [0, 99] } }, day)).toEqual([])
    expect(rowsOf({ $pathname: { '/a': [0, 100] } }, day)).toEqual(['- Page /a: 0 instead of 100'])
    expect(rowsOf({ $pathname: { '/a': [0, 699] } }, week)).toEqual([])
    expect(rowsOf({ $pathname: { '/a': [0, 700] } }, week)).toEqual(['- Page /a: 0 instead of 700'])
    expect(rowsOf({ $os: { iOS: [0, 14] } }, day)).toEqual([])
    expect(rowsOf({ $os: { iOS: [0, 15] } }, day)).toEqual(['- iOS: 0 instead of 15'])
  })

  it('leave out whoever has no value', () => {
    expect(rowsOf({ $utmSource: { '': [300, 1500], newsletter: [100, 300] } })).toEqual([
      '- UTM source newsletter: 100 instead of 300',
    ])
  })

  it('make way for a sentence where all of it moved alike', () => {
    expect(rowsOf(FALL.dimensions, { lead: ['$os', 'macOS', 500, 950] })).toEqual([
      'About the same everywhere: no source, page or group of people stands out.',
    ])
  })

  it.each([
    ['$pathname', '/pricing', 'Page /pricing'],
    ['$hostname', 'example.com', 'Host example.com'],
    ['$referrerDomain', 'example.com', 'Referrer example.com'],
    ['$channel', 'Direct', 'Channel Direct'],
    ['$utmMedium', 'cpc', 'UTM medium cpc'],
    ['$browserVersion', '142.0', 'Browser version 142.0'],
    ['$osVersion', '18.1', 'OS version 18.1'],
    ['$screenSize', 'Laptop', 'Screen size Laptop'],
    ['$locale', 'de', 'Language German'],
    // These say what they are.
    ['$country', 'IN', 'India'],
    ['$region', 'Karnataka', 'Karnataka'],
    ['$city', 'Bengaluru', 'Bengaluru'],
    ['$os', 'macOS', 'macOS'],
    ['$browser', 'Chrome', 'Chrome'],
    ['$device', 'Mobile', 'Mobile'],
    ['$platform', 'ios', 'iOS'],
  ])('call %s %j %j', (property, value, name) => {
    expect(rowsOf({ [property]: { [value]: [100, 900] } })).toEqual([`- ${name}: 100 instead of 900`])
  })

  it.each([
    ['one as long as it may be', `/${'a'.repeat(39)}`, `/${'a'.repeat(39)}`],
    ['a longer one', `/${'a'.repeat(40)}`, `/${'a'.repeat(38)}…`],
    // Half of it would reach the server as a broken character.
    ['an emoji where it is cut', `/${'a'.repeat(37)}\u{1f600}bc`, `/${'a'.repeat(37)}…`],
    ['a link', 'https://example.com', '`https://example.com`'],
    ['what the server refuses', '/a\0b\nc', '/a b c'],
  ])('hold the name of a page: %s', (_name, path, name) => {
    const note = noteOf({ dimensions: { $pathname: { [path]: [100, 900] } } })
    expect(linesOf(note).slice(3)).toEqual([`- Page ${name}: 100 instead of 900`])
    expect(refusals(note)).toBeUndefined()
  })
})

describe('its time', () => {
  it.each([
    ['a day', '18T00:00:00', '19T00:00:00', '19T00:00:00'],
    // As a chart has a day that is over.
    ['a day up to its last millisecond', '18T00:00:00', '18T23:59:59.999', '19T00:00:00'],
    // Which is where the server stopped counting.
    ['a day so far', '18T00:00:00', '18T15:00:12', '18T15:00:00'],
    ['three days', '16T00:00:00', '19T00:00:00', '19T00:00:00'],
    ['an hour', '18T16:00:00', '18T17:00:00', '18T17:00:00'],
    ['a minute', '18T16:00:00', '18T16:01:00', '18T16:01:00'],
  ])('is a range over %s', (_name, from, to, end) => {
    const note = noteOf({ from: ist(from), to: ist(to) })
    expect([note.start, note.end, note.ongoing]).toEqual([ist(from), ist(end), false])
    expect(refusals(note)).toBeUndefined()
  })

  // As after a note about a new version, which has the moment pug saw it.
  it.each(['07.482', '59.999'])('is the week that the answer names, from second %s of a minute', second => {
    const note = noteOf({ from: ist(`10T15:00:${second}`), to: ist(`17T15:00:${second}`) })
    expect([note.start, note.end]).toEqual([ist('10T15:00:00'), ist('17T15:00:00')])
  })
})

describe('its chart', () => {
  it.each([
    ['page_view', Category.TRAFFIC],
    ['screen_view', Category.TRAFFIC],
    ['purchase', Category.UNSPECIFIED],
  ])('of %s gives it a category, and its line an emoji', (kind, category) => {
    expect(noteOf({ kind })).toMatchObject({ category, emoji: '\u{1f4c9}' })
    expect(noteOf({ kind, count: 4800 })).toMatchObject({ category, emoji: '\u{1f4c8}' })
  })

  it('has the event alone that it is about', () => {
    const spec = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [
        { event: { kind: 'page_view' }, aggregation: UNIQUE_USERS },
        { event: { kind: 'signup' }, aggregation: UNIQUE_USERS },
      ],
      breakdowns: [{ property: '$country' }],
      // It stays, though the title doesn't say which page.
      filterGroups: [{ filters: [{ property: '$pathname', source: AUTO, operator: NOT_EQUALS, value: '/users/ada' }] }],
      formulas: [{ expression: 'B / A' }],
    })
    const [, event] = spec.events
    const note = explainNote(findingOf({ ...FALL, kind: 'signup' }), { spec, event, timeZone: 'Asia/Kolkata' })
    expect(note.chartQuery).toEqual({ ...spec, events: [event], formulas: [] })
    expect(refusals(note)).toBeUndefined()
  })
})

it('can be translated, all but names', () => {
  speakTestLanguage()
  const country = { property: '$country', source: AUTO, operator: EQUALS, value: 'IN' }
  expect(noteOf({ kind: 'signup' }, [country, { property: 'plan' }]).text.match(/[a-z]+/gi)).toEqual([
    'signup',
    'country',
    'plan',
    'checkout',
    'macOS',
  ])
  expect(noteOf({ lead: ['$os', 'macOS', 500, 950] }).text).not.toMatch(/[a-z]/i)
})

// Whoever saves it keeps it in their language, so its full stops and commas have to be that language's too.
it('can be in Chinese', () => {
  speak('zh')
  const country = { property: '$country', source: AUTO, operator: EQUALS, value: 'IN' }
  expect(noteOf({ kind: 'signup' }, [country, { property: 'plan' }]).text).toBe(
    [
      '',
      '触发 signup 的用户少于平常：1,200位（country 印度、按 plan 筛选）',
      '之前4个周三平均为2,400。',
      '- 页面“/checkout”：90，平常为900',
      '- 无引荐来源：700，平常为1,300',
      '- macOS：500，平常为950',
    ].join('\n'),
  )
})

describe('its length', () => {
  const name = 'a'.repeat(60)
  const LONG = {
    // Ten days from one hour to another, beside the same ones further back.
    from: ist('09T03:20:00'),
    to: ist('19T14:45:00'),
    step: 14,
    kind: name,
    count: 1_234_567,
    weeks: four(2_345_678),
    dimensions: {
      $utmCampaign: { [name]: [123_456, 1_234_567] },
      $pathname: { [name]: [123_456, 1_234_567] },
      $browserVersion: { [name]: [123_456, 1_234_567] },
    },
    lead: ['$pathname', name, 123_456, 1_234_567],
  } satisfies Partial<FindingParts>
  const FILTER = { property: '$utmCampaign', source: AUTO, operator: EQUALS, value: name }

  it('leaves room for the reason', () => {
    const { text } = noteOf(LONG, [FILTER])
    expect(text.length).toBeLessThanOrEqual(430)
    expect(text).toContain('- UTM campaign')
  })

  it('costs rows in a language with longer words, and never the title', () => {
    i18n.setMessagesCompiler(message => compileMessage(message, text => text.repeat(3)))
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    onTestFinished(() => {
      i18n.setMessagesCompiler(compileMessage)
      i18n.loadAndActivate({ locale: 'en', messages: {} })
    })
    const lines = linesOf(noteOf(LONG))
    expect(lines.join('\n').length).toBeLessThanOrEqual(430)
    expect(lines[1]).toContain('1,234,567')
    expect(lines.length).toBeLessThan(6)
  })
})
