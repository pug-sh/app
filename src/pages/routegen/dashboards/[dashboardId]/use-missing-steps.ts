import { useAtomValue } from 'jotai'
import { useEffect } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { savedEventsAtom } from '@/data/saved-events.atoms'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { withNeededBots } from '@/lib/crawlers'
import { splitsByLastStep } from '@/lib/query-limits'
import { hasSavedEvent } from '@/lib/saved-events'
import { findStep, splitOf, withStep } from '../../insights/breakdown-step'

/**
 * Looks for the step of each funnel that was split before its events were read, and so goes by the last one until then
 * (see useBreakdownStep). `onFind` gets the very tile that was looked at, and its query by that step. Answers which tiles
 * still wait for theirs: not one where really no other step has the properties.
 *
 * A tile can be saved once it has its step. Its settings, which add the bots that a saved event needs, can be closed then.
 * So the query comes with those bots, and not before the project's list tells of them.
 */
export const useMissingSteps = (
  tiles: readonly DashboardTile[],
  onFind: (tile: DashboardTile, spec: InsightQuerySpec) => void,
): ReadonlySet<string> => {
  const stepless = tiles.flatMap(tile => {
    const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
    return spec && splitsByLastStep(spec) ? { tile, spec, ...splitOf(spec) } : []
  })
  const { schemaOf, kindSchemas, kindError } = useGlobalFilterSchema({
    baseSchema: null,
    baseSchemaError: null,
    selectedEventKinds: stepless.flatMap(({ kinds }) => kinds),
  })
  const loading = !kindSchemas && !kindError
  // Read along with the properties. There once the saved events are known, or can't be.
  const listed = useAtomValue(savedEventsAtom)
  const waiting = stepless
    .map(({ tile, spec, kinds, properties }) => ({
      tile,
      spec,
      step: hasSavedEvent(spec) && !listed ? undefined : findStep(kinds.map(schemaOf), properties, loading),
    }))
    .filter(({ spec, step }) => step !== spec.events.length)

  useEffect(() => {
    for (const { tile, spec, step } of waiting) {
      if (step !== undefined) onFind(tile, withNeededBots(withStep(spec, step), listed?.events))
    }
  })

  return new Set(waiting.map(({ tile }) => tile.id))
}
