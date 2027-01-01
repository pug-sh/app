import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useEffect, useState } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { FilterBuilder } from '@/components/event-filters/filter-builder'
import { FilterChip } from '@/components/event-filters/filter-chip'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { arrivalsAtom, fetchSchemaForKind } from '@/hooks/use-global-filter-schema'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { isSavedKind, kindsOf } from '@/lib/saved-events'
import { commonDashboardSchema, dashboardEventKinds } from './dashboard-filters'

export const DashboardFilterBar = ({
  tiles,
  filters,
  onChange,
}: {
  tiles: DashboardTile[]
  filters: readonly ActiveFilter[]
  onChange: (filters: ActiveFilter[]) => void
}) => {
  const rpc = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const arrivals = useAtomValue(arrivalsAtom)
  const [attempt, setAttempt] = useState(0)
  // Schemas load when the picker first opens: one per event on the board, for a filter most views never add.
  const [wanted, setWanted] = useState(false)
  const kinds = dashboardEventKinds(tiles)
  const saved = useSavedEvents(wanted && kinds.some(isSavedKind))
  // What each saved event counts, or null until all of them are known.
  const counted = kinds.map(kind => kindsOf(kind, saved.events))
  const isKnown = !counted.includes(null)
  const kindsKey = JSON.stringify(isKnown ? [...new Set(counted.flat())] : null)
  const projectId = headers?.['x-project-id'] ?? ''
  const key = JSON.stringify([projectId, kindsKey, attempt])
  const [result, setResult] = useState<{
    key: string
    // What the events on the board have in common, or null where that didn't load.
    schema: GetFilterSchemaResponse | null
    project?: GetFilterSchemaResponse
  } | null>(null)

  useEffect(() => {
    const asked = JSON.parse(kindsKey) as string[] | null
    if (!headers || !wanted || !asked) return
    let cancelled = false
    const fetchKind = (kind: string) =>
      fetchSchemaForKind(kind, rpc, headers, { force: attempt > 0 }).catch(err => {
        console.error(`Filter schema failed for event kind "${kind}":`, err)
        throw err
      })
    // A partial intersection could offer properties unavailable to a failed event kind.
    void Promise.all(['', ...asked].map(fetchKind)).then(
      ([base, ...schemas]) => {
        if (!cancelled) setResult({ key, schema: commonDashboardSchema(base, schemas), project: base })
      },
      () => {
        if (!cancelled) setResult({ key, schema: null })
      },
    )
    return () => {
      cancelled = true
    }
  }, [rpc, headers, kindsKey, key, attempt, wanted, arrivals])

  const current = result?.key === key ? result : null
  let picker = (
    <FilterBuilder
      schema={current?.schema ?? null}
      schemaError={null}
      visitsOf={current?.project}
      onOpen={() => setWanted(true)}
      onAdd={filter => onChange([...filters, filter])}
      disabled={limitReached(filters.length, QUERY_LIMITS.groupFilters, 'filters')}
    />
  )
  if ((current && !current.schema) || (wanted && !isKnown && saved.failed)) {
    const retry = () => {
      if (saved.failed) void saved.retry()
      setAttempt(value => value + 1)
    }
    picker = (
      <button type="button" className="text-xs text-negative" onClick={retry}>
        <Trans>Could not load filters. Retry</Trans>
      </button>
    )
  }

  return (
    <div className="flex min-h-7 flex-wrap items-center gap-2" role="group" aria-label={t`Dashboard filters`}>
      {filters.map((filter, index) => (
        <FilterChip
          key={`${filter.source}:${filter.property}:${index}`}
          filter={filter}
          onUpdate={next => onChange(filters.map((value, i) => (i === index ? next : value)))}
          onRemove={() => onChange(filters.filter((_, i) => i !== index))}
        />
      ))}
      {picker}
      {filters.length > 0 ? (
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground"
          onClick={() => onChange([])}
        >
          <Trans>Clear all</Trans>
        </button>
      ) : null}
    </div>
  )
}
