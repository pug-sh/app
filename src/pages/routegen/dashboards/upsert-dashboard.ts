import { clone, create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  type Dashboard,
  type DashboardsServiceUpsertRequest,
  DashboardsServiceUpsertRequestSchema,
  type DashboardTile,
  type DashboardTileInput,
  DashboardTileInputSchema,
  InsightTileContentSchema,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { limitViolation } from '@/lib/query-limits'
import { isIncompleteNumericAggregation } from '../insights/constants'
import { formulaError } from '../insights/formula-state'
import { totalsMissing } from '../insights/retention-totals'
import { untitledTile } from './constants'
import { tilePosition } from './draft-state'
import { isUnreadableTile } from './tile-settings'

// Strip server-assigned fields and copy the rest into a DashboardTileInput.
// Local-only draft ids (prefixed "draft-") are sent as empty so the server
// inserts them; real ids are sent through for the update path.
export const tileToInput = (tile: DashboardTile): DashboardTileInput => {
  const input = {
    id: tile.id.startsWith('draft-') ? '' : tile.id,
    displayName: tile.displayName,
    description: tile.description,
    position: tilePosition(tile),
  }
  // The server keeps the rest as it is stored.
  if (isUnreadableTile(tile)) {
    return create(DashboardTileInputSchema, { ...input, content: { case: 'unreadable', value: {} } })
  }
  return create(DashboardTileInputSchema, {
    ...input,
    content:
      tile.content.case === 'insight'
        ? { case: 'insight', value: clone(InsightTileContentSchema, tile.content.value) }
        : tile.content.case === 'markdown'
          ? { case: 'markdown', value: clone(MarkdownTileContentSchema, tile.content.value) }
          : { case: undefined },
    viewMode: tile.viewMode,
    compare: tile.compare,
    thresholds: tile.thresholds,
    header: tile.header,
    visualization: tile.visualization,
  })
}

// The first tile with an event whose Sum, Average, Min or Max has no property. The request validator refuses
// those in any insight type, and the editor can leave one behind (a measure picked before its property), so
// a save checks the draft first and points at the tile instead of sending a request that can only fail.
export const tileMissingAggregationProperty = (draft: Pick<Dashboard, 'tiles'>) =>
  draft.tiles.find(
    tile =>
      tile.content.case === 'insight' &&
      (tile.content.value.spec?.events ?? []).some(event =>
        isIncompleteNumericAggregation(event.aggregation, event.aggregationProperty),
      ),
  )

// The first tile whose retention lacks this to be added up, which the server refuses.
const tileLacking = (draft: Pick<Dashboard, 'tiles'>, lacks: ReturnType<typeof totalsMissing>) =>
  draft.tiles.find(tile => tile.content.case === 'insight' && totalsMissing(tile.content.value.spec) === lacks)

// The first tile with a formula that won't parse, which the server would refuse too, and what is wrong with it.
export const tileWithInvalidFormula = (draft: Pick<Dashboard, 'tiles'>) => {
  for (const tile of draft.tiles) {
    const error = tile.content.case === 'insight' ? formulaError(tile.content.value.spec) : undefined
    if (error) return { tile, error }
  }
  return undefined
}

// The first tile whose query breaks a limit the server would refuse the save on too, and that limit in plain words.
export const tileOverQueryLimit = (draft: Pick<Dashboard, 'tiles'>) => {
  for (const tile of draft.tiles) {
    const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
    const reason = spec && limitViolation(InsightQuerySpecSchema, spec)
    if (reason) return { tile, reason }
  }
  return undefined
}

// The first tile the server would refuse, and what to say about it.
export const unsavableTile = (draft: Pick<Dashboard, 'tiles'>) => {
  const nameOf = (tile: DashboardTile) => tile.displayName.trim() || untitledTile()
  const lacking = tileLacking(draft, 'events')
  if (lacking) {
    const name = nameOf(lacking)
    return { tile: lacking, error: t`Pick both events in ${name}` }
  }
  const spendless = tileLacking(draft, 'spend')
  if (spendless) {
    const name = nameOf(spendless)
    return { tile: spendless, error: t`Pick the event to divide by in ${name}` }
  }
  const incomplete = tileMissingAggregationProperty(draft) ?? tileLacking(draft, 'property')
  if (incomplete) {
    const name = nameOf(incomplete)
    return { tile: incomplete, error: t`Select a numeric property for the aggregation in ${name}` }
  }
  const broken = tileWithInvalidFormula(draft)
  if (broken) {
    const { tile, error } = broken
    const name = nameOf(tile)
    return { tile, error: t`Fix the formula in ${name}. ${error}` }
  }
  const over = tileOverQueryLimit(draft)
  if (!over) return undefined
  const { tile, reason } = over
  const name = nameOf(tile)
  return { tile, error: t`Fix the query in ${name}. ${reason}.` }
}

// `base` is the dashboard as the editor last read it: the server refuses the save if it has changed since. Without
// one, the save goes over any change.
export const buildUpsertRequest = (draft: Dashboard, base?: Dashboard): DashboardsServiceUpsertRequest =>
  create(DashboardsServiceUpsertRequestSchema, {
    id: draft.id,
    expectedUpdateTime: base?.updateTime,
    displayName: draft.displayName,
    description: draft.description,
    defaultTimeRange: draft.defaultTimeRange,
    defaultGranularity: draft.defaultGranularity,
    tiles: draft.tiles.map(tileToInput),
  })
