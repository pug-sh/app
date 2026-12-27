import { atom, type PrimitiveAtom, useAtom } from 'jotai'
import { useCallback, useState } from 'react'
import {
  type InsightQuerySpec,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry, type EventFilterEntry, serializeEntry } from '@/hooks/use-event-filters'
import { rowsMeasure } from './event-rows'
import { type RetentionDays, sortedRanges } from './retention-days'
import { hasValues } from './retention-totals'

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

// What pug's own ad_spend calls them. Any other event has them by the names every event does.
const AD_SPEND_PROPERTIES: Readonly<Record<string, string>> = {
  $utmSource: 'source',
  $utmMedium: 'medium',
  $utmCampaign: 'campaign',
  $utmTerm: 'term',
  $utmContent: 'content',
}

/** The property of the spend that has the values of a breakdown. */
export const spendProperty = ({ spend, spendProperties }: RetentionOptions, breakdown: string) => {
  const usual = spend.kind === 'ad_spend' ? AD_SPEND_PROPERTIES : {}
  // hasOwn, since a customer can name a property `constructor`.
  const known = [spendProperties, usual].find(names => Object.hasOwn(names, breakdown))
  return known?.[breakdown] ?? breakdown
}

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
