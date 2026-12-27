import {
  AggregationType,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import type { Bindings } from '../overview/tile-bindings'
import { NUMERIC_AGGREGATIONS } from './constants'
import { isChosen } from './event-rows'
import type { RetentionOptions } from './retention-options'

/** A retention with its form filled in from the events a project sends. It is saved as a plain one. */
export type RetentionShortcut = 'lifetime-value' | 'return-on-spend'

type Form = {
  insightType: InsightType
  entries: EventFilterEntry[]
  breakdowns: string[]
  retention: RetentionOptions
}

const { RETENTION } = InsightType
const { TOTAL, SUM } = AggregationType

const CAMPAIGN = '$utmCampaign'

const measuresNumber = ({ aggregation }: EventFilterEntry) => NUMERIC_AGGREGATIONS.has(aggregation ?? TOTAL)

// The first event of a form that is a retention already, once it has one.
const startOf = ({ insightType, entries: [first] }: Form) =>
  insightType === RETENTION && isChosen(first) ? first : undefined

// An event with the filters that the form has on it.
const entryFor = (kind: string, { entries }: Form) =>
  createEntry(kind, { filters: entries.findLast(entry => kind && entry.kind === kind)?.filters })

// What people pay. A row that measures a number stays, and so does any second event of a retention where no payment has
// a known name.
const paymentFor = (form: Form, bindings: Bindings | null): EventFilterEntry => {
  const { insightType, entries } = form
  const kind = bindings?.revenueLike ?? ''
  const measured = entries.slice(1).find(measuresNumber) ?? entries.find(measuresNumber)
  const row = insightType === RETENTION ? entries[1] : measured
  const stays = row && isChosen(row) && ((measuresNumber(row) && row.aggregationProperty) || !kind)
  const payment = stays ? row : { ...entryFor(kind, form), aggregationProperty: kind && 'amount' }
  return { ...payment, aggregation: SUM }
}

// From what makes somebody new, or else the first time ever that they do the project's main event: they do it again and
// again.
const lifetimeValue = (form: Form, bindings: Bindings | null): Form => {
  const start = startOf(form)
  const isNew = !!start || !!bindings?.signupLike
  const first = start ?? entryFor(bindings?.signupLike ?? bindings?.primary ?? '', form)
  const payment = { ...paymentFor(form, bindings), retentionMeasure: RetentionMeasure.PER_PERSON }
  const retention = isNew || !bindings ? form.retention : { ...form.retention, join: RetentionJoin.FIRST_EVER }
  return { ...form, insightType: RETENTION, entries: [first, payment], retention }
}

// By campaign, which a visit carries and a sign-up mostly doesn't. So it starts from the first visit ever, also where
// the form has another event there: a later visit can carry a campaign that didn't bring the person.
const returnOnSpend = (form: Form, bindings: Bindings | null): Form => {
  const visit = bindings?.visitLike
  const kind = visit ?? bindings?.primary ?? ''
  const start = startOf(form)
  const first = start?.kind === kind ? start : entryFor(kind, form)
  const payment = { ...paymentFor(form, bindings), retentionMeasure: RetentionMeasure.RETURN_ON_SPEND }

  const { breakdowns, retention } = form
  const { spend } = retention
  const sent = bindings?.spendLike
  const spent = spend.kind || !sent ? spend : { ...spend, kind: sent, aggregationProperty: 'amount' }
  return {
    insightType: RETENTION,
    entries: [first, payment],
    breakdowns: visit && breakdowns.length === 0 ? [CAMPAIGN] : breakdowns,
    retention: { ...retention, spend: spent, join: RetentionJoin.FIRST_EVER },
  }
}

const FILLED: Record<RetentionShortcut, typeof lifetimeValue> = {
  'lifetime-value': lifetimeValue,
  'return-on-spend': returnOnSpend,
}

/** The form of a shortcut. What the form has already in the place of something stays, and so do its filters. */
export const fillIn = (shortcut: RetentionShortcut, form: Form, bindings: Bindings | null) =>
  FILLED[shortcut](form, bindings)
