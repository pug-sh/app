import { create } from '@bufbuild/protobuf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  UserFlowNode_Role,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import type { SortDirection } from '@/components/event-filters/sort-options'
import { refreshTimeRange } from '@/lib/date-presets'
import type { FunnelPeople } from '@/lib/funnel-people'
import { createFormula } from '@/pages/routegen/insights/formula-state'
import { DEFAULT_MAP } from '@/pages/routegen/insights/map'
import { parseSpecRetention, spendProperty } from '@/pages/routegen/insights/retention-options'
import { DEFAULT_TOP_K } from '@/pages/routegen/insights/top-k'
import { DEFAULT_USER_FLOW_CONFIG } from '@/pages/routegen/insights/user-flow'
import type { ProfileSort, ProfileSortColumn } from '@/pages/routegen/profiles/_sort'
import { speakTestLanguage, wide } from '@/test/test-language'
import { createEntry } from './use-event-filters'
import {
  filterQuerySearch,
  pageSearch,
  readFilterQueryParams,
  readIncludeBotsParam,
  readTimeGranularityQueryParams,
  writeFilterQueryParams,
  writeIncludeBotsParam,
  writeTimeGranularityQueryParams,
} from './use-filter-query-params'

const CHECKOUT = create(InsightQuerySpecSchema, {
  insightType: InsightType.FUNNEL,
  events: ['added_to_cart', 'order_paid'].map(kind => ({ event: { kind } })),
})

// Switching the node kind to Property opens the picker before anything is selected, and that
// half-configured state is written straight to the URL. Restoring used to run the *runnable*
// schema over it, fail, and fall back to defaults, so a reload silently discarded the scope
// event and its filters, and said nothing.
describe('user-flow config restore', () => {
  const scopeFilter = {
    property: '$os',
    source: PropertySource.AUTO,
    operator: FilterOperator.EQUALS,
    kind: 'single',
    value: 'mac',
  }
  const search = (config: unknown) => `?it=5&uf=${encodeURIComponent(JSON.stringify(config))}`

  it('keeps the scope and filters of a config that is not runnable yet', () => {
    const { userFlowConfig, parseWarning } = readFilterQueryParams(
      search({
        nodeKind: UserFlowQuery_NodeKind.PROPERTY,
        nodeProperty: '',
        groupBy: UserFlowQuery_GroupBy.SESSION,
        scope: { kind: 'page_view', filters: [scopeFilter] },
      }),
    )

    expect(userFlowConfig.nodeKind).toBe(UserFlowQuery_NodeKind.PROPERTY)
    expect(userFlowConfig.scope.kind).toBe('page_view')
    expect(userFlowConfig.scope.filters).toHaveLength(1)
    expect(parseWarning).toBeNull()
  })

  it('normalizes enums the URL should never have carried', () => {
    const { userFlowConfig } = readFilterQueryParams(
      search({
        nodeKind: UserFlowQuery_NodeKind.UNSPECIFIED,
        nodeProperty: '',
        groupBy: UserFlowQuery_GroupBy.UNSPECIFIED,
        scope: { kind: '  page_view  ', filters: [] },
      }),
    )

    expect(userFlowConfig.nodeKind).toBe(UserFlowQuery_NodeKind.EVENT_KIND)
    expect(userFlowConfig.groupBy).toBe(UserFlowQuery_GroupBy.SESSION)
    expect(userFlowConfig.scope.kind).toBe('page_view')
  })

  it('rejects a filter whose payload does not match its kind, and says so', () => {
    // `multi` with no `values` reached toProtoFilters and produced a filter message with an
    // undefined field: a query that is quietly wrong rather than refused.
    const { userFlowConfig, parseWarning } = readFilterQueryParams(
      search({
        nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
        nodeProperty: '',
        groupBy: UserFlowQuery_GroupBy.SESSION,
        scope: { kind: 'page_view', filters: [{ ...scopeFilter, kind: 'multi', value: undefined }] },
      }),
    )

    expect(userFlowConfig.scope.kind).toBe('')
    expect(parseWarning).toContain('user flow')
  })
})

describe('formulas in a link', () => {
  const read = (formulas: unknown) => readFilterQueryParams(`?fm=${encodeURIComponent(JSON.stringify(formulas))}`)

  it("drops a formula past the proto's limits, keeps at most ten, and says so", () => {
    const long = read([{ expression: 'A'.repeat(201) }, { expression: 'B / A', name: 'Rate' }])
    expect(long.formulas.map(formula => formula.expression)).toEqual(['B / A'])
    expect(long.parseWarning).toContain('formulas')

    const many = read(Array.from({ length: 12 }, () => ({ expression: 'A' })))
    expect(many.formulas).toHaveLength(10)
    expect(many.parseWarning).toContain('formulas')
  })

  it('moves letters up past a dropped row and keeps the letter of Any event in Trends', () => {
    const ef = [
      { kind: 'visit', filters: [] },
      { kind: '', filters: [] },
      { kind: 'signup' },
      { kind: 'purchase', filters: [] },
    ]
    const search = new URLSearchParams({ ef: JSON.stringify(ef), fm: JSON.stringify([{ expression: 'C / A' }]) })
    const restored = readFilterQueryParams(`?${search}`)
    expect(restored.eventFilters.map(entry => entry.kind)).toEqual(['visit', 'purchase'])
    expect(restored.formulas.map(formula => formula.expression)).toEqual(['B / A'])

    search.set('fm', JSON.stringify([{ expression: 'B / A' }]))
    expect(readFilterQueryParams(`?${search}`).formulas.map(formula => formula.expression)).toEqual(['? / A'])

    search.set('it', String(InsightType.TRENDS))
    search.set('fm', JSON.stringify([{ expression: 'D / B' }]))
    const trends = readFilterQueryParams(`?${search}`)
    expect(trends.eventFilters.map(entry => entry.kind)).toEqual(['visit', '', 'purchase'])
    expect(trends.formulas.map(formula => formula.expression)).toEqual(['C / B'])
  })

  it('hides no event without a formula', () => {
    const hidden = { ...createEntry('visit'), hidden: true }
    const without = filterQuerySearch(new URL(window.location.origin), { eventFilters: [hidden], propFilters: [] })
    expect(new URLSearchParams(without).get('ef')).not.toContain('hidden')
    const withFormula = filterQuerySearch(new URL(window.location.origin), {
      eventFilters: [hidden],
      propFilters: [],
      formulas: [{ expression: 'A', name: '' }],
    })
    expect(new URLSearchParams(withFormula).get('ef')).toContain('"hidden":true')
  })
})

it('keeps a line for each kind of any event through its address, which has one line without that', () => {
  const eventFilters = [createEntry('', { perKind: true }), createEntry('')]
  const search = filterQuerySearch(new URL(window.location.origin), {
    eventFilters,
    propFilters: [],
    insightType: InsightType.TRENDS,
  })
  expect(readFilterQueryParams(search).eventFilters.map(({ perKind }) => perKind)).toEqual([true, undefined])
})

describe('an event that retention adds up', () => {
  const { PER_PERSON, PER_CONVERTED_PERSON, TOTAL } = RetentionMeasure
  const searchOf = (insightType: InsightType, retentionMeasure = TOTAL) =>
    filterQuerySearch(new URL(window.location.origin), {
      eventFilters: [createEntry('signup'), createEntry('purchase', { retentionMeasure })],
      propFilters: [],
      insightType,
    })

  it.each([PER_PERSON, PER_CONVERTED_PERSON, TOTAL])('comes back from its address, for measure %i', measure => {
    const restored = readFilterQueryParams(searchOf(InsightType.RETENTION, measure)).eventFilters
    expect(restored.map(({ kind, retentionMeasure }) => [kind, retentionMeasure])).toEqual([
      ['signup', undefined],
      ['purchase', measure],
    ])
  })

  it('is any other event in that of another chart', () => {
    expect(searchOf(InsightType.TRENDS)).not.toContain('retentionMeasure')
  })

  // Every other chart loses such a row, and says so.
  it('keeps the place of the one before it, which has yet to be picked', () => {
    const read = (retentionMeasure?: unknown) => {
      const rows = [
        { kind: '', filters: [] },
        { kind: 'purchase', filters: [], retentionMeasure },
      ]
      const params = new URLSearchParams({ it: String(InsightType.RETENTION), ef: JSON.stringify(rows) })
      const { eventFilters: restored, parseWarning } = readFilterQueryParams(`?${params}`)
      return { kinds: restored.map(({ kind }) => kind), warns: parseWarning !== null }
    }
    expect(read(PER_PERSON)).toEqual({ kinds: ['', 'purchase'], warns: false })
    // Of these the second is an option of the chart, and no row's.
    for (const none of [undefined, RetentionMeasure.CAME_BACK_ON_OR_AFTER, RetentionMeasure.CAME_BACK, 99, '2']) {
      expect(read(none)).toEqual({ kinds: ['purchase'], warns: true })
    }
  })

  // An assistant can save an event that is only a filter.
  it('keeps events selected by a filter alone in Retention and Trends', () => {
    const onlyPro = createEntry('', {
      filters: [
        {
          kind: 'single',
          property: 'plan',
          source: PropertySource.CUSTOM,
          operator: FilterOperator.EQUALS,
          value: 'pro',
        },
      ],
    })
    const read = (insightType: InsightType, retentionMeasure?: RetentionMeasure) => {
      const eventFilters = [onlyPro, createEntry('purchase', { retentionMeasure })]
      const search = filterQuerySearch(new URL(window.location.origin), { eventFilters, propFilters: [], insightType })
      const { eventFilters: restored, parseWarning } = readFilterQueryParams(search)
      return { rows: restored.map(({ kind, filters }) => [kind, filters.length]), warns: parseWarning !== null }
    }
    const both = [
      ['', 1],
      ['purchase', 0],
    ]
    expect(read(InsightType.RETENTION)).toEqual({ rows: both, warns: false })
    expect(read(InsightType.RETENTION, PER_PERSON)).toEqual({ rows: both, warns: false })
    expect(read(InsightType.TRENDS)).toEqual({ rows: both, warns: false })
    expect(read(InsightType.FUNNEL)).toEqual({ rows: [both[1]], warns: true })
  })
})

describe('the options of a retention', () => {
  const { RETURN_ON_SPEND, PER_PERSON } = RetentionMeasure
  const { FIRST_EVER } = RetentionJoin
  const inGoogle = createFilter('source', PropertySource.CUSTOM, FilterOperator.EQUALS, 'google')
  const spend = createEntry('ad_spend', { filters: [inGoogle], aggregationProperty: 'amount' })
  // In the order somebody typed them, and not the server's.
  const days = {
    rollingDays: true,
    dayRanges: [
      { firstDay: 4, lastDay: 7 },
      { firstDay: 1, lastDay: 3 },
    ],
  }
  const options = { ...parseSpecRetention(), ...days, spend, spendProperties: { $utmTerm: 'word' }, join: FIRST_EVER }
  const searchOf = (retentionMeasure = RETURN_ON_SPEND, insightType = InsightType.RETENTION) =>
    filterQuerySearch(new URL(window.location.origin), {
      eventFilters: [createEntry('page_view'), createEntry('purchase', { retentionMeasure })],
      propFilters: [],
      insightType,
      breakdowns: ['$utmCampaign', '$utmTerm'],
      retention: options,
    })
  const told = (search: string) => {
    const { retention, eventFilters, parseWarning } = readFilterQueryParams(search)
    const { kind, filters, aggregationProperty } = retention.spend
    return {
      measure: eventFilters.at(-1)?.retentionMeasure,
      spend: [kind, filters.length, aggregationProperty],
      pairs: ['$utmCampaign', '$utmTerm'].map(breakdown => spendProperty(retention, breakdown)),
      join: retention.join,
      onOrAfter: retention.onOrAfter,
      days: { rollingDays: retention.rollingDays, dayRanges: retention.dayRanges },
      parseWarning,
    }
  }
  const nothing = {
    spend: ['', 0, undefined],
    pairs: ['$utmCampaign', '$utmTerm'],
    join: RetentionJoin.UNSPECIFIED,
    onOrAfter: false,
    days: { rollingDays: false, dayRanges: [] },
  }

  it('come back from its address', () => {
    expect(told(searchOf())).toEqual({
      measure: RETURN_ON_SPEND,
      spend: ['ad_spend', 1, 'amount'],
      pairs: ['campaign', 'word'],
      join: FIRST_EVER,
      onOrAfter: false,
      days,
      parseWarning: null,
    })
  })

  it('say that who came back later counts too, which a row that adds up knows nothing of', () => {
    const later = (...rows: ReturnType<typeof createEntry>[]) =>
      told(
        filterQuerySearch(new URL(window.location.origin), {
          eventFilters: rows,
          propFilters: [],
          insightType: InsightType.RETENTION,
          retention: { ...parseSpecRetention(), ...days, onOrAfter: true },
        }),
      )
    // A range has an end, so none goes with that.
    const chosen = { onOrAfter: true, days: { rollingDays: true, dayRanges: [] } }
    expect(later(createEntry('signup'))).toEqual({ ...nothing, ...chosen, parseWarning: null })
    expect(later(createEntry('signup'), createEntry('app_open'))).toMatchObject(chosen)
    const summed = createEntry('purchase', { retentionMeasure: PER_PERSON })
    expect(later(createEntry('signup'), summed)).toMatchObject({ onOrAfter: false, days })
  })

  it('leave the spend out where nothing is divided by it', () => {
    expect(told(searchOf(PER_PERSON))).toEqual({
      ...nothing,
      measure: PER_PERSON,
      join: FIRST_EVER,
      days,
      parseWarning: null,
    })
  })

  it('are in the address of no other chart, nor while none is chosen', () => {
    expect(searchOf(RETURN_ON_SPEND, InsightType.TRENDS)).not.toContain('rt=')
    const plain = filterQuerySearch(new URL(window.location.origin), {
      eventFilters: [createEntry('signup')],
      propFilters: [],
      insightType: InsightType.RETENTION,
      retention: parseSpecRetention(),
    })
    expect(plain).not.toContain('rt=')
  })

  it.each([
    'nonsense',
    '[]',
    '{"join":9}',
    '{"onOrAfter":1}',
    '{"rollingDays":1}',
    '{"dayRanges":[[3,1]]}',
    '{"spend":{"kind":"ad_spend"}}',
    '{"spendProperties":{"$utmCampaign":3}}',
    '{"spendProperties":["campaign"]}',
  ])('are said to be lost where the address has %s', rt => {
    const search = `?${new URLSearchParams({ it: String(InsightType.RETENTION), rt })}`
    expect(told(search)).toEqual({ ...nothing, parseWarning: 'Could not restore retention options from URL' })
  })
})

describe('the property that a funnel counts once per', () => {
  const { FUNNEL, TRENDS } = InsightType
  const read = (insightType: InsightType, fp: string) => {
    const search = new URLSearchParams({ it: String(insightType), fp })
    const { sameProperties, parseWarning } = readFilterQueryParams(`?${search}`)
    return { sameProperties, parseWarning }
  }
  const written = (insightType: InsightType, sameProperties: string[]) => {
    const url = new URL('/insights?fp=before', window.location.origin)
    const search = filterQuerySearch(url, { eventFilters: [], propFilters: [], insightType, sameProperties })
    return new URLSearchParams(search).get('fp')
  }

  it('comes back from its address', () => {
    for (const property of ['attempt_id', '$pathname', 'order.id-2']) {
      expect(written(FUNNEL, [property])).toBe(property)
      expect(read(FUNNEL, property)).toEqual({ sameProperties: [property], parseWarning: null })
    }
  })

  it('is in no address of a funnel by person, nor of another chart', () => {
    expect(written(FUNNEL, [])).toBeNull()
    expect(written(TRENDS, ['attempt_id'])).toBeNull()
    expect(read(TRENDS, 'attempt_id')).toEqual({ sameProperties: [], parseWarning: null })
  })

  it('is left out, and said to be, where no query takes it', () => {
    for (const wrong of ['', 'attempt id', 'attempt_id,level', 'a'.repeat(1025)]) {
      expect(read(FUNNEL, wrong)).toEqual({
        sameProperties: [],
        parseWarning: 'Could not restore Count once per from URL',
      })
    }
  })
})

describe('a funnel over time', () => {
  const { FUNNEL, TRENDS } = InsightType
  const read = (search: string) => readFilterQueryParams(search).includePoints
  const written = (insightType: InsightType, includePoints: boolean, before = '') => {
    const url = new URL(`/insights?${before}`, window.location.origin)
    return filterQuerySearch(url, { eventFilters: [], propFilters: [], insightType, includePoints })
  }

  it('comes back from its address', () => {
    expect(read(written(FUNNEL, true))).toBe(true)
    expect(read(written(FUNNEL, false))).toBe(false)
  })

  it('leaves the address with its view, and is in none of another chart', () => {
    expect(new URLSearchParams(written(FUNNEL, false, 'fo=1')).has('fo')).toBe(false)
    expect(new URLSearchParams(written(TRENDS, true, 'fo=1')).has('fo')).toBe(false)
    expect(read(`?it=${TRENDS}&fo=1`)).toBe(false)
  })
})

describe('the step that a funnel is split by', () => {
  const { FUNNEL, TRENDS } = InsightType
  const kinds = ['visit', 'cart', 'payment', 'order']
  const eventFilters = kinds.map(kind => createEntry(kind))
  const written = (insightType: InsightType, breakdownStep: number | undefined, breakdowns = ['method']) => {
    const url = new URL('/insights?bs=before', window.location.origin)
    return filterQuerySearch(url, { eventFilters, propFilters: [], insightType, breakdowns, breakdownStep })
  }
  const read = (search: string) => {
    const { breakdownStep, parseWarning } = readFilterQueryParams(search)
    return { breakdownStep, parseWarning }
  }
  const changed = (value: string) => written(FUNNEL, 3).replace('bs=3', `bs=${value}`)

  // The last one too: the page says why it has no chart.
  it.each([2, 3, 4])('comes back from its address as step %i', step => {
    expect(read(written(FUNNEL, step))).toEqual({ breakdownStep: step, parseWarning: null })
  })

  it.each<[string, string]>([
    ['a funnel by step 1', written(FUNNEL, undefined)],
    ['another chart', written(TRENDS, 3)],
    ['a funnel without a split', written(FUNNEL, 3, [])],
  ])('is in no address of %s', (_, search) => {
    expect(new URLSearchParams(search).has('bs')).toBe(false)
    expect(read(search)).toEqual({ breakdownStep: undefined, parseWarning: null })
  })

  it.each(['', '0', '5', '-1', '2.0', 'three'])('is left out, and said to be, where the address has "%s"', value => {
    expect(read(changed(value))).toEqual({
      breakdownStep: undefined,
      parseWarning: 'Could not restore breakdown step from URL',
    })
  })
})

describe("a funnel's people in an address", () => {
  const url = () => new URL('/profiles?fn=before&utm_source=mail', window.location.origin)

  it('come back as they were, beside the filters on top', () => {
    const funnelPeople: FunnelPeople = { spec: CHECKOUT, side: 'before', step: 2 }
    const propFilters = [createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')]
    const read = readFilterQueryParams(filterQuerySearch(url(), { eventFilters: [], propFilters, funnelPeople }))
    expect(read).toMatchObject({ funnelPeople, propFilters, parseWarning: null })
  })

  it('are in none of a list about something else', () => {
    const search = filterQuerySearch(url(), { eventFilters: [], propFilters: [] })
    expect(search).toBe('?utm_source=mail')
    expect(readFilterQueryParams(search).funnelPeople).toBeUndefined()
  })

  it('are left out, and said to be, where the address was cut short', () => {
    const { funnelPeople, parseWarning } = readFilterQueryParams('?fn=%7B%22side%22%3A%22before')
    expect(funnelPeople).toBeUndefined()
    expect(parseWarning).toBe('Could not restore funnel from URL')
  })
})

describe('filterQuerySearch', () => {
  it("has a page's state beside the params of others, and leaves the url as it was", () => {
    const url = new URL('/insights?bots=1&it=2&bd=%5B%22plan%22%5D', window.location.origin)

    const search = filterQuerySearch(url, { eventFilters: [], propFilters: [], insightType: InsightType.TRENDS })

    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ bots: '1', it: String(InsightType.TRENDS) })
    expect(url.search).toBe('?bots=1&it=2&bd=%5B%22plan%22%5D')
  })

  it('keeps whether a filter goes by where a visit began or ended', () => {
    const { AUTO, SESSION_ENTRY, SESSION_EXIT } = PropertySource
    const sources = [AUTO, SESSION_ENTRY, SESSION_EXIT]
    const propFilters = sources.map(source => createFilter('$pathname', source, FilterOperator.EQUALS, '/search'))
    const search = filterQuerySearch(new URL('/insights', window.location.origin), { eventFilters: [], propFilters })
    expect(readFilterQueryParams(search).propFilters.map(({ source }) => source)).toEqual(sources)
  })
})

// Profiles alone can ask who did anything at all, and its box is the one that shows such an entry.
describe('an event without a name in an address', () => {
  const search = `?${new URLSearchParams({ ef: '[{"kind":"","filters":[],"aggregation":4,"aggregationProperty":"amount"}]' })}`

  it('is read as any event where the page asks for it', () => {
    const { eventFilters, parseWarning } = readFilterQueryParams(search, { anyEvent: true })
    expect(eventFilters).toMatchObject([{ kind: '', filters: [], aggregation: 4, aggregationProperty: 'amount' }])
    expect(parseWarning).toBeNull()
  })

  it('is lost, and said to be, everywhere else', () => {
    const { eventFilters, parseWarning } = readFilterQueryParams(search)
    expect(eventFilters).toEqual([])
    expect(parseWarning).toBe('Could not restore event filters from URL')
  })
})

describe('pageSearch', () => {
  const AFTER_SIGNUP = { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, after: { kind: 'signup' } }
  const SIGNED_UP = {
    spec: create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW, userFlow: AFTER_SIGNUP }),
    node: { depth: 0, label: 'signup', role: UserFlowNode_Role.PICKED },
  }

  it("has every param of a page's own, and none of others", () => {
    const own = new URL('/insights?bots=1', window.location.origin)
    own.search = filterQuerySearch(own, {
      eventFilters: [createEntry('page_view')],
      propFilters: [
        { property: '$os', source: PropertySource.AUTO, operator: FilterOperator.EQUALS, kind: 'single', value: 'mac' },
      ],
      formulas: [createFormula('A * 2')],
      insightType: InsightType.USER_FLOW,
      granularity: Granularity.DAY,
      timeRange: { from: new Date(0), to: new Date(1) },
      exactStart: true,
      breakdowns: ['plan'],
      breakdownLimit: 10,
      nestBreakdowns: true,
      includeUsualRange: true,
      userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
      topK: DEFAULT_TOP_K,
      map: DEFAULT_MAP,
      pathPeople: SIGNED_UP,
      includeCookieless: true,
      funnelPeople: { spec: CHECKOUT, side: 'before', step: 2 },
      profileSort: { key: { kind: 'column', column: 'views' }, direction: 'asc' },
      eventSort: { key: { kind: 'column', column: 'event' }, direction: 'asc' },
    })
    const every = 'bd bl bots cookieless ef es fm fn gr it mp nb pf pn sort tf tk tt uf ur xf'
    expect([...own.searchParams.keys()].sort().join(' ')).toBe(every)

    const shared = new URL(own)
    shared.searchParams.set('utm_source', 'mail')
    shared.searchParams.set('note', 'n1')
    expect(pageSearch(shared.href)).toBe(own.search)
  })

  it('has how its chart is drawn', () => {
    const own = '?it=1&vw=area&vo=%7B%22prefix%22%3A%22%24%22%7D&fv=timing&fl=box&tl=1'
    expect(pageSearch(`${window.location.origin}/insights${own}&utm_source=mail`)).toBe(own)
  })
})

it.each([true, false])('keeps whether a chart has its usual range: %s', includeUsualRange => {
  const origin = new URL('/insights', window.location.origin)
  const search = filterQuerySearch(origin, { eventFilters: [], propFilters: [], includeUsualRange })
  expect(readFilterQueryParams(search)).toMatchObject({ includeUsualRange, parseWarning: null })
})

it('says so when it cannot read whom a flow counts', () => {
  const { pathPeople, parseWarning } = readFilterQueryParams('?pn=notjson')
  expect(pathPeople).toBeUndefined()
  expect(parseWarning).toBe('Could not restore user flow from URL')
  expect(readFilterQueryParams('?pn=')).toMatchObject({ pathPeople: undefined, parseWarning: null })
})

describe('an address that the browser refuses', () => {
  const refuse = (name: string) =>
    vi.spyOn(window.history, 'replaceState').mockImplementationOnce(() => {
      throw new DOMException('Attempt to use history.replaceState() more than 100 times per 10 seconds', name)
    })
  const write = () => writeFilterQueryParams([], [], { insightType: InsightType.FUNNEL })

  beforeEach(() => window.history.replaceState(null, '', '/insights?it=1'))
  afterEach(() => vi.restoreAllMocks())

  // A key held down in a field is enough in Safari, and an error there would take the whole page with it.
  it('waits for the next change', () => {
    refuse('SecurityError')
    write()
    expect(window.location.search).toBe('?it=1')
    write()
    expect(window.location.search).toBe('?it=3')
  })

  it('hides no other error', () => {
    refuse('DataCloneError')
    expect(write).toThrow()
  })
})

describe('how many values of a split an address keeps', () => {
  const written = (breakdownLimit?: number, breakdowns = ['plan']) =>
    filterQuerySearch(new URL('/insights', window.location.origin), {
      eventFilters: [],
      propFilters: [],
      breakdowns,
      breakdownLimit,
    })
  const read = (search: string) => {
    const { breakdownLimit, parseWarning } = readFilterQueryParams(search)
    expect(parseWarning).toBeNull()
    return breakdownLimit
  }

  it.each([1, 10, 100])('is still %i after a reload', limit => {
    expect(read(written(limit))).toBe(limit)
  })

  it("is the page's own, and not written, unless a chart has another", () => {
    expect(written(25) + written()).not.toContain('bl=')
    expect(read(written())).toBe(25)
  })

  it('is not written without a split', () => {
    expect(written(10, [])).not.toContain('bl=')
  })

  it.each(['0', '101', '2.5', '-3', 'ten', ''])("is the page's own where the address says %j", limit => {
    expect(read(`?bd=["plan"]&bl=${limit}`)).toBe(25)
  })
})

it('reads the exact start of a chart only from an address that asks for it', () => {
  const search = filterQuerySearch(new URL('/insights', window.location.origin), {
    eventFilters: [],
    propFilters: [],
    exactStart: true,
  })
  expect(['', '?xf=0', search].map(address => readFilterQueryParams(address).exactStart)).toEqual([false, false, true])
})

describe('the dates in an address', () => {
  const rangeOf = (search: string) => readTimeGranularityQueryParams(search).timeRange

  it('are read up to the last one there is', () => {
    expect(rangeOf('?tf=0&tt=8640000000000000')).toEqual({ from: new Date(0), to: new Date(8_640_000_000_000_000) })
  })

  // 1e20 is a number like any other, but no date.
  it.each(['?tf=1e20&tt=1e20', '?tf=0&tt=1e20', '?tf=-1e20&tt=0', '?tf=2&tt=1', '?tf=1', ''])(
    'are no range: %j',
    search => {
      expect(rangeOf(search)).toBeUndefined()
    },
  )
})

// The address has only its two times. The tab was left at six in the evening, and reloads at nine the next morning.
// Nothing here reloads: an entry of the browser's history keeps its state across that.
describe("a period's name, which the address doesn't have", () => {
  const named = (label: string) => refreshTimeRange({ from: new Date(0), to: new Date(0), label })
  const label = () => readTimeGranularityQueryParams().timeRange?.label
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 5, 14, 18))
  })
  afterEach(() => {
    vi.useRealTimers()
    window.history.replaceState(null, '', '/')
  })

  it.each([
    ['a chart', () => writeFilterQueryParams([], [], { timeRange: named('Last 7 days') })],
    ['a dashboard', () => writeTimeGranularityQueryParams({ timeRange: named('Last 7 days') })],
  ])('is kept with the page of %s, and the period goes on with the clock', (_, write) => {
    write()
    vi.setSystemTime(new Date(2026, 5, 15, 9))
    const { timeRange } = readTimeGranularityQueryParams()
    expect(timeRange).toEqual({ from: new Date(2026, 5, 8), to: new Date(2026, 5, 15, 9), label: 'Last 7 days' })
  })

  // One that somebody sent the day before means that day.
  it('is not given to a link with the same two times', () => {
    const picked = named('Yesterday')
    writeTimeGranularityQueryParams({ timeRange: picked })
    window.history.pushState(null, '', window.location.href)
    expect(readTimeGranularityQueryParams().timeRange).toEqual({ from: picked?.from, to: picked?.to })
  })

  it('is not given to another address that is read here', () => {
    writeTimeGranularityQueryParams({ timeRange: named('Last 7 days') })
    expect(readTimeGranularityQueryParams('?tf=1&tt=2').timeRange).toEqual({ from: new Date(1), to: new Date(2) })
  })

  it('counts only for the two times it was kept with', () => {
    writeTimeGranularityQueryParams({ timeRange: named('Last 7 days') })
    window.history.replaceState(window.history.state, '', '?tf=1&tt=2')
    expect(readTimeGranularityQueryParams().timeRange).toEqual({ from: new Date(1), to: new Date(2) })
  })

  it('goes once another period is picked, also one with the same two times', () => {
    const yesterday = named('Yesterday')
    writeTimeGranularityQueryParams({ timeRange: yesterday })
    expect(label()).toBe('Yesterday')
    writeTimeGranularityQueryParams({ timeRange: yesterday && { from: yesterday.from, to: yesterday.to } })
    expect(label()).toBeUndefined()
  })

  it('stays beside what else the page keeps, and as another part of the address changes', () => {
    window.history.replaceState({ openedChart: 1 }, '')
    writeTimeGranularityQueryParams({ timeRange: named('Last 7 days') })
    expect(window.history.state).toMatchObject({ openedChart: 1 })
    writeIncludeBotsParam(true)
    expect(label()).toBe('Last 7 days')
  })

  it('is left out by a version that has no such period', () => {
    const picked = { from: new Date(2026, 5, 1), to: new Date(2026, 5, 9), label: 'Last 8 days' }
    writeTimeGranularityQueryParams({ timeRange: picked })
    expect(readTimeGranularityQueryParams().timeRange).toEqual({ from: picked.from, to: picked.to })
  })

  // Hours for up to 14 days.
  it('comes with a granularity that the server takes for the period as it is now', () => {
    writeTimeGranularityQueryParams({ timeRange: named('This month'), granularity: Granularity.HOUR })
    expect(readTimeGranularityQueryParams().granularity).toBe(Granularity.HOUR)
    vi.setSystemTime(new Date(2026, 5, 15, 9))
    expect(readTimeGranularityQueryParams().granularity).toBe(Granularity.DAY)
  })
})

// Only `1` opts in. A "generalisation" to `!== '0'` would flip every link that omits the param,
// which is every default-view link, since the writer only emits the opt-in.
describe('readIncludeBotsParam', () => {
  it.each([
    ['?bots=1', true],
    ['', false],
    ['?bots=0', false],
    ['?bots=true', false],
  ])('reads %s as %s', (search, expected) => {
    expect(readIncludeBotsParam(search)).toBe(expected)
  })
})

// The profiles list's sort rides with its filters: read and written by the same two functions, and
// reported in the same warning when a link carries one the page can't use.
describe('profile sort param', () => {
  const sortInUrl = () => new URLSearchParams(window.location.search).get('sort')
  const read = (raw: string) => readFilterQueryParams(`?${new URLSearchParams({ sort: raw })}`)
  const column = (name: ProfileSortColumn, direction: SortDirection): ProfileSort => ({
    key: { kind: 'column', column: name },
    direction,
  })
  const property = (
    name: string,
    source: PropertySource.AUTO | PropertySource.PROFILE,
    direction: SortDirection,
  ): ProfileSort => ({ key: { kind: 'property', property: name, source }, direction })

  it.each([
    ['{"column":"views","dir":"asc"}', column('views', 'asc')],
    ['{"column":"lastSeen","dir":"asc"}', column('lastSeen', 'asc')],
    ['{"property":"plan","source":3,"dir":"desc"}', property('plan', PropertySource.PROFILE, 'desc')],
    ['{"property":"$country","source":1,"dir":"asc"}', property('$country', PropertySource.AUTO, 'asc')],
    // Links written before a sort had a direction: both named a seen column, newest first.
    ['first_seen', column('firstSeen', 'desc')],
    ['last_seen', column('lastSeen', 'desc')],
  ])('reads %s', (raw, expected) => {
    const { profileSort, parseWarning } = read(raw)
    expect(profileSort).toEqual(expected)
    expect(parseWarning).toBeNull()
  })

  // Each is a sort + Filter could never have made, so the link is reported instead of asking the server.
  it.each([
    'create_time',
    '{"column":"createTime","dir":"asc"}',
    '{"column":"views"}',
    '{"column":"views","dir":"up"}',
    '{"property":"plan","source":2,"dir":"asc"}',
    '{"property":"plan","source":0,"dir":"asc"}',
    '{"property":"$utmSource","source":1,"dir":"asc"}',
    '{"property":"first name","source":3,"dir":"asc"}',
    '{"property":"a..b","source":3,"dir":"asc"}',
    'notjson{',
  ])("reports %s as a sort the list can't use", raw => {
    const { profileSort, parseWarning } = read(raw)
    expect(profileSort).toBeUndefined()
    expect(parseWarning).toBe('Could not restore sort from URL')
  })

  it('names a broken sort in the same warning as broken filters', () => {
    expect(readFilterQueryParams('?pf=notjson&sort=create_time').parseWarning).toBe(
      'Could not restore property filters and sort from URL',
    )
  })

  it('lists what it lost as the language does', () => {
    speakTestLanguage()
    expect(readFilterQueryParams('?pf=notjson&sort=create_time').parseWarning).toBe(
      wide('Could not restore property filters、sort from URL'),
    )
  })

  it('writes a non-default sort as JSON and leaves the default out', () => {
    window.history.replaceState(null, '', '/profiles')
    writeFilterQueryParams([], [], { profileSort: column('views', 'asc') })
    expect(sortInUrl()).toBe('{"column":"views","dir":"asc"}')
    writeFilterQueryParams([], [], { profileSort: property('plan', PropertySource.PROFILE, 'desc') })
    expect(sortInUrl()).toBe('{"property":"plan","source":3,"dir":"desc"}')
    writeFilterQueryParams([], [], { profileSort: column('lastSeen', 'desc') })
    expect(sortInUrl()).toBeNull()
  })

  // The server refuses that sort without an event, and a list by event leads with it.
  it('reads a sort by the event only beside an event, and leaves the default of each list out', () => {
    const purchase = [createEntry('purchase')]
    const lowestFirst = '{"column":"event","dir":"asc"}'
    expect(read(lowestFirst)).toMatchObject({
      profileSort: undefined,
      parseWarning: 'Could not restore sort from URL',
    })

    window.history.replaceState(null, '', '/profiles')
    writeFilterQueryParams(purchase, [], { profileSort: column('event', 'desc') })
    expect(sortInUrl()).toBeNull()
    writeFilterQueryParams(purchase, [], { profileSort: column('lastSeen', 'desc') })
    expect(sortInUrl()).toBe('{"column":"lastSeen","dir":"desc"}')
    writeFilterQueryParams(purchase, [], { profileSort: column('event', 'asc') })
    expect(sortInUrl()).toBe(lowestFirst)
    expect(readFilterQueryParams()).toMatchObject({ profileSort: column('event', 'asc'), parseWarning: null })
  })

  it.each([
    ['views, lowest first', column('views', 'asc')],
    ['first seen, newest first', column('firstSeen', 'desc')],
    ['a nested trait', property('address.city', PropertySource.PROFILE, 'asc')],
    ['a System property', property('$os', PropertySource.AUTO, 'desc')],
  ])('reads back %s as it was written', (_, sort) => {
    window.history.replaceState(null, '', '/profiles')
    writeFilterQueryParams([], [], { profileSort: sort })
    expect(readFilterQueryParams(window.location.search).profileSort).toEqual(sort)
  })
})
