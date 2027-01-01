import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import { type RenderedTile, TileHeaderSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { reasonMessage } from '@/lib/error-reasons'
import { granularityDisabledReason } from '@/lib/granularity'
import { tsToDate } from '@/lib/timestamp'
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
  asked,
  isGuess = false,
  alone = false,
  age,
}: {
  renderedTile: RenderedTile
  granularity: Granularity
  timeZone: string
  // The range that was asked for, from a whole bucket on, and by its name if it has one. An average counts its empty
  // days.
  asked?: TimeRange
  // Whether it is a dashboard's own as this page works it out. The server doesn't say which it took, so the axis isn't
  // filled out to it.
  isGuess?: boolean
  // Whether it is the one chart of a page, which has its title and has no board around it.
  alone?: boolean
  age?: AnswerAge
}) => {
  if (!renderedTile.tile) return null
  const tile = alone
    ? { ...renderedTile.tile, header: create(TileHeaderSchema, { hideTitle: true }) }
    : renderedTile.tile

  if (tile.content.case === 'markdown') {
    return <DashboardMarkdownTile tile={tile} />
  }
  if (isUnreadableTile(tile)) return <DashboardUnreadableTile tile={tile} />

  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  const outcome = renderedTile.outcome
  const madeAt = (outcome.case === 'result' && tsToDate(outcome.value.computedAt)) || undefined
  const failure = outcome.case === 'errorMessage' ? outcome.value : null
  const coveredRange = asked && answeredRange(asked, madeAt)
  // The server's own words name what it was asked, not what to change, and are in English.
  const refusedReason = () => {
    if (renderedTile.errorReason === ErrorReason.PERMISSION_DENIED && listsPeople(spec)) {
      return t`This chart lists people, so it isn't shown here.`
    }
    if (renderedTile.errorReason === ErrorReason.SAVED_EVENT_DELETED)
      return t`This chart counts an event that was deleted.`
    const boardReason = boardBlockedReason(spec, granularity)
    // Alone, it had its rows by day if the dates had room for them.
    if (boardReason && alone) return granularityDisabledReason(Granularity.DAY, asked)
    return boardReason ?? weekdayHourRangeReason(spec?.insightType, asked)
  }

  return (
    <TileShell tile={tile} flag={age ? <TileAnswerAge age={age} /> : null}>
      <InsightTileView
        readOnly
        tile={tile}
        spec={spec}
        result={outcome.case === 'result' ? outcome.value.result : { case: undefined, value: undefined }}
        eventNames={outcome.case === 'result' ? outcome.value.eventNames : undefined}
        error={failure && (reasonMessage(ErrorReason[renderedTile.errorReason]) ?? failure)}
        limitReason={failure ? refusedReason() : undefined}
        granularity={granularity}
        timeZone={timeZone}
        fillRange={!isGuess && emptyReadsAsZero(spec) ? coveredRange : undefined}
        coveredRange={coveredRange}
        counted={asked && madeAt && { range: asked, at: madeAt }}
        compact
        alone={alone}
      />
    </TileShell>
  )
}
