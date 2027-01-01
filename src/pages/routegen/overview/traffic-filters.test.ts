import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import {
  byEventsAlone,
  filterChips,
  filterGroupFields,
  filterPropertyLabel,
  filtersExcept,
  filterValues,
  hasFilter,
  readTrafficFilters,
  removeFilter,
  toggleFilter,
  toggleSingleFilter,
} from './traffic-filters'

const { AUTO, SESSION_ENTRY: ENTRY, SESSION_EXIT: EXIT } = PropertySource
const single = (property: string, value: string, source = AUTO) =>
  createFilter(property, source, FilterOperator.EQUALS, value)
const multi = (property: string, values: string[], source = AUTO) =>
  createFilter(property, source, FilterOperator.IN, values)

const WEBSITE = { kind: 'page_view', name: 'page_view' } as const
const APP = { kind: 'screen_view', name: 'screen_view' } as const

// `pf` is shared with Insights, which can author the full filter grammar. These helpers read a
// filter's arity and never its operator, so anything outside an event-property source with
// EQUALS/IN degrades silently (see isTrafficFilter). Restoring has to drop those and say it did.
describe('readTrafficFilters', () => {
  const pf = (...filters: unknown[]) => `?pf=${encodeURIComponent(JSON.stringify(filters))}`

  // The mobile screens panel filters on `screenName`, a custom event property, so a CUSTOM-source
  // filter has to survive the round trip: restored as AUTO-only it would drop off every reload.
  it('restores a custom-property filter, not just auto-properties', () => {
    const screen = createFilter('screenName', PropertySource.CUSTOM, FilterOperator.EQUALS, '/home')
    const restored = readTrafficFilters(WEBSITE, pf(screen))
    expect(restored.filters).toEqual([screen])
    expect(restored.parseWarning).toBeNull()
  })

  // screenName is the only custom key any panel ranks. Admitting the whole CUSTOM source lets an
  // Insights-authored filter narrow every number on the page with no chip that can toggle it off.
  it('drops a custom filter on a key no panel ranks', () => {
    const restored = readTrafficFilters(
      WEBSITE,
      pf(createFilter('plan', PropertySource.CUSTOM, FilterOperator.EQUALS, 'pro')),
    )
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('drops a profile filter, which no panel can unset', () => {
    const restored = readTrafficFilters(
      WEBSITE,
      pf(createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')),
    )
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('keeps representable filters and warns about nothing', () => {
    const restored = readTrafficFilters(WEBSITE, pf(single('$country', 'IN'), multi('$browser', ['Chrome', 'Firefox'])))
    expect(restored.filters).toEqual([single('$country', 'IN'), multi('$browser', ['Chrome', 'Firefox'])])
    expect(restored.parseWarning).toBeNull()
  })

  it('drops an exclusion, which would otherwise render as a selected inclusion', () => {
    const restored = readTrafficFilters(
      WEBSITE,
      pf(createFilter('$pathname', AUTO, FilterOperator.NOT_EQUALS, '/docs')),
    )
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('drops a presence filter, which would narrow every query with no chip to remove it', () => {
    const restored = readTrafficFilters(WEBSITE, pf(createFilter('$utmSource', AUTO, FilterOperator.IS_SET)))
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('keeps only the first filter per property, since every lookup here is a .find', () => {
    const restored = readTrafficFilters(WEBSITE, pf(single('$os', 'macOS'), single('$os', 'Windows')))
    expect(restored.filters).toEqual([single('$os', 'macOS')])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('counts unparseable entries alongside unrepresentable ones', () => {
    const restored = readTrafficFilters(
      WEBSITE,
      pf({ nonsense: true }, createFilter('$city', AUTO, FilterOperator.IS_SET)),
    )
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBe('Could not restore 2 filters from URL')
  })

  it('treats a present-but-unusable pf as one drop', () => {
    expect(readTrafficFilters(WEBSITE, '?pf={not-json').parseWarning).toBe('Could not restore 1 filter from URL')
  })

  it('is silent when there is no pf at all', () => {
    const restored = readTrafficFilters(WEBSITE, '')
    expect(restored.filters).toEqual([])
    expect(restored.parseWarning).toBeNull()
  })

  it('restores the page or screen that visits began or ended on', () => {
    const pages = [multi('$pathname', ['/a', '/b'], ENTRY), single('$pathname', '/c', EXIT)]
    expect(readTrafficFilters(WEBSITE, pf(...pages))).toEqual({ filters: pages, parseWarning: null })
    const screens = [single('screenName', 'Home', ENTRY), single('screenName', 'Cart', EXIT)]
    expect(readTrafficFilters(APP, pf(...screens))).toEqual({ filters: screens, parseWarning: null })
  })

  // A link from before the lists of sources picked whole visits.
  it("reads an older link's source as the one that visits began with", () => {
    const sources = ['$referrerDomain', '$channel', '$utmSource', '$utmMedium', '$utmCampaign']
    const others = [single('$pathname', '/a'), single('$country', 'IN')]
    const restored = readTrafficFilters(WEBSITE, pf(...sources.map(source => single(source, 'x')), ...others))
    expect(restored.filters).toEqual([...sources.map(source => single(source, 'x', ENTRY)), ...others])
    expect(restored.parseWarning).toBeNull()
  })

  it('keeps one of an older and a newer filter by the same source', () => {
    const restored = readTrafficFilters(
      WEBSITE,
      pf(single('$utmSource', 'google'), single('$utmSource', 'bing', ENTRY)),
    )
    expect(restored.filters).toEqual([single('$utmSource', 'google', ENTRY)])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })

  // There it is the campaign that brought the install, which every event has.
  it("leaves an app's source a source of its events", () => {
    const source = single('$utmSource', 'google')
    expect(readTrafficFilters(APP, pf(source))).toEqual({ filters: [source], parseWarning: null })
  })

  it.each([
    ['a country, which no list picks visits by', WEBSITE, single('$country', 'IN', ENTRY)],
    ['a source that visits ended with', WEBSITE, single('$utmSource', 'google', EXIT)],
    ['a source of visits in an app', APP, single('$utmSource', 'google', ENTRY)],
    ['a page of visits in an app', APP, single('$pathname', '/a', ENTRY)],
    ['a screen of visits on a website', WEBSITE, single('screenName', 'Home', ENTRY)],
  ])('drops %s', (_, nav, filter) => {
    expect(readTrafficFilters(nav, pf(filter))).toEqual({
      filters: [],
      parseWarning: 'Could not restore 1 filter from URL',
    })
  })

  // The server finds visits by their page_view and screen_view events alone.
  it('picks no visits where page views have a name of their own', () => {
    const nav = { kind: 'page_view', name: 'pageview' } as const
    const restored = readTrafficFilters(nav, pf(single('$pathname', '/a', ENTRY), single('$utmSource', 'google')))
    expect(restored.filters).toEqual([single('$utmSource', 'google')])
    expect(restored.parseWarning).toBe('Could not restore 1 filter from URL')
  })
})

// A click in Entry picks the visits that began on a page, one in Exit those that ended on it, and one in Pages its views.
describe('filters by one page in different ways', () => {
  const viewed = single('$pathname', '/a')
  const began = single('$pathname', '/a', ENTRY)
  const ended = single('$pathname', '/b', EXIT)
  const filters = [viewed, began, ended]

  it('stand side by side', () => {
    const both = toggleFilter(toggleFilter([viewed], '$pathname', '/a', ENTRY), '$pathname', '/b', EXIT)
    expect(both).toEqual(filters)
    expect(toggleFilter(both, '$pathname', '/c', ENTRY)).toEqual([
      viewed,
      multi('$pathname', ['/a', '/c'], ENTRY),
      ended,
    ])
    expect(toggleSingleFilter(both, '$pathname', '/c', EXIT)).toEqual([viewed, began, single('$pathname', '/c', EXIT)])
  })

  it('are each told from the others', () => {
    expect(filterValues(filters, '$pathname')).toEqual(['/a'])
    expect(filterValues(filters, '$pathname', EXIT)).toEqual(['/b'])
    expect(hasFilter(filters, '$pathname', '/b')).toBe(false)
    expect(hasFilter(filters, '$pathname', '/b', EXIT)).toBe(true)
  })

  it('go one at a time', () => {
    expect(removeFilter(filters, '$pathname', '/a')).toEqual([began, ended])
    expect(removeFilter(filters, '$pathname', '/a', ENTRY)).toEqual([viewed, ended])
    expect(filtersExcept(filters, '$pathname')).toEqual([began, ended])
    expect(filtersExcept(filters, '$pathname', EXIT)).toEqual([viewed, began])
  })

  it('read differently', () => {
    const names = filterChips(filters).map(({ property, source }) => filterPropertyLabel(property, source))
    expect(names).toEqual(['Page', 'Entry page', 'Exit page'])
  })
})

describe('toggleFilter', () => {
  // Source follows the key shape: `$`-prefixed is an auto-property, anything else a custom one. The
  // screens panel ranks `screenName`, so filing it as AUTO would misplace the key in the Insights
  // picker a shared `pf` link lands in.
  it('sources a custom property as CUSTOM and an auto-property as AUTO', () => {
    expect(toggleFilter([], 'screenName', '/home')[0].source).toBe(PropertySource.CUSTOM)
    expect(toggleFilter([], '$country', 'IN')[0].source).toBe(AUTO)
  })

  it('adds a single EQUALS filter, and toggling the same value clears it', () => {
    const once = toggleFilter([], '$browser', 'Chrome')
    expect(once).toEqual([single('$browser', 'Chrome')])
    expect(toggleFilter(once, '$browser', 'Chrome')).toEqual([])
  })

  it('upgrades a second same-property value to IN, and downgrades back to EQUALS', () => {
    const two = toggleFilter(toggleFilter([], '$country', 'IN'), '$country', 'US')
    expect(two).toEqual([multi('$country', ['IN', 'US'])])
    expect(toggleFilter(two, '$country', 'IN')).toEqual([single('$country', 'US')])
  })

  it('keeps different properties as separate filters', () => {
    const filters = toggleFilter(toggleFilter([], '$country', 'IN'), '$browser', 'Chrome')
    expect(filters).toEqual([single('$country', 'IN'), single('$browser', 'Chrome')])
  })
})

describe('toggleSingleFilter', () => {
  it('sets a single EQUALS filter when the property is unset', () => {
    expect(toggleSingleFilter([], '$country', 'IN')).toEqual([single('$country', 'IN')])
  })

  it('replaces the current value instead of accumulating an IN list', () => {
    const one = toggleSingleFilter([], '$country', 'IN')
    expect(toggleSingleFilter(one, '$country', 'US')).toEqual([single('$country', 'US')])
  })

  it('clears the filter when its sole value is re-selected', () => {
    const one = toggleSingleFilter([], '$country', 'IN')
    expect(toggleSingleFilter(one, '$country', 'IN')).toEqual([])
  })

  it('collapses a pre-existing multi filter down to the clicked value', () => {
    expect(toggleSingleFilter([multi('$country', ['IN', 'US'])], '$country', 'AU')).toEqual([single('$country', 'AU')])
  })

  it('leaves other properties untouched', () => {
    expect(toggleSingleFilter([single('$browser', 'Chrome')], '$country', 'IN')).toEqual([
      single('$browser', 'Chrome'),
      single('$country', 'IN'),
    ])
  })
})

describe('hasFilter / filterValues / removeFilter / filtersExcept', () => {
  const filters = [multi('$country', ['IN', 'US']), single('$browser', 'Chrome')]

  it('hasFilter checks value membership', () => {
    expect(hasFilter(filters, '$country', 'US')).toBe(true)
    expect(hasFilter(filters, '$country', 'FR')).toBe(false)
    expect(hasFilter(filters, '$os', 'iOS')).toBe(false)
  })

  it('filterValues returns the selected values for a property, empty when unset', () => {
    expect(filterValues(filters, '$country')).toEqual(['IN', 'US'])
    expect(filterValues(filters, '$os')).toEqual([])
  })

  it('removeFilter drops one value, downgrading IN→EQUALS', () => {
    expect(removeFilter(filters, '$country', 'IN')).toEqual([single('$country', 'US'), single('$browser', 'Chrome')])
  })

  it('filtersExcept drops a whole property', () => {
    expect(filtersExcept(filters, '$country')).toEqual([single('$browser', 'Chrome')])
    expect(filtersExcept(filters, undefined)).toEqual(filters)
  })
})

describe('filterChips', () => {
  it('expands a multi filter into one chip per value', () => {
    expect(filterChips([multi('$country', ['IN', 'US']), single('$referrerDomain', 'x.dev', ENTRY)])).toEqual([
      { property: '$country', source: AUTO, value: 'IN' },
      { property: '$country', source: AUTO, value: 'US' },
      { property: '$referrerDomain', source: ENTRY, value: 'x.dev' },
    ])
  })
})

describe('filterGroupFields', () => {
  it('produces no groups when empty', () => {
    expect(filterGroupFields([])).toEqual({ filterGroups: [], filterGroupsOperator: LogicalOperator.AND })
  })

  it('wraps toProtoFilters in a single AND group (EQUALS single, IN multi)', () => {
    const { filterGroups, filterGroupsOperator } = filterGroupFields([
      multi('$country', ['IN', 'US']),
      single('$browser', 'Chrome'),
    ])
    expect(filterGroupsOperator).toBe(LogicalOperator.AND)
    expect(filterGroups).toHaveLength(1)
    expect(filterGroups[0].operator).toBe(LogicalOperator.AND)
    expect(filterGroups[0].filters).toEqual([
      { property: '$country', source: AUTO, operator: FilterOperator.IN, value: '', values: ['IN', 'US'] },
      { property: '$browser', source: AUTO, operator: FilterOperator.EQUALS, value: 'Chrome', values: [] },
    ])
  })
})

it('asks for the events themselves where a server knows no visits, one filter for each property', () => {
  const filters = [
    single('$pathname', '/', ENTRY),
    single('$country', 'IN'),
    single('$pathname', '/search'),
    multi('$pathname', ['/search', '/cart'], EXIT),
    single('$utmSource', 'google', ENTRY),
  ]
  expect(byEventsAlone(filters)).toEqual([
    multi('$pathname', ['/', '/search', '/cart']),
    single('$country', 'IN'),
    single('$utmSource', 'google'),
  ])
})
