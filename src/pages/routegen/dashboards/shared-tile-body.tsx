import { t } from '@lingui/core/macro'
import { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import type { RenderedTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { reasonMessage } from '@/lib/error-reasons'
import { alignRangeStart } from '@/lib/granularity'
import { answeredRange, emptyReadsAsZero } from '../insights/helpers'
import { boardBlockedReason } from '../insights/retention-days'
import { listsPeople } from '../insights/top-k'
import { weekdayHourRangeReason } from '../insights/weekday-hour-view'
import { TileAnswerAge } from './answer-age'
import { InsightTileView } from './insight-tile-view'
import type { AnswerAge } from './stored-answers'
import { isUnreadableTile } from './tile-settings'
import { DashboardMarkdownTile, DashboardUnreadableTile, TileShell } from './tiles'

// Read-only body for a server-pre-rendered tile on the public shared dashboard.
// Markdown renders the same as the authenticated view; insight tiles render the
// pre-computed QueryResponse through InsightTileView (no fetching).
export const SharedTileBody = ({
  renderedTile,
  granularity,
  timeZone,
  timeRange,
  savedRange,
  age,
}: {
  renderedTile: RenderedTile
  granularity: Granularity
  timeZone: string
  // The range the viewer picked. The server resolves a default one itself and doesn't say which.
  timeRange?: TimeRange
  // The default as this page works it out, whose empty days an average counts.
  savedRange?: TimeRange
  age?: AnswerAge
}) => {
  const tile = renderedTile.tile
  if (!tile) return null

  if (tile.content.case === 'markdown') {
    return <DashboardMarkdownTile tile={tile} />
  }
  if (isUnreadableTile(tile)) return <DashboardUnreadableTile tile={tile} />

  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  const outcome = renderedTile.outcome
  const computedAt = outcome.case === 'result' ? outcome.value.computedAt : undefined
  const failure = outcome.case === 'errorMessage' ? outcome.value : null
  // The range that was asked for, the same for every tile. A picked one starts on a whole bucket.
  const asked = timeRange ? { from: alignRangeStart(timeRange, granularity, timeZone), to: timeRange.to } : savedRange
  // The server's own words name what it was asked, not what to change, and are in English.
  const refusedReason = () => {
    if (renderedTile.errorReason === ErrorReason.PERMISSION_DENIED && listsPeople(spec)) {
      return t`This chart lists people, so it isn't shown here.`
    }
    return boardBlockedReason(spec, granularity) ?? weekdayHourRangeReason(spec?.insightType, asked)
  }

  return (
    <TileShell tile={tile} flag={age ? <TileAnswerAge age={age} /> : null}>
      <InsightTileView
        tile={tile}
        spec={spec}
        result={outcome.case === 'result' ? outcome.value.result : { case: undefined, value: undefined }}
        error={failure && (reasonMessage(ErrorReason[renderedTile.errorReason]) ?? failure)}
        limitReason={failure ? refusedReason() : undefined}
        granularity={granularity}
        timeZone={timeZone}
        fillRange={timeRange && emptyReadsAsZero(spec) ? answeredRange(timeRange, computedAt) : undefined}
        coveredRange={asked && answeredRange(asked, computedAt)}
        compact
      />
    </TileShell>
  )
}
