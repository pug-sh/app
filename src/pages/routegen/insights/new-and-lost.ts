import { isFieldSet } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import {
  Granularity,
  NewAndLostPeriodSchema,
  type NewAndLostResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { last3MonthsRange } from '@/lib/date-presets'
import { formatCount, numberFormat } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { nextZoneBucket } from '@/lib/timezone'
import { fmtDay, formatRowDay, formatTooltipDate } from './charts/helpers'
import { DAY_MS } from './charts/note-ranges'
import { formatTimes, shareInCell } from './value-format'

export type PeopleGroup = 'newcomers' | 'returned' | 'stayed' | 'lost'
export const PEOPLE_GROUPS: PeopleGroup[] = ['newcomers', 'returned', 'stayed', 'lost']

/** A day, week or month: who was there, and who of the one before was not. */
export type NewAndLostBar = {
  start: Date
  newcomers: number
  returned: number
  stayed: number
  // None while it isn't over, since they can still come.
  lost?: number
}

/** A number and its name. One of a group has the group's colour beside it. */
export type PeopleRow = { group?: PeopleGroup; label: string; value: string }

export type NewAndLostFigures = { headline: string; unit: string; ratio?: string; groups: PeopleRow[] }

export const barsOf = ({ periods }: NewAndLostResult): NewAndLostBar[] =>
  periods.flatMap(period => {
    const start = tsToDate(period.time)
    if (!start) return []
    const bar: NewAndLostBar = {
      start,
      newcomers: Number(period.newCount),
      returned: Number(period.backCount),
      stayed: Number(period.stayedCount),
    }
    // One that isn't there reads 0 off the message.
    if (isFieldSet(period, NewAndLostPeriodSchema.field.lostCount)) bar.lost = Number(period.lostCount)
    return [bar]
  })

const activeIn = ({ newcomers, returned, stayed }: NewAndLostBar) => newcomers + returned + stayed

export const hasPeople = (bars: readonly NewAndLostBar[]) => bars.some(bar => activeIn(bar) + (bar.lost ?? 0) > 0)

export const groupNames = (): Record<PeopleGroup, string> => ({
  newcomers: t({ context: 'people', message: 'New' }),
  returned: t({ context: 'people', message: 'Back after a break' }),
  stayed: t({ context: 'people', message: 'Stayed' }),
  lost: t({ context: 'people', message: 'Lost' }),
})

const groupRow = (bar: NewAndLostBar, group: PeopleGroup, missing: string): PeopleRow => {
  const people = bar[group]
  return { group, label: groupNames()[group], value: people === undefined ? missing : formatCount(people) }
}

const signed = (people: number) => numberFormat({ signDisplay: 'exceptZero' }).format(people).replace('-', '−')

const overUnit = (people: number, granularity: Granularity) => {
  if (granularity === Granularity.DAY) {
    return plural(people, { one: 'person on the last full day', other: 'people on the last full day' })
  }
  if (granularity === Granularity.MONTH) {
    return plural(people, { one: 'person in the last full month', other: 'people in the last full month' })
  }
  return plural(people, { one: 'person in the last full week', other: 'people in the last full week' })
}

const runningUnit = (people: number, granularity: Granularity) => {
  if (granularity === Granularity.DAY) {
    return plural(people, { one: 'person so far today', other: 'people so far today' })
  }
  if (granularity === Granularity.MONTH) {
    return plural(people, { one: 'person so far this month', other: 'people so far this month' })
  }
  return plural(people, { one: 'person so far this week', other: 'people so far this week' })
}

const NOBODY: NewAndLostBar = { start: new Date(0), newcomers: 0, returned: 0, stayed: 0 }

/** What stands over the chart: about the last bar that is over, or the one that runs where it is the only one. */
export const newAndLostFigures = (bars: readonly NewAndLostBar[], granularity: Granularity): NewAndLostFigures => {
  const bar: NewAndLostBar = bars.findLast(({ lost }) => lost !== undefined) ?? bars.at(-1) ?? NOBODY
  const groups = PEOPLE_GROUPS.map(group => groupRow(bar, group, '–'))
  const { newcomers, returned, lost } = bar
  if (lost === undefined) {
    const active = activeIn(bar)
    return { headline: formatCount(active), unit: runningUnit(active, granularity), groups }
  }
  const came = newcomers + returned
  const change = came - lost
  const ratio = lost > 0 ? formatTimes(came / lost, 'short') : undefined
  return {
    // "0 people in the last full week" would say that nobody was there.
    headline: change === 0 ? '±0' : signed(change),
    unit: overUnit(Math.abs(change), granularity),
    ratio: ratio && t`${ratio} came for each one lost`,
    groups,
  }
}

const ofTheOneBefore = (granularity: Granularity) => {
  if (granularity === Granularity.DAY) return t`of the day before`
  if (granularity === Granularity.MONTH) return t`of the month before`
  return t`of the week before`
}

/** What the hover says of a bar. */
export const rowsOf = (bar: NewAndLostBar, granularity: Granularity): PeopleRow[] => {
  const { newcomers, returned, stayed, lost } = bar
  const row = (group: PeopleGroup) => groupRow(bar, group, t`known when it ends`)
  const there = [row('newcomers'), row('returned'), row('stayed')]
  const active = formatCount(activeIn(bar))
  if (lost === undefined) return [...there, { label: t`Active so far`, value: active }, row('lost')]
  const before = stayed + lost
  const change = newcomers + returned - lost
  return [
    ...there,
    { label: t({ context: 'people', message: 'Active' }), value: active },
    row('lost'),
    ...(before > 0 ? [{ label: ofTheOneBefore(granularity), value: shareInCell((lost / before) * 100) }] : []),
    { label: t({ context: 'by how much a number changed', message: 'Change' }), value: signed(change) },
  ]
}

/** What a bar is called over its numbers. */
export const barTitle = (start: Date, granularity: Granularity, timeZone: string) => {
  if (granularity === Granularity.DAY) return formatRowDay(start, timeZone)
  const next = nextZoneBucket(start, granularity, timeZone)
  if (granularity !== Granularity.WEEK || !next) return formatTooltipDate(start, granularity, timeZone)
  return `${fmtDay(start, timeZone)} – ${fmtDay(new Date(next.getTime() - 1), timeZone)}`
}

const FOUR_WEEKS_MS = 28 * DAY_MS

/**
 * The dates that the page opens it on. Those of the chart before stay if they hold four weeks. Over a few days it says
 * next to nothing, since most people come only on some of them.
 */
export const datesToOpen = (range: TimeRange | undefined) =>
  range && range.to.getTime() - range.from.getTime() >= FOUR_WEEKS_MS ? range : last3MonthsRange()

/** Why it has no breakdown to pick. */
export const noBreakdownYet = () => t`No breakdown here yet. A filter on the event shows one part, such as one app.`

/** What its groups mean, in the size of its bars. */
export const whoIsWho = (granularity: Granularity) => {
  if (granularity === Granularity.DAY) {
    return t`New: for the first time ever. Stayed: on the day before too. Lost: on the day before, but not on this one.`
  }
  if (granularity === Granularity.MONTH) {
    return t`New: for the first time ever. Stayed: in the month before too. Lost: in the month before, but not in this one.`
  }
  return t`New: for the first time ever. Stayed: in the week before too. Lost: in the week before, but not in this one.`
}

/** Since when anybody is known to do the event, while the bars show the first weeks after that. */
export const looksNewSince = ({ historyStartTime }: NewAndLostResult, [first]: readonly NewAndLostBar[]) => {
  const since = tsToDate(historyStartTime)
  return since && first && first.start.getTime() - since.getTime() < FOUR_WEEKS_MS ? since : undefined
}
