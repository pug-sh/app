import { useEffect } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { splitsByLastStep } from '@/lib/query-limits'
import { findStep, splitOf } from '../../insights/breakdown-step'

/**
 * Looks for the step of each funnel that was split before its events were read, and so goes by the last one until then
 * (see useBreakdownStep). `onFind` gets it with the very tile and query that were looked at. Answers which tiles still wait
 * for theirs: not one where really no other step has the properties.
 */
export const useMissingSteps = (
  tiles: readonly DashboardTile[],
  onFind: (tile: DashboardTile, spec: InsightQuerySpec, step: number) => void,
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
  const waiting = stepless
    .map(({ tile, spec, kinds, properties }) => ({
      tile,
      spec,
      step: findStep(kinds.map(schemaOf), properties, loading),
    }))
    .filter(({ spec, step }) => step !== spec.events.length)

  useEffect(() => {
    for (const { tile, spec, step } of waiting) if (step !== undefined) onFind(tile, spec, step)
  })

  return new Set(waiting.map(({ tile }) => tile.id))
}
