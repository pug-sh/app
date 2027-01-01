import { create, isFieldSet } from '@bufbuild/protobuf'
import { act, renderHook } from '@testing-library/react'
import { useSetAtom } from 'jotai'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { createEntry } from '@/hooks/use-event-filters'
import { ON_OR_AFTER, RETURN_BY_CAMPAIGN } from '@/test/retention-answers'
import {
  asksForValues,
  formDays,
  formMeasure,
  missingInSpend,
  parseSpecRetention,
  type RetentionOptions,
  retentionFields,
  spendFilters,
  spendProperty,
  useRetentionOptions,
} from './retention-options'

const { RETENTION, TRENDS } = InsightType
const { RETURN_ON_SPEND, PER_PERSON, CAME_BACK_ON_OR_AFTER } = RetentionMeasure

const rows = (retentionMeasure = RETURN_ON_SPEND) => [
  createEntry('sign_up'),
  createEntry('purchase', { retentionMeasure }),
]
const saved = create(InsightQuerySpecSchema, RETURN_BY_CAMPAIGN.spec)
const opened = parseSpecRetention(saved)
const written = (fields: ReturnType<typeof retentionFields>) =>
  create(InsightQuerySpecSchema, { insightType: RETENTION, ...fields })

describe('what a retention was spent on', () => {
  it('is written as it was saved', () => {
    const { retentionMeasure, retentionSpend } = written(retentionFields(RETENTION, rows(), opened, ['$utmCampaign']))
    expect(retentionMeasure).toBe(RETURN_ON_SPEND)
    expect(retentionSpend).toEqual(saved.retentionSpend)
  })

  it('keeps filters of its own', () => {
    const inGoogle = {
      property: 'source',
      source: PropertySource.CUSTOM,
      operator: FilterOperator.EQUALS,
      value: 'google',
    }
    const filtered = create(InsightQuerySpecSchema, {
      ...RETURN_BY_CAMPAIGN.spec,
      retentionSpend: { ...RETURN_BY_CAMPAIGN.spec.retentionSpend, event: { kind: 'ad_spend', filters: [inGoogle] } },
    })
    const fields = retentionFields(RETENTION, rows(), parseSpecRetention(filtered), ['$utmCampaign'])
    expect(written(fields).retentionSpend).toEqual(filtered.retentionSpend)
  })

  // The server refuses it with any other measure, and on any other chart.
  it('goes with the return on it alone', () => {
    expect(written(retentionFields(RETENTION, rows(PER_PERSON), opened, [])).retentionSpend).toBeUndefined()
    expect(written(retentionFields(RETENTION, [createEntry('sign_up')], opened, [])).retentionSpend).toBeUndefined()
    expect(retentionFields(TRENDS, rows(), opened, [])).toEqual({})
  })
})

// The server wants one for each breakdown, in their order.
describe('the property that stands for a breakdown in the event a sum is divided by', () => {
  const dividedBy = (kind: string): RetentionOptions => ({ ...parseSpecRetention(), spend: createEntry(kind) })
  const properties = (breakdowns: string[], options = dividedBy('ad_spend')) =>
    retentionFields(RETENTION, rows(), options, breakdowns).retentionSpend?.breakdownProperties

  it("is the one pug's own ad_spend has for a campaign's tags, and the same name for the rest", () => {
    expect(properties([])).toEqual([])
    expect(properties(['$country', '$utmCampaign', '$utmSource', '$utmMedium', '$utmTerm', '$utmContent'])).toEqual([
      '$country',
      'campaign',
      'source',
      'medium',
      'term',
      'content',
    ])
  })

  it("takes filters on a campaign's tags, and a plain name for the campaign alone", () => {
    const own = ['source', 'medium', 'campaign', 'term', 'content']
    const taken = (properties: string[]) => {
      const { UNSPECIFIED } = PropertySource
      const filters = properties.map(name => createFilter(name, UNSPECIFIED, FilterOperator.EQUALS, 'x'))
      return spendFilters(dividedBy('ad_spend'), filters).map(({ property }) => property)
    }
    expect(taken(['$utmSource', '$utmMedium', '$utmCampaign', '$utmTerm', '$utmContent'])).toEqual(own)
    // A plain `source` can be the button somebody pressed.
    expect(taken(own)).toEqual(['campaign'])
  })

  // What was spent has the campaign of a visit, and no page.
  it('takes the campaign that visits began with, and none of their pages', () => {
    const { CUSTOM, SESSION_ENTRY, SESSION_EXIT } = PropertySource
    const by = (property: string, source: PropertySource) => createFilter(property, source, FilterOperator.EQUALS, 'x')
    const filters = [by('$utmCampaign', SESSION_ENTRY), by('$pathname', SESSION_ENTRY), by('$pathname', SESSION_EXIT)]
    const taken = spendFilters(dividedBy('ad_spend'), filters)
    expect(taken.map(({ property, source }) => [property, source])).toEqual([['campaign', CUSTOM]])
  })

  // A project can send what it spends as any event.
  it.each<[string, string[], Record<string, string>]>([
    [
      'its plain names',
      ['cost', 'campaign', 'source'],
      { $utmCampaign: 'campaign', $utmSource: 'source', campaign: 'campaign' },
    ],
    [
      'the names in a link',
      ['cost', 'utm_campaign', 'utm_source'],
      { $utmCampaign: 'utm_campaign', $utmSource: 'utm_source', campaign: 'utm_campaign' },
    ],
    ['the same names first', ['$utmCampaign', 'campaign'], { $utmCampaign: '$utmCampaign', campaign: 'campaign' }],
    ["a plain source beside an ad network's campaigns", ['cost', 'campaign_name', 'source'], { $utmSource: 'source' }],
    // Then it can be the button somebody pressed.
    ['no plain source by itself', ['amount', 'source'], {}],
    ['no other property', ['cost', '$country', '$pathname'], {}],
  ])("takes filters on a campaign's tags in any other event by %s", (_, has, expected) => {
    const taken = (names: string[], has?: string[]) =>
      names.flatMap(name => {
        const filter = createFilter(name, PropertySource.UNSPECIFIED, FilterOperator.EQUALS, 'x')
        return spendFilters(dividedBy('marketing_cost'), [filter], has).map(({ property }) => [name, property])
      })
    const people = ['$utmCampaign', '$utmSource', 'campaign', 'source', '$country', '$pathname', 'method']
    expect(Object.fromEntries(taken(people, has))).toEqual(expected)
    expect(taken(people)).toEqual([])
  })

  // As a split has it.
  it.each(['ad_spend', 'marketing_cost'])(
    "takes filters on a project's own properties in %s by the same name",
    kind => {
      const divided = { ...parseSpecRetention(), spend: createEntry(kind, { aggregationProperty: 'cost' }) }
      const taken = (names: string[], has?: string[]) => {
        const { UNSPECIFIED } = PropertySource
        const filters = names.map(name => createFilter(name, UNSPECIFIED, FilterOperator.EQUALS, 'x'))
        return spendFilters(divided, filters, has).map(({ property }) => property)
      }
      const own = ['campaign_id', 'market']
      // What it adds up, a button somebody pressed, and what pug says of who sent an event and where.
      const others = ['cost', 'amount', 'clicks', 'currency', 'source', '$country', '$platform', '$pathname']
      expect(taken([...own, ...others], [...own, ...others])).toEqual(own)
      expect(taken(own, ['cost', 'campaign'])).toEqual([])
      expect(taken(own)).toEqual([])
    },
  )

  // Or a campaign's purchases are divided by none of its checkouts.
  it('has the same name in any other event', () => {
    const breakdowns = ['$country', '$utmCampaign', '$utmSource']
    expect(properties(breakdowns, dividedBy('checkout_started'))).toEqual(breakdowns)
  })

  it('is the chosen one, whatever its place', () => {
    const chosen = parseSpecRetention(
      create(InsightQuerySpecSchema, {
        breakdowns: [{ property: 'plan' }, { property: '$utmCampaign' }],
        retentionSpend: { event: { kind: 'ad_spend' }, breakdownProperties: ['tier', 'campaign_name'] },
      }),
    )
    expect(spendProperty(chosen, '$utmCampaign')).toBe('campaign_name')
    expect(properties(['$utmCampaign', '$utmSource', 'plan'], chosen)).toEqual(['campaign_name', 'source', 'tier'])
  })

  it('has the same name also where every object has something by it', () => {
    expect(properties(['constructor', 'toString'])).toEqual(['constructor', 'toString'])
  })
})

it('lacks the filters of the chart and of the first event once each, not those of the second', () => {
  const is = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })
  const spec = create(InsightQuerySpecSchema, {
    filterGroups: [{ filters: [is('$utmSource', 'google'), is('$utmCampaign', 'spring')] }],
    events: [
      { event: { kind: 'sign_up', filters: [is('$utmCampaign', 'spring'), is('campaign', 'spring')] } },
      { event: { kind: 'purchase', filters: [is('$utmMedium', 'cpc')] } },
    ],
    retentionSpend: { event: { kind: 'ad_spend' } },
  })
  const { names, filters } = missingInSpend(spec)
  expect(names).toEqual(['$utmSource', '$utmCampaign', 'campaign'])
  expect(filters.map(({ property, source }) => [property, source])).toEqual([
    ['source', PropertySource.CUSTOM],
    ['campaign', PropertySource.CUSTOM],
  ])
})

// An ad brought the visit, and the spend has the same tag.
it('takes the source that visits began with', () => {
  const spec = create(InsightQuerySpecSchema, { retentionSpend: { event: { kind: 'ad_spend' } } })
  const google = createFilter('$utmSource', PropertySource.SESSION_ENTRY, FilterOperator.EQUALS, 'google')
  const source = createFilter('source', PropertySource.CUSTOM, FilterOperator.EQUALS, 'google')
  expect(spendFilters(parseSpecRetention(spec), [google])).toEqual([source])
})

// Another event has other properties, and a filter of the same one has the same.
it('drops the names of the breakdowns with the event that has them', () => {
  const chosen = { ...opened, spendProperties: { $utmCampaign: 'campaign_name' } }
  const { result } = renderHook(() => {
    const { options, spendAtom } = useRetentionOptions(chosen)
    return { options, setSpend: useSetAtom(spendAtom) }
  })
  act(() => result.current.setSpend(([spend]) => [{ ...spend, aggregationProperty: 'cost' }]))
  expect(result.current.options).toMatchObject({
    spend: { kind: 'ad_spend', aggregationProperty: 'cost' },
    spendProperties: chosen.spendProperties,
  })
  act(() => result.current.setSpend(([spend]) => [{ ...spend, kind: 'ads_bill' }]))
  expect(result.current.options.spend.kind).toBe('ads_bill')
  expect(result.current.options.spendProperties).toEqual({})
})

describe('who came back then or later', () => {
  const later = parseSpecRetention(create(InsightQuerySpecSchema, ON_OR_AFTER.spec))
  const [first, second] = [createEntry('sign_up'), createEntry('app_open')]

  it('is asked with one event as with two', () => {
    for (const entries of [[first], [first, second]]) {
      expect(written(retentionFields(RETENTION, entries, later, [])).retentionMeasure).toBe(CAME_BACK_ON_OR_AFTER)
    }
    expect(retentionFields(TRENDS, [first], later, [])).toEqual({})
  })

  it('gives way to a row that adds up', () => {
    expect(formMeasure(rows(PER_PERSON), later)).toBe(PER_PERSON)
    expect(formMeasure([first, second], parseSpecRetention())).toBeUndefined()
  })
})

// The chart's filters then look at the first event alone, so the list of their properties does too.
it('says ahead whether the answer has values', () => {
  const plain = parseSpecRetention()
  const both = [createEntry('sign_up'), createEntry('app_open')]
  expect(asksForValues(RETENTION, both, plain)).toBe(false)
  expect(asksForValues(RETENTION, both, { ...plain, onOrAfter: true })).toBe(true)
  expect(asksForValues(RETENTION, rows(PER_PERSON), plain)).toBe(true)
  expect(asksForValues(RETENTION, both, { ...plain, rollingDays: true })).toBe(true)
  expect(asksForValues(RETENTION, both, { ...plain, dayRanges: [{ firstDay: 1, lastDay: 3 }] })).toBe(true)
  expect(asksForValues(TRENDS, both, { ...plain, onOrAfter: true, rollingDays: true })).toBe(false)
})

describe('24-hour days and ranges of days', () => {
  const plain = parseSpecRetention()
  const dayRanges = [
    { firstDay: 4, lastDay: 7 },
    { firstDay: 1, lastDay: 3 },
  ]
  const both = { ...plain, rollingDays: true, dayRanges }
  const asked = (entries: ReturnType<typeof rows>, options: RetentionOptions = both) =>
    written(retentionFields(RETENTION, entries, options, []))

  it('go with every measure, the ranges in the order the server takes', () => {
    for (const entries of [rows(), rows(PER_PERSON), [createEntry('sign_up')]]) {
      expect(asked(entries)).toMatchObject({ retentionRollingDays: true, retentionDayRanges: dayRanges.toReversed() })
    }
  })

  it('are left out where nobody chose', () => {
    expect(isFieldSet(asked(rows(), plain), InsightQuerySpecSchema.field.retentionRollingDays)).toBe(false)
    expect(asked(rows(), plain).retentionDayRanges).toEqual([])
  })

  // A range has an end, which "or later" hasn't, and the server refuses the two together.
  it('leave the ranges out while who came back later counts, and have them again for the next measure', () => {
    const later = { ...both, onOrAfter: true }
    const alone = [createEntry('sign_up')]
    expect(asked(alone, later)).toMatchObject({ retentionRollingDays: true, retentionDayRanges: [] })
    expect(formDays(alone, later)).toEqual({ rollingDays: true, dayRanges: [] })
    expect(formDays(rows(PER_PERSON), later)).toEqual({ rollingDays: true, dayRanges })
  })
})

describe('who starts', () => {
  it('is kept for every measure, and left out where nobody chose', () => {
    const { FIRST_EVER } = RetentionJoin
    const ever = parseSpecRetention(create(InsightQuerySpecSchema, { retentionJoin: FIRST_EVER }))
    for (const entries of [rows(), rows(PER_PERSON), [createEntry('sign_up')]]) {
      expect(written(retentionFields(RETENTION, entries, ever, [])).retentionJoin).toBe(FIRST_EVER)
    }
    const plain = written(retentionFields(RETENTION, rows(), parseSpecRetention(), []))
    expect(isFieldSet(plain, InsightQuerySpecSchema.field.retentionJoin)).toBe(false)
  })
})
