import { t } from '@lingui/core/macro'
import { Clock } from 'lucide-react'
import type { RenderedDashboard, RenderedTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { SingleChart } from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { type Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { OptionChip } from '@/components/option-chip'
import { fmtChipRange, fmtDate, inBrowserDays, presetName, presetRangeAt } from '@/lib/date-presets'
import { granularityDisabledReason } from '@/lib/granularity'
import { rollingLabel } from '@/lib/rolling-range'
import { tsToDate } from '@/lib/timestamp'
import { AnswerTime } from './routegen/dashboards/answer-age'
import { SharedTileBody } from './routegen/dashboards/shared-tile-body'
import type { AnswerAge } from './routegen/dashboards/stored-answers'
import { barsBlockedReason, firstBar } from './routegen/insights/bars'
import { granularities } from './routegen/insights/constants'
import { daysOf, rowsBlockedReason } from './routegen/insights/retention-days'
import { Shell } from './shared-dashboard-skeleton'
import { SharedHeader } from './shared-header'

/** The dates that a link to a chart was made with, as they are now. A server too old for them sends none. */
export const linkRange = ({ timeRange, rollingRange }: SingleChart): TimeRange | undefined => {
  const [from, to] = [tsToDate(timeRange?.from), tsToDate(timeRange?.to)]
  return from && to ? { from, to, label: rollingLabel(rollingRange) } : undefined
}

export const specOf = (rendered: RenderedTile | undefined) =>
  rendered?.tile?.content.case === 'insight' ? rendered.tile.content.value.spec : undefined

/** "Last 30 days · Nov 30 – Dec 30", in the project's days, as the chart is. */
const datesLine = (range: TimeRange, timeZone: string) => {
  const day = fmtDate(range.from, timeZone)
  const dates = fmtChipRange(range, timeZone)
  const said = dates === `${day} – ${day}` ? day : dates
  return range.label ? `${presetName(range.label)} · ${said}` : said
}

const HAS_BARS = [InsightType.TRENDS, InsightType.RETENTION, InsightType.NEW_AND_LOST]

/** The page of a link to one chart. Its visitor can change the dates only where its owner lets them. */
export const SharedChart = ({
  dashboard,
  chart,
  drawnAt: { granularity, timeRange, timeZone },
  age,
  loading,
  picked,
  onTimeRangeChange,
  onGranularityChange,
}: {
  // As the server sends one chart: a dashboard with nothing else on it, named after the link.
  dashboard: RenderedDashboard
  chart: SingleChart
  // What the chart on screen answers, without a range on the link's own dates. It stays up while the next one loads.
  drawnAt: { granularity: Granularity; timeRange?: TimeRange; timeZone: string }
  age?: AnswerAge
  loading: boolean
  // In the project's days, as the link's own dates are.
  picked: { timeRange?: TimeRange; granularity: Granularity }
  onTimeRangeChange: (range: TimeRange | undefined) => void
  onGranularityChange: (granularity: Granularity) => void
}) => {
  const [rendered] = dashboard.tiles
  const spec = specOf(rendered)
  const own = linkRange(chart)
  const chosen = picked.timeRange ?? own

  // The server names the link's dates as they are now, and a stored answer can be from the day before.
  const answered =
    !timeRange && own?.label && age ? presetRangeAt(own.label, age.computedAt, timeZone) : (timeRange ?? own)
  const asked = spec && answered && { ...answered, from: firstBar(spec.insightType, answered, granularity, timeZone) }

  const controls = () => (
    <>
      <DateRangePicker
        // It reads the browser's calendar. Without a name, its chip says what the line under the title would.
        value={chosen && { ...inBrowserDays(chosen, timeZone), label: chosen.label ?? datesLine(chosen, timeZone) }}
        onChange={onTimeRangeChange}
        allowUnset
        unsetLabel={t`Default range`}
      />
      {spec && (HAS_BARS.includes(spec.insightType) || spec.includePoints) && (
        <OptionChip
          label={t`granularity`}
          icon={Clock}
          options={granularities()}
          value={picked.granularity || granularity}
          onChange={onGranularityChange}
          isOptionDisabled={size =>
            barsBlockedReason(spec.insightType, size) ??
            rowsBlockedReason(daysOf(spec), size) ??
            granularityDisabledReason(size, chosen)
          }
        />
      )}
    </>
  )

  return (
    <Shell isChanged={!!(picked.timeRange || picked.granularity)}>
      <SharedHeader
        title={dashboard.displayName}
        about={answered && <p className="mt-2 text-sm text-muted-foreground">{datesLine(answered, timeZone)}</p>}
      >
        {age && loading && <span className="text-xs text-muted-foreground">{t`Updating…`}</span>}
        {age && !loading && <AnswerTime computedAt={age.computedAt} />}
        {chart.allowDateChanges && controls()}
      </SharedHeader>
      {rendered && (
        <div className="h-[min(70vh,40rem)] min-h-96">
          <SharedTileBody renderedTile={rendered} granularity={granularity} timeZone={timeZone} asked={asked} alone />
        </div>
      )}
    </Shell>
  )
}
