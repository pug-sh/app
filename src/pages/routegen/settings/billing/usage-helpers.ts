import { msg, t } from '@lingui/core/macro'
import type { GetUsageResponse, UsageDay } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { getIndexedColor } from '@/lib/event-colors'
import { dateFormat } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { formatUTCDate, tsToDate, validDate } from '@/lib/timestamp'
import type { ChartPoint } from '../../insights/charts/types'

export const DAY_MS = 24 * 60 * 60 * 1000

// Usage is UTC end to end; date-presets.ts anchors on local midnight and would shift every cell a day.
const floorUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))

// Half-open [from, to), matching the server. `to` is the midnight after today, so today is in.
export const lastNUtcDays = (days: RangeDays) => {
  const end = floorUtcDay(new Date()).getTime() + DAY_MS
  return { from: new Date(end - days * DAY_MS), to: new Date(end) }
}

// Must stay under the request's 400-day cap and the meter's 390-day retention (backend cron/usage).
export const RANGE_OPTIONS = [
  { label: msg`Last 30 days`, value: 30 },
  { label: msg`Last 90 days`, value: 90 },
  { label: msg`Last 6 months`, value: 180 },
  { label: msg`Last 12 months`, value: 365 },
] as const

// Not `number`: the server accepts any span under 400 days, and the chip shows an off-list one as a bare number.
type RangeDays = (typeof RANGE_OPTIONS)[number]['value']

// Derived from the list so the default can never fall out of it.
export const DEFAULT_RANGE_DAYS = RANGE_OPTIONS[0].value

export const CURRENT_PERIOD = 'period' as const

export type UsageRange = RangeDays | typeof CURRENT_PERIOD

type OrgPeriod = { from: Date; to: Date; label: string }

export const rangeOptions = (periodLabel: string | undefined) => {
  const options = RANGE_OPTIONS.map(({ label, value }) => ({ label: i18n._(label), value }))
  return periodLabel ? [{ label: periodLabel, value: CURRENT_PERIOD }, ...options] : options
}

// Whole UTC days [day(start), day(end)), or null when that is empty or past the request's 400-day cap.
export const orgPeriod = (startMs: number | undefined, endMs: number | undefined, billing: boolean) => {
  if (startMs === undefined || endMs === undefined) return null
  const from = floorUtcDay(new Date(startMs))
  const to = floorUtcDay(new Date(endMs))
  const span = to.getTime() - from.getTime()
  if (!(span > 0 && span <= 400 * DAY_MS)) return null
  return { from, to, label: billing ? t`Current billing period` : t`Current period` }
}

export const resolveUsageWindow = (picked: UsageRange, period: OrgPeriod | null) => {
  if (picked !== CURRENT_PERIOD) return { key: picked, range: lastNUtcDays(picked) }
  if (period) return { key: picked, range: { from: period.from, to: period.to }, periodLabel: period.label }
  return { key: DEFAULT_RANGE_DAYS, range: lastNUtcDays(DEFAULT_RANGE_DAYS) }
}

// The backend's MaxDailyRows; a response this long may have lost its newest days.
export const DAILY_ROW_CAP = 10_000

// Only `metered` shows a number or any rows: a sum of no rows reads as a measured zero.
export type WindowState =
  | { kind: 'never' }
  | { kind: 'pending'; meteredAt: Date }
  | { kind: 'unreadable'; meteredAt: Date }
  | { kind: 'metered'; meteredAt: Date }

export const windowState = (usage: GetUsageResponse, range: { from: Date }, readable: boolean): WindowState => {
  const meteredAt = validDate(tsToDate(usage.usageComputedAt))
  if (!meteredAt) return { kind: 'never' }
  // `counted` speaks only for the usage period; any other window is judged by the meter's last pass.
  const usagePeriod = validDate(tsToDate(usage.periodStart))?.getTime() === range.from.getTime()
  if ((usagePeriod && !usage.counted) || meteredAt.getTime() < range.from.getTime()) {
    return { kind: 'pending', meteredAt }
  }
  if (!readable) return { kind: 'unreadable', meteredAt }
  return { kind: 'metered', meteredAt }
}

export const formatUtcStamp = (d: Date) =>
  dateFormat({
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(d)

const formatUtcDay = (d: Date) => dateFormat({ month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d)

// `end` is exclusive, so the label stops the day before it.
export const formatPeriod = (start: Date, end: Date) => {
  const last = new Date(end.getTime() - DAY_MS)
  const sameYear = start.getUTCFullYear() === last.getUTCFullYear()
  const firstDay = sameYear ? formatUtcDay(start) : formatUTCDate(start)
  const lastDay = formatUTCDate(last)
  return t`${firstDay} – ${lastDay}`
}

const MAX_CHART_SERIES = 6
export const othersLabel = () => t`Other projects`

export type ProjectTotal = {
  projectId: string
  name: string
  total: number
  // Index into `names` and its colors, null once folded. On the row so a sorted table keeps its dots right.
  seriesIndex: number | null
}

const utcDayKey = (d: Date) => d.toISOString().slice(0, 10)

// Days past the meter's last pass have no rows and draw as zero, which reads as a usage collapse. Counts the
// window's days from then through today: a period's later days haven't happened yet.
export const unmeteredTailDays = (range: { from: Date; to: Date }, meteredAt: Date | null, now = new Date()) => {
  if (!meteredAt) return 0
  const from = Math.max(floorUtcDay(meteredAt).getTime() + DAY_MS, range.from.getTime())
  const to = Math.min(range.to.getTime(), floorUtcDay(now).getTime() + DAY_MS)
  if (to <= from) return 0
  return Math.ceil((to - from) / DAY_MS)
}

// One point per UTC day, gaps included: the vendored chart sizes bars by row count (the shell's columnWidth)
// but places them by timestamp, so a sparse series overdraws. Re-check after a re-vendor.
export const buildUsageSeries = (
  daily: UsageDay[],
  range: { from: Date; to: Date },
  projectName: (id: string) => string,
  // Later days draw empty rather than zero: they are still to come, or the meter hasn't reached them.
  meteredThrough = new Date(),
) => {
  const totals = new Map<string, number>()
  const byDay = new Map<string, Map<string, number>>()
  const fromMs = floorUtcDay(range.from).getTime()
  const toMs = range.to.getTime()
  const lastMeteredMs = floorUtcDay(meteredThrough).getTime()
  let outOfWindow = 0

  for (const cell of daily) {
    const day = tsToDate(cell.day)
    // Counted, never just dropped: it would otherwise understate the total.
    if (!day || day.getTime() < fromMs || day.getTime() >= toMs) {
      outOfWindow++
      continue
    }

    const count = Number(cell.eventCount)
    const key = utcDayKey(day)
    let row = byDay.get(key)
    if (!row) {
      row = new Map()
      byDay.set(key, row)
    }
    row.set(cell.projectId, count)
    totals.set(cell.projectId, (totals.get(cell.projectId) ?? 0) + count)
  }

  // Id breaks ties, not name: names change as projects load, and this order assigns the colors.
  const ranked = [...totals.entries()]
    .map(([projectId, total]) => ({ projectId, name: projectName(projectId), total }))
    .sort((a, b) => b.total - a.total || a.projectId.localeCompare(b.projectId))

  const projectTotals: ProjectTotal[] = ranked.map((p, i) => ({
    ...p,
    seriesIndex: i < MAX_CHART_SERIES ? i : null,
  }))

  const charted = projectTotals.slice(0, MAX_CHART_SERIES)
  const folded = projectTotals.slice(MAX_CHART_SERIES)
  const names = charted.map(p => p.name)
  if (folded.length > 0) names.push(othersLabel())

  const points: ChartPoint[] = []
  for (let t = fromMs; t < toMs; t += DAY_MS) {
    const row = byDay.get(utcDayKey(new Date(t)))
    const values = charted.map(p => row?.get(p.projectId) ?? 0)
    if (folded.length > 0) values.push(folded.reduce((sum, p) => sum + (row?.get(p.projectId) ?? 0), 0))
    points.push({ date: new Date(t), values, pending: t > lastMeteredMs })
  }

  return {
    names,
    points,
    projectTotals,
    outOfWindow,
    windowTotal: projectTotals.reduce((sum, p) => sum + p.total, 0),
  }
}

// Colored by index, as a breakdown. ProjectTotal.seriesIndex indexes into this array.
export const usageSeriesColors = (names: string[]) => names.map((_, i) => getIndexedColor(i))
