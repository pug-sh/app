import { atom, type PrimitiveAtom, useAtom } from 'jotai'
import { useCallback, useState } from 'react'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type InsightQuerySpec,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, propertySource } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry, type EventFilterEntry, serializeEntry } from '@/hooks/use-event-filters'
import { rowsMeasure } from './event-rows'
import { type RetentionDays, sortedRanges } from './retention-days'
import { CURRENCY, hasValues } from './retention-totals'

/** What a retention asks beside its two events. */
export type RetentionOptions = RetentionDays & {
  // The event a sum is divided by, whatever it holds. The proto calls it spend.
  readonly spend: EventFilterEntry
  // Which of its properties has the values of a breakdown, where somebody chose one.
  readonly spendProperties: Readonly<Record<string, string>>
  readonly join: RetentionJoin
  // Whether who came back then or later counts, where no row adds up.
  readonly onOrAfter: boolean
}

// What pug's own ad_spend calls the properties of people. For any other event only a breakdown assumes the same names.
const AD_SPEND_PROPERTIES: Readonly<Record<string, string>> = {
  $utmSource: 'source',
  $utmMedium: 'medium',
  $utmCampaign: 'campaign',
  $utmTerm: 'term',
  $utmContent: 'content',
  // What a project can call it itself. A plain `source` isn't here, since it can be the button somebody pressed.
  campaign: 'campaign',
}
// Its numbers, which no filter on people is about.
const AD_SPEND_NUMBERS = ['amount', 'impressions', 'clicks']

// What the spend is known to call the properties of people, those somebody chose first.
const spendNames = ({ spend, spendProperties }: RetentionOptions) => [
  spendProperties,
  spend.kind === 'ad_spend' ? AD_SPEND_PROPERTIES : {},
]

// hasOwn, since a customer can name a property `constructor`.
const nameInSpend = (options: RetentionOptions, property: string) =>
  spendNames(options).find(names => Object.hasOwn(names, property))?.[property]

/** The property of the spend that has the values of a breakdown. */
export const spendProperty = (options: RetentionOptions, breakdown: string) =>
  nameInSpend(options, breakdown) ?? breakdown

const isSet = ({ operator }: ActiveFilter) => operator === FilterOperator.IS_SET

// What the spend calls the property of a filter on people. It is no person, so it has no traits.
const filterName = (options: RetentionOptions, { property, source }: ActiveFilter) =>
  source === PropertySource.PROFILE ? undefined : nameInSpend(options, property)

/**
 * Filters on people by the spend's own names for them, without those it can't take. `has` is what its events are known
 * to have, since one on anything else would leave none of them. Where that isn't known, the names decide.
 */
export const spendFilters = (
  options: RetentionOptions,
  filters: readonly ActiveFilter[],
  has?: readonly string[],
): ActiveFilter[] =>
  filters.flatMap(filter => {
    const property = filterName(options, filter)
    // Spend that names no campaign can also have brought people who came by any, so `is set` stays off it.
    if (!property || isSet(filter) || has?.includes(property) === false) return []
    return [{ ...filter, property, source: propertySource(property) }]
  })

export const parseSpecRetention = (spec?: InsightQuerySpec): RetentionOptions => {
  const { event, amountProperty, breakdownProperties = [] } = spec?.retentionSpend ?? {}
  const pairs = (spec?.breakdowns ?? []).map(({ property }, i) => [property, breakdownProperties[i]] as const)
  return {
    spend: createEntry(event?.kind ?? '', {
      filters: event?.filters.map(filter => fromProtoFilter(filter)),
      aggregationProperty: amountProperty,
    }),
    spendProperties: Object.fromEntries(pairs.filter(([, property]) => property)),
    join: spec?.retentionJoin ?? RetentionJoin.UNSPECIFIED,
    onOrAfter: spec?.retentionMeasure === RetentionMeasure.CAME_BACK_ON_OR_AFTER,
    rollingDays: spec?.retentionRollingDays ?? false,
    dayRanges: spec?.retentionDayRanges.map(({ firstDay, lastDay }) => ({ firstDay, lastDay })) ?? [],
  }
}

// The filters that choose people, and how many of them are on the whole chart, which come first.
const peopleFilters = (spec: InsightQuerySpec) => {
  const ofChart = spec.filterGroups.flatMap(({ filters }) => filters)
  const all = [...ofChart, ...(spec.events[0]?.event?.filters ?? [])]
  return { people: all.map(filter => fromProtoFilter(filter)), ofChart: ofChart.length }
}

// Wherever their properties come from.
const isSame = (a: ActiveFilter, b: ActiveFilter) => {
  const [first, second] = toProtoFilters([a, b]).map(filter => JSON.stringify({ ...filter, source: undefined }))
  return first === second
}

// Whether the spend is filtered like people are: by the same filter, or by somebody's own match for it, such as the
// name an ad network has for a campaign. A copy of another filter on people is no match for this one.
const isInSpend = (filter: ActiveFilter, inSpend: readonly ActiveFilter[], people: readonly ActiveFilter[]) => {
  const alike = people.filter(({ property }) => property === filter.property)
  const isOwnMatch = (own: ActiveFilter) => !isSet(own) && alike.length > 0 && !alike.some(other => isSame(other, own))
  return inSpend.some(own => own.property === filter.property && (isSame(own, filter) || isOwnMatch(own)))
}

/** The filters of a board that go on the spend of its tile as well. */
export const boardSpendFilters = (spec: InsightQuerySpec, filters: readonly ActiveFilter[], has: readonly string[]) => {
  const options = parseSpecRetention(spec)
  const people = spendFilters(options, peopleFilters(spec).people, has)
  return spendFilters(options, filters, has).filter(filter => !isInSpend(filter, options.spend.filters, people))
}

/** Filters on people that the spend lacks: the names of their properties, and those filters that it can take. */
export const missingInSpend = (spec: InsightQuerySpec, has?: readonly string[]) => {
  const options = parseSpecRetention(spec)
  const { filters: inSpend, aggregationProperty } = options.spend
  const names = spendNames(options).flatMap(names => Object.values(names))
  const known = [CURRENCY, aggregationProperty, ...AD_SPEND_NUMBERS, ...names]
  // The spend's filter on another property, such as `market`, can be somebody's own match for one on `$country`.
  const hasOther = inSpend.some(own => !isSet(own) && !known.includes(own.property))
  const { people, ofChart } = peopleFilters(spec)
  const asked = people.map(filter => spendFilters(options, [filter], has).at(0) ?? filter)
  const missing = people.filter((filter, i) => {
    // All of the spend can be for people who came by any campaign.
    if (isSet(filter) && filterName(options, filter)) return false
    if (isInSpend(asked[i], inSpend, asked)) return false
    const canTake = asked[i] !== filter
    // On the first event, one it can't take can be what makes the two match: people who came to the page of an ad, say.
    return canTake || (i < ofChart && !hasOther)
  })
  const filters = spendFilters(options, missing, has)
  return {
    names: [...new Set(missing.map(({ property }) => property))],
    filters: filters.filter((filter, i) => filters.findIndex(other => isSame(other, filter)) === i),
  }
}

/** What the form of a retention measures. `undefined` for who came back in each bucket. */
export const formMeasure = (entries: readonly EventFilterEntry[], { onOrAfter }: RetentionOptions) =>
  rowsMeasure(InsightType.RETENTION, entries) ?? (onOrAfter ? RetentionMeasure.CAME_BACK_ON_OR_AFTER : undefined)

/** Whether a form asks who came back on or after a day, which no range goes with: that has an end. */
export const isOpenEnded = (entries: readonly EventFilterEntry[], options: RetentionOptions) =>
  formMeasure(entries, options) === RetentionMeasure.CAME_BACK_ON_OR_AFTER

/** What the columns of a form are. It keeps its ranges while they don't go. */
export const formDays = (entries: readonly EventFilterEntry[], options: RetentionOptions): RetentionDays => ({
  rollingDays: options.rollingDays,
  dayRanges: isOpenEnded(entries, options) ? [] : options.dayRanges,
})

const dividesBySpend = (insightType: InsightType, entries: readonly EventFilterEntry[]) =>
  rowsMeasure(insightType, entries) === RetentionMeasure.RETURN_ON_SPEND

/** What a query of a retention holds beside its events, their filters and its breakdowns. */
export const retentionFields = (
  insightType: InsightType,
  entries: readonly EventFilterEntry[],
  options: RetentionOptions,
  breakdowns: readonly string[],
) => {
  if (insightType !== InsightType.RETENTION) return {}
  const { kind, filters, aggregationProperty } = options.spend
  const spend = {
    event: { kind, filters: toProtoFilters(filters) },
    amountProperty: aggregationProperty,
    breakdownProperties: breakdowns.map(breakdown => spendProperty(options, breakdown)),
  }
  const { rollingDays, dayRanges } = formDays(entries, options)
  return {
    retentionMeasure: formMeasure(entries, options),
    retentionJoin: options.join || undefined,
    retentionSpend: dividesBySpend(insightType, entries) ? spend : undefined,
    retentionRollingDays: rollingDays || undefined,
    retentionDayRanges: sortedRanges(dayRanges),
  }
}

/** Whether what a form asks for is answered with values by position (see hasValues). */
export const asksForValues = (
  insightType: InsightType,
  entries: readonly EventFilterEntry[],
  options: RetentionOptions,
) => hasValues({ insightType, ...retentionFields(insightType, entries, options, []) })

/** What the address of a retention keeps of its options, as far as somebody chose them. */
export const serializeRetentionOptions = (
  insightType: InsightType,
  entries: readonly EventFilterEntry[],
  options: RetentionOptions,
  breakdowns: readonly string[],
) => {
  if (insightType !== InsightType.RETENTION) return undefined
  const { spend, join, onOrAfter } = options
  const { rollingDays, dayRanges } = formDays(entries, options)
  const spends = dividesBySpend(insightType, entries) && (spend.kind || spend.filters.length > 0)
  const chosen = {
    ...(join && { join }),
    ...(onOrAfter && !rowsMeasure(insightType, entries) && { onOrAfter }),
    ...(rollingDays && { rollingDays }),
    ...(dayRanges.length > 0 && { dayRanges: dayRanges.map(({ firstDay, lastDay }) => [firstDay, lastDay]) }),
    ...(spends && {
      spend: serializeEntry(spend),
      spendProperties: Object.fromEntries(
        breakdowns.map(breakdown => [breakdown, spendProperty(options, breakdown)] as const),
      ),
    }),
  }
  return Object.keys(chosen).length > 0 ? JSON.stringify(chosen) : undefined
}

/** The options of a form. Its spend is a row like an event's, so that one reads as a list of rows too. */
export const useRetentionOptions = (initial: RetentionOptions) => {
  const [{ optionsAtom, spendAtom }] = useState(() => {
    const optionsAtom = atom(initial)
    const spendAtom: PrimitiveAtom<EventFilterEntry[]> = atom(
      get => [get(optionsAtom).spend],
      (_, set, next) =>
        set(optionsAtom, options => {
          const [spend] = typeof next === 'function' ? next([options.spend]) : next
          // Another event has other properties.
          const spendProperties = spend.kind === options.spend.kind ? options.spendProperties : {}
          return { ...options, spend, spendProperties }
        }),
    )
    return { optionsAtom, spendAtom }
  })
  const [options, setOptions] = useAtom(optionsAtom)
  const update = useCallback(
    (patch: Partial<RetentionOptions>) => setOptions(last => ({ ...last, ...patch })),
    [setOptions],
  )
  return { options, update, optionsAtom, spendAtom }
}

export type RetentionOptionsController = ReturnType<typeof useRetentionOptions>
