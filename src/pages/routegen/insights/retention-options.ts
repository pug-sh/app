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
import { filterSubject } from '@/components/event-filters/visit-filters'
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

// An ad's tags, as pug's own ad_spend calls them.
const AD_TAGS = ['source', 'medium', 'campaign', 'term', 'content']
// Its numbers.
const AD_SPEND_NUMBERS = ['amount', 'impressions', 'clicks']
// What the spend adds up and counts, which no filter on people is about.
const amounts = ({ aggregationProperty }: EventFilterEntry) => [CURRENCY, aggregationProperty, ...AD_SPEND_NUMBERS]

// The tag that a property holds: `campaign` for `$utmCampaign`, `utm_campaign` and a plain `campaign`. A plain `source`
// holds none by itself, since it can be the button somebody pressed.
const adTag = (property: string) => {
  const tag = /^\$?utm_?(\w+)$/i.exec(property)?.[1].toLowerCase()
  return AD_TAGS.find(name => name === tag) ?? (property === 'campaign' ? property : undefined)
}

// In whatever words, such as `campaign_id`.
const isCampaign = (property: string) => /campaign/i.test(property)
// Whether an event tells campaigns apart, and so is about ads.
const namesCampaigns = (has: readonly string[] = []) => has.some(name => isCampaign(name))

// What the spend calls a property of people: the name somebody chose, its own for the same tag of an ad, or the same name
// for one of the project's own, as a split assumes. A project can send what it spends as any event, so that goes by what
// its events are known to have, and only ad_spend has usual names.
const nameInSpend = ({ spend, spendProperties }: RetentionOptions, property: string, has: readonly string[] = []) => {
  const tag = adTag(property)
  // hasOwn, since a customer can name a property `constructor`.
  const chosen = Object.hasOwn(spendProperties, property) ? spendProperties[property] : undefined
  const usual = spend.kind === 'ad_spend' ? tag : undefined
  // Pug's own say who sent an event and where, and a plain `source` can be the button somebody pressed.
  const isShared = !property.startsWith('$') && ![...AD_TAGS, ...amounts(spend)].includes(property)
  const isMatch = (name: string) => {
    if (!tag) return isShared && name === property
    return name === tag ? namesCampaigns(has) : adTag(name) === tag
  }
  const same = has.filter(isMatch)
  const names = [chosen, usual, same.find(name => name === property), ...same]
  return names.find(name => name && has.includes(name)) ?? chosen ?? usual
}

/** The property of the spend that has the values of a breakdown. */
export const spendProperty = (options: RetentionOptions, breakdown: string) =>
  nameInSpend(options, breakdown) ?? breakdown

const isSet = ({ operator }: ActiveFilter) => operator === FilterOperator.IS_SET

// What the spend calls the property of a filter on people. It is no person, so it has no traits.
const filterName = (options: RetentionOptions, { property, source }: ActiveFilter, has?: readonly string[]) =>
  source === PropertySource.PROFILE ? undefined : nameInSpend(options, property, has)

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
    const property = filterName(options, filter, has)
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

/** Filters on people that the spend lacks: what each goes by, and those filters that it can take. */
export const missingInSpend = (spec: InsightQuerySpec, has?: readonly string[]) => {
  const options = parseSpecRetention(spec)
  const { filters: inSpend } = options.spend
  const { people, ofChart } = peopleFilters(spec)
  const asked = people.map(filter => spendFilters(options, [filter], has).at(0) ?? filter)
  const tags = AD_TAGS.map(tag => nameInSpend(options, `utm_${tag}`, has))
  const names = [...asked.map(({ property }) => property), ...Object.values(options.spendProperties), ...tags]
  const counted = amounts(options.spend)
  // The spend's filter on another property, such as `market`, can be somebody's own match for one on `$country`.
  const hasOther = inSpend.some(own => !isSet(own) && ![...names, ...counted].includes(own.property))
  const isAboutAds = namesCampaigns(has)
  const missing = people.filter((filter, i) => {
    const isOfChart = i < ofChart
    const { property } = filter
    const isTrait = filter.source === PropertySource.PROFILE
    const isOfAds = isAboutAds && !isTrait && (isCampaign(property) || !!adTag(property))
    // All of the spend can be for people who came by any campaign.
    if (isSet(filter) && (!isOfChart || isOfAds || filterName(options, filter, has))) return false
    if (isInSpend(asked[i], inSpend, asked)) return false
    const canTake = asked[i] !== filter
    // By a name that can mean something else there, or by an ad network's names for campaigns.
    const hasSame = !isTrait && has?.includes(property) && !counted.includes(property)
    const isInBoth = hasSame || (isOfAds && isCampaign(property))
    // Any other on the first event can be what makes the two match: people who came to the page of an ad, say.
    return canTake || (!hasOther && (isOfChart || isInBoth))
  })
  const filters = spendFilters(options, missing, has)
  return {
    names: [...new Set(missing.map(filterSubject))],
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
