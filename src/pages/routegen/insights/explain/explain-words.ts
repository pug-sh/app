import { msg, plural, select, t } from '@lingui/core/macro'
import { type BaselineWindow, Exclusion, type Finding } from '@/api/genproto/shared/findings/v1/findings_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolveKind } from '@/lib/event-aliases'
import { capitalized, formatCount, formatList } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { tsToDate } from '@/lib/timestamp'
import { zonedCivil } from '@/lib/timezone'
import { fmtDay, fmtInZone } from '../charts/helpers'
import { DAY_MS, floorToMinute, MINUTE_MS, rangeMs, startsDay } from '../charts/note-ranges'
import type { Span } from './explain-request'

const WEEKDAYS = [
  msg`Sundays`,
  msg`Mondays`,
  msg`Tuesdays`,
  msg`Wednesdays`,
  msg`Thursdays`,
  msg`Fridays`,
  msg`Saturdays`,
]

// How a span reads: one whole day, that day until a time, part of it by the clock, one minute, several whole days, or
// hours from one day to another.
type Shape = 'day' | 'until' | 'clock' | 'minute' | 'days' | 'across'

const shapeOf = (from: Date, end: Date, granularity: Granularity, timeZone: string): Shape => {
  const whole = startsDay(from, timeZone) && startsDay(end, timeZone)
  if (fmtDay(from, timeZone) !== fmtDay(new Date(end.getTime() - 1), timeZone)) return whole ? 'days' : 'across'
  if (whole) return 'day'
  if (granularity === Granularity.MINUTE && end.getTime() - from.getTime() <= MINUTE_MS) return 'minute'
  // On a chart by the hour, a day's first hours are hours like any other.
  const byClock = granularity === Granularity.MINUTE || granularity === Granularity.HOUR
  return startsDay(from, timeZone) && !byClock ? 'until' : 'clock'
}

const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const

// The clock at a span's end, as it ran up to it: on the stroke itself it can go back an hour.
const clockAtEnd = (end: Date, timeZone: string) => {
  const { hour, minute } = zonedCivil(new Date(end.getTime() - MINUTE_MS), timeZone)
  return fmtInZone(new Date(Date.UTC(2000, 0, 1, hour, minute + 1)), 'UTC', CLOCK)
}

// A span in whole minutes, the same in an answer and in the note that keeps it.
export const inMinutes = ({ from, to }: Span) => {
  // A day that is over ends a millisecond before the next one starts, and a window that isn't ends within a minute. A
  // span of whole minutes isn't short, even where it ends on a minute's last millisecond.
  const isShort = (to.getTime() - from.getTime()) % MINUTE_MS !== 0
  return {
    // It loses its seconds as the end does, or a week from a note that has some would be short of 7 days.
    from: floorToMinute(from),
    end: floorToMinute(new Date(to.getTime() + (isShort ? 1 : 0))),
  }
}

const readSpan = (span: Span, granularity: Granularity, timeZone: string) => {
  const { from, end } = inMinutes(span)
  const { year, month, day } = zonedCivil(from, timeZone)
  return {
    shape: shapeOf(from, end, granularity, timeZone),
    day: fmtDay(from, timeZone),
    lastDay: fmtDay(new Date(end.getTime() - 1), timeZone),
    endDay: fmtDay(end, timeZone),
    start: fmtInZone(from, timeZone, CLOCK),
    end: clockAtEnd(end, timeZone),
    weekday: capitalized(fmtInZone(from, timeZone, { weekday: 'long' })),
    weekdays: i18n._(WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]),
    days: Math.round((end.getTime() - from.getTime()) / DAY_MS),
    // From whatever hour: it has every weekday whole.
    isWeek: rangeMs(from, end, timeZone) === 7 * DAY_MS,
  }
}

// When a span of a chart is, in the project's zone.
export const spanTitle = (span: Span, granularity: Granularity, timeZone: string) => {
  const { shape, weekday, day, start, end, lastDay, endDay } = readSpan(span, granularity, timeZone)
  switch (shape) {
    case 'day':
      return t`${weekday}, ${day}`
    case 'until':
      return t`${weekday}, ${day}, until ${end}`
    case 'clock':
      return t`${weekday}, ${day}, ${start} to ${end}`
    case 'minute':
      return t`${weekday}, ${day}, ${start}`
    case 'days':
      return t`${day} to ${lastDay}`
    case 'across':
      return t`${day}, ${start} to ${endDay}, ${end}`
  }
}

export const spanOf = ({ timeRange }: Pick<Finding, 'timeRange'>): Span => ({
  from: tsToDate(timeRange?.from) ?? new Date(0),
  to: tsToDate(timeRange?.to) ?? new Date(0),
})

// How many events, or people on a chart of people: a finding fills one of the two.
export const countOf = ({ eventCount, userCount }: { eventCount: bigint; userCount: bigint }) =>
  Number(userCount || eventCount)

// An average of a few whole numbers: one decimal says enough, and from ten on none is needed.
const rounded = (average: number) => (average < 10 ? Math.round(average * 10) / 10 : Math.round(average))
export const formatAverage = (average: number) => formatCount(rounded(average))

// The weeks the baseline is the average of, nearest first.
export const weeksThatCount = ({ baselineWindows }: Finding) =>
  baselineWindows.filter(({ exclusion }) => exclusion === Exclusion.UNSPECIFIED)

// How many lines of the panel the comparison takes: one by the clock says more, and so does one with longer spans.
export const comparisonLines = (span: Span, granularity: Granularity, timeZone: string) => {
  const { shape, days, isWeek } = readSpan(span, granularity, timeZone)
  return shape === 'day' || isWeek || (shape === 'days' && days <= 7) ? 1 : 2
}

// What the weeks before had, or nothing where none of them counts.
export const comparison = (finding: Finding, timeZone: string) => {
  const kept = weeksThatCount(finding)
  if (kept.length === 0) return undefined
  const average = rounded(finding.observed?.baseline ?? 0)
  const { granularity } = finding
  const nearest = spanOf(kept[0])
  if (kept.length === 1) {
    const earlier = spanTitle(nearest, granularity, timeZone)
    return t`${earlier} had ${plural(average, { 0: 'none', other: '#' })}.`
  }

  const span = spanOf(finding)
  const { shape, weekdays, start, end, days, isWeek } = readSpan(span, granularity, timeZone)
  const weeks = finding.baselineWindows.length
  const count = kept.length
  const without = weeks - count
  if (isWeek) {
    // Those of the week after a surge end where that began, so that none has any of it.
    const isApart = span.from.getTime() - spanOf(finding.baselineWindows[0]).to.getTime() >= MINUTE_MS
    return isApart
      ? t`${plural(without, { 0: plural(weeks, { other: 'The # weeks' }), other: plural(weeks, { other: `${count} of the # weeks` }) })} before the note had ${plural(average, { 0: 'none', other: '# on average' })}.`
      : t`${plural(without, { 0: plural(weeks, { other: 'The # weeks' }), other: plural(weeks, { other: `${count} of the # weeks` }) })} before had ${plural(average, { 0: 'none', other: '# on average' })}.`
  }
  const weeksAgo = (window: BaselineWindow) =>
    Math.round((span.from.getTime() - spanOf(window).from.getTime()) / (7 * DAY_MS))
  // A span of over a week is compared with ones further back, so that none overlap.
  const spread = weeksAgo(finding.baselineWindows[0]) > 1
  const ago = formatList(kept.map(window => formatCount(weeksAgo(window))))
  // After that list, its last number picks the noun's form.
  const last = weeksAgo(kept[count - 1])
  switch (shape) {
    case 'day':
      return t`${plural(without, { 0: `The ${weeks}`, other: `${count} of the ${weeks}` })} ${weekdays} before had ${plural(average, { 0: 'none', other: '# on average' })}.`
    case 'until':
      return t`Until ${end} on ${plural(without, { 0: `the ${weeks}`, other: `${count} of the ${weeks}` })} ${weekdays} before there ${plural(average, { 0: 'were none', one: 'was # on average', other: 'were # on average' })}.`
    case 'clock':
      return t`From ${start} to ${end} on ${plural(without, { 0: `the ${weeks}`, other: `${count} of the ${weeks}` })} ${weekdays} before there ${plural(average, { 0: 'were none', one: 'was # on average', other: 'were # on average' })}.`
    case 'minute':
      return t`At ${start} on ${plural(without, { 0: `the ${weeks}`, other: `${count} of the ${weeks}` })} ${weekdays} before there ${plural(average, { 0: 'were none', one: 'was # on average', other: 'were # on average' })}.`
    case 'days':
      return spread
        ? t`The same ${plural(days, { other: '# days' })} ${ago} ${plural(last, { other: 'weeks' })} earlier had ${plural(average, { 0: 'none', other: '# on average' })}.`
        : t`The same days of ${plural(without, { 0: plural(weeks, { other: 'the # weeks' }), other: plural(weeks, { other: `${count} of the # weeks` }) })} before had ${plural(average, { 0: 'none', other: '# on average' })}.`
    case 'across':
      return spread
        ? t`In the same hours ${ago} ${plural(last, { other: 'weeks' })} earlier there ${plural(average, { 0: 'were none', one: 'was # on average', other: 'were # on average' })}.`
        : t`In the same hours of ${plural(without, { 0: plural(weeks, { other: 'the # weeks' }), other: plural(weeks, { other: `${count} of the # weeks` }) })} before there ${plural(average, { 0: 'were none', one: 'was # on average', other: 'were # on average' })}.`
  }
}

// What a finding counts.
export const unitOf = ({ spec }: Finding) => {
  const asked = spec?.events[0]
  const kind = resolveKind(asked?.event?.kind ?? '')
  if (asked?.aggregation === AggregationType.UNIQUE_USERS) return kind === 'page_view' ? 'visitors' : 'users'
  if (kind === 'page_view') return 'pageviews'
  return kind === 'screen_view' ? 'screenViews' : 'events'
}

// How its count is beside what is usual. An older server says nothing of the usual range, and then the weeks before have
// the word.
export const standingOf = (finding: Finding) => {
  const { observed } = finding
  if (!observed || weeksThatCount(finding).length === 0) return 'alone'
  if (observed.usual) return 'usual'
  if (!observed.usualHigh) return observed.change < 0 ? 'fewer' : 'more'
  // Pug's note about a fall makes a count unusual that lies in its range.
  return countOf(observed) > observed.usualHigh ? 'more' : 'fewer'
}

// Whether there is anything to explain.
export const hasMoved = (finding: Finding) => ['fewer', 'more'].includes(standingOf(finding))

// One message with all of its words, which another language may order its own way. Page and screen views are called what
// the Overview calls them.
export const headline = (finding: Finding) => {
  const standing = standingOf(finding)
  const unit = unitOf(finding)
  const count = finding.observed ? countOf(finding.observed) : 0
  return t`${select(standing, {
    alone: 'Nothing to compare with',
    usual: 'Within the usual range',
    fewer: 'Fewer than usual',
    other: 'More than usual',
  })}: ${select(unit, {
    visitors: plural(count, { 0: 'no visitors', one: '# visitor', other: '# visitors' }),
    users: plural(count, { 0: 'no users', one: '# user', other: '# users' }),
    pageviews: plural(count, { 0: 'no pageviews', one: '# pageview', other: '# pageviews' }),
    screenViews: plural(count, { 0: 'no screen views', one: '# screen view', other: '# screen views' }),
    other: plural(count, { 0: 'no events', one: '# event', other: '# events' }),
  })}.`
}

// The range its count would be usual in, unless it lies in there and the headline calls it unusual all the same.
export const usualLine = ({ observed }: Finding) => {
  if (!observed?.usualHigh) return undefined
  const { usual, usualLow, usualHigh } = observed
  const count = countOf(observed)
  if (!usual && usualLow <= count && count <= usualHigh) return undefined
  const low = formatCount(Number(usualLow))
  const high = formatCount(Number(usualHigh))
  return t`Usually ${low} to ${high}.`
}

const isOneDay = (shape: Shape) => shape !== 'days' && shape !== 'across'

// What heads the column of a finding's own numbers, and that of the weeks before unless none counts.
export const columnHeads = (finding: Finding, timeZone: string) => {
  const { granularity } = finding
  const { shape, day, start, end, weekdays, isWeek } = readSpan(spanOf(finding), granularity, timeZone)
  const own = {
    day,
    until: t`Until ${end}`,
    clock: t`${start} to ${end}`,
    minute: start,
    days: spanTitle(spanOf(finding), granularity, timeZone),
    // The title over them has the hours, which would take four lines here.
    across: isWeek ? t`These days` : t`These hours`,
  }[shape]
  const kept = weeksThatCount(finding)
  if (kept.length === 0) return [own]
  if (kept.length === 1) return [own, dayOf(kept[0], finding, timeZone)]
  return [own, isOneDay(shape) ? t`${weekdays} before` : t`Weeks before`]
}

// An earlier week by its day, or by its days for a longer span. Any hours are those of the span explained.
const dayOf = (window: BaselineWindow, { granularity }: Finding, timeZone: string) => {
  const { shape, day, endDay } = readSpan(spanOf(window), granularity, timeZone)
  if (shape === 'across') return t`${day} to ${endDay}`
  return isOneDay(shape) ? day : spanTitle(spanOf(window), granularity, timeZone)
}

// The weeks that don't count, each with why. Of those from before the event came at all, the latest stands for all.
export const weeksLeftOut = (finding: Finding, timeZone: string) => {
  const left = finding.baselineWindows.filter(({ exclusion }) => exclusion !== Exclusion.UNSPECIFIED)
  const firstEmpty = left.find(({ exclusion }) => exclusion === Exclusion.NO_DATA_YET)
  return left
    .filter(window => window.exclusion !== Exclusion.NO_DATA_YET || window === firstEmpty)
    .map(window => ({
      when: dayOf(window, finding, timeZone),
      why: window.exclusion,
      count: countOf(window),
      annotationId: window.annotationId,
    }))
}
