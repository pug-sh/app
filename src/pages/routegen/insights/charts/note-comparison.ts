import { isFieldSet } from '@bufbuild/protobuf'
import { timestampDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { plural, select, t } from '@lingui/core/macro'
import {
  type Annotation,
  type ComparedWindow,
  ComparedWindowSchema,
  type Comparison,
  ComparisonSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Exclusion } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { formatList } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { isSavedKind } from '@/lib/saved-events'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import { formatValue, formatValues, type ValueFormat } from '../value-format'
import { DAY_MS, formatSpan, HOUR_MS, rangeMs, startsDay } from './note-ranges'

const WEEK_MS = 7 * DAY_MS

// The longest range the server compares, with the hour more that one has when the clocks go back inside it.
const LONGEST_MS = 35 * DAY_MS + HOUR_MS

// Whether the server can have weeks to compare a note with: a person's note, a surge or a new version, once a day has
// gone by since it, or its range is over. It may ask in vain, but never leaves out a note that the server would answer
// for.
export const mayCompare = ({ origin, ongoing, startTime, endTime }: Annotation, now: Date) => {
  if (ongoing || !startTime) return false
  const start = timestampMs(startTime)
  const end = endTime ? timestampMs(endTime) : start
  const since = now.getTime() - end
  if (origin === Origin.PERSON && end > start) return since >= 0 && end - start <= LONGEST_MS
  return [Origin.PERSON, Origin.TRAFFIC_SOURCE, Origin.RELEASE].includes(origin) && since >= DAY_MS
}

// Whether a chart draws one figure that the server compares, by the rules in CompareRequest's proto.
export const hasOneFigure = ({ insightType, events, session, formulas }: InsightQuerySpec) => {
  if (insightType !== InsightType.TRENDS && insightType !== InsightType.SEGMENTATION) return false
  if (formulas.length > 0) return false
  if (session) return session.metric !== SessionMetric.ENTRY && session.metric !== SessionMetric.EXIT
  return events.length === 1 && !isSavedKind(events[0].event?.kind)
}

const COUNTS = [AggregationType.UNSPECIFIED, AggregationType.TOTAL, AggregationType.UNIQUE_USERS]

// Whether a chart's one figure is a count, the only kind that the server calls usual or not.
export const isCount = ({ events, session }: InsightQuerySpec) =>
  session ? session.metric === SessionMetric.SESSIONS : events.every(({ aggregation }) => COUNTS.includes(aggregation))

// Whether the server compares exactly one hour, day or week of a chart: a person's range, or the 7 days after a note,
// once they are over. There it goes by the range that the chart draws.
export const isOneBucket = ({ origin, startTime, endTime }: Annotation, timeZone: string, now: Date) => {
  if (!startTime) return false
  const start = timestampDate(startTime)
  const end = endTime ? timestampDate(endTime) : start
  const startsOne = (time: Date, by: Granularity) => floorToZoneBucket(time, by, timeZone).getTime() === time.getTime()
  if (origin === Origin.PERSON && end > start) {
    return [Granularity.HOUR, Granularity.DAY, Granularity.WEEK].some(
      by => startsOne(start, by) && nextZoneBucket(start, by, timeZone)?.getTime() === end.getTime(),
    )
  }
  // Not 168 hours on: a week in which the clocks change is an hour longer or shorter.
  const weekEnd = startsOne(end, Granularity.WEEK) ? nextZoneBucket(end, Granularity.WEEK, timeZone) : null
  return weekEnd !== null && now >= weekEnd
}

// What was compared: the week after a note, as much of it as has passed, or the day, the days or the hours of a range.
type Shape = 'week' | 'part' | 'day' | 'days' | 'hours'

// It ends with the range itself, unless that is so short that it counts as a moment.
const shapeOf = ({ endTime }: Annotation, start: Date, end: Date, timeZone: string): Shape => {
  const length = rangeMs(start, end, timeZone)
  if (!endTime || timestampMs(endTime) !== end.getTime()) return length === WEEK_MS ? 'week' : 'part'
  if (length < DAY_MS) return 'hours'
  // Where the clocks go back, 24 hours are less than the day.
  return length === DAY_MS && startsDay(start, timeZone) && startsDay(end, timeZone) ? 'day' : 'days'
}

const labelAfter = (shape: Shape, length: number, ofSurge: boolean) => {
  if (shape === 'week') return ofSurge ? t`7 days after it` : t`7 days after`
  if (shape !== 'part') return t`While it ran`
  const span = formatSpan(length)
  return t`${span} after`
}

// place is the week's among the four, and weeks how many it is before the days after the note. After a surge those
// don't start whole weeks apart.
const labelBefore = (shape: Shape, place: number, weeks: number, ofSurge: boolean) => {
  switch (shape) {
    case 'week': {
      if (place === 0) return ofSurge ? t`7 days before it` : t`7 days before`
      const [first, last] = [7 * place + 1, 7 * place + 7]
      return ofSurge
        ? plural(last, { other: `${first} to # days before it` })
        : plural(last, { other: `${first} to # days before` })
    }
    case 'part':
      return plural(weeks, { 1: 'Same hours last week', other: 'Same hours # weeks earlier' })
    case 'day':
      return plural(weeks, { 1: 'Same day a week before', other: 'Same day # weeks before' })
    case 'days':
      return plural(weeks, { 1: 'Same days before', other: 'Same days # weeks before' })
    case 'hours':
      return plural(weeks, { 1: 'Same hours a week before', other: 'Same hours # weeks before' })
  }
}

// Which side of the usual a figure is on. The server says whether it is usual, and highest is the most that would be.
const judge = (figure: number, highest: number, usual: boolean) => {
  if (usual) return 'usual'
  return figure > highest ? 'more' : 'fewer'
}

const sayVerdictAlone = (verdict: ReturnType<typeof judge>) =>
  t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}.`

// weeks are those that count: how many, whether that is all of them, and how long ago each was where they lie apart. A
// range of over a week is compared with ones further back, so that none overlap. After that list, its last number picks
// the noun's form.
const sayVerdict = (
  verdict: ReturnType<typeof judge>,
  { count, all, ago, last }: { count: number; all: boolean; ago?: string; last: number },
  [low, high]: string[],
) => {
  const alike = low === high
  if (count === 1 && ago)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}, going by those days alone.`
  if (count === 1)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}, going by that one week.`
  if (ago && alike)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the same days ${ago} ${plural(last, { other: 'weeks' })} earlier had ${low} each.`
  if (ago)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the same days ${ago} ${plural(last, { other: 'weeks' })} earlier had ${low} to ${high}.`
  if (all && alike)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the ${plural(count, { other: '# weeks' })} before had ${low} each.`
  if (all)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the ${plural(count, { other: '# weeks' })} before had ${low} to ${high}.`
  if (alike)
    return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the ${plural(count, { other: '# weeks' })} that count had ${low} each.`
  return t`${select(verdict, { usual: 'Nothing unusual', more: 'More than usual', other: 'Fewer than usual' })}: the ${plural(count, { other: '# weeks' })} that count had ${low} to ${high}.`
}

const sayNothingToCompare = (weeks: ComparedWindow[]) => {
  const isNew = weeks.some(({ exclusion }) => exclusion === Exclusion.NO_DATA_YET)
  const isMarked = weeks.some(({ exclusion }) => exclusion === Exclusion.NOTE)
  if (!isNew) return t`Nothing to compare with: notes mark the weeks before as unusual.`
  if (!isMarked) return t`Nothing to compare with yet: this chart has no data from the weeks before.`
  return t`Nothing to compare with: the weeks before have no data yet, or a note marks them as unusual.`
}

// What is left out is the nearest week or, for a range longer than that, the same days that many weeks earlier.
const sayLeftOut = ({ exclusion }: ComparedWindow, weeks?: number) => {
  const isMarked = exclusion === Exclusion.NOTE
  if (weeks && isMarked)
    return plural(weeks, { other: 'The same days # weeks earlier are left out: a note marks them as unusual.' })
  if (weeks)
    return plural(weeks, { other: 'The same days # weeks earlier are left out: they were far off the others.' })
  if (isMarked) return t`The nearest week is left out: a note marks it as unusual.`
  return t`The nearest week is left out: it was far off the others.`
}

const startOf = ({ timeRange }: ComparedWindow) => new Date(timeRange?.from ? timestampMs(timeRange.from) : 0)
const endOf = ({ timeRange }: ComparedWindow) => new Date(timeRange?.to ? timestampMs(timeRange.to) : 0)
// Unset for an average or a rate of nothing, which prints as a dash.
const figureOf = (window: ComparedWindow) =>
  isFieldSet(window, ComparedWindowSchema.field.value) ? window.value : Number.NaN

export interface NoteComparison {
  // Whether the week after the note is still going on.
  soFar: boolean
  rows: { label: string; value: string }[]
  closing: string[]
}

// What the server compared a note with, in words: its own days, and the nearest week before that counts.
export const comparisonWords = (
  comparison: Comparison,
  note: Annotation,
  timeZone: string,
  format: ValueFormat | undefined,
): NoteComparison => {
  const { after, earlier, usual } = comparison
  if (!after) return { soFar: false, rows: [], closing: [] }

  const length = rangeMs(startOf(after), endOf(after), timeZone)
  const shape = shapeOf(note, startOf(after), endOf(after), timeZone)
  const ofSurge = note.origin === Origin.TRAFFIC_SOURCE
  const weeksBack = (window: ComparedWindow) =>
    Math.round((startOf(after).getTime() - startOf(window).getTime()) / WEEK_MS)
  const kept = earlier.filter(({ exclusion }) => exclusion === Exclusion.UNSPECIFIED)
  const own = labelAfter(shape, length, ofSurge)
  if (kept.length === 0) {
    const rows = [{ label: own, value: formatValue(figureOf(after), format, 'full') }]
    return { soFar: shape === 'part', rows, closing: [sayNothingToCompare(earlier)] }
  }

  const [nearest] = kept
  const place = earlier.indexOf(nearest)
  const isApart = shape === 'days' && weeksBack(earlier[0]) > 1
  const [value, before] = formatValues([figureOf(after), figureOf(nearest)], format, 'full')
  const closing: string[] = []
  if (isFieldSet(comparison, ComparisonSchema.field.usual)) {
    // The server goes by the range that the chart draws there, or without one by the weeks that count.
    const isOfChart = isFieldSet(comparison, ComparisonSchema.field.usualHigh)
    const counts = isOfChart ? [comparison.usualLow, comparison.usualHigh] : kept.map(figureOf)
    const [lowest, highest] = [Math.min(...counts), Math.max(...counts)]
    const [low, high] = [lowest, highest].map(count => formatValue(count, format, 'full'))
    const verdict = judge(after.value, highest, usual)
    if (!usual && lowest <= after.value && after.value <= highest) {
      // Pug noted a fall there. Beside its range the figure would read as an ordinary one.
      closing.push(sayVerdictAlone(verdict))
    } else if (isOfChart) {
      closing.push(sayVerdictAlone(verdict), t`Usually ${low} to ${high}.`)
    } else {
      const ago = formatList(kept.map(window => i18n.number(weeksBack(window))))
      const last = weeksBack(kept[kept.length - 1])
      const weeks = { count: kept.length, all: kept.length === earlier.length, ago: isApart ? ago : undefined, last }
      closing.push(sayVerdict(verdict, weeks, [low, high]))
    }
  }
  if (place > 0) closing.push(sayLeftOut(earlier[0], isApart ? weeksBack(earlier[0]) : undefined))
  return {
    soFar: shape === 'part',
    rows: [
      { label: own, value },
      { label: labelBefore(shape, place, weeksBack(nearest), ofSurge), value: before },
    ],
    closing,
  }
}
