import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { BreakdownBuilder, BreakdownChip, EventFilterBar, FilterBuilder, FilterChip } from '@/components/event-filters'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { EventFilterEntry, EventFiltersController } from '@/hooks/use-event-filters'
import type { FilterStateController } from '@/hooks/use-filter-state'
import { getSeriesColor } from '@/lib/event-colors'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { eventCapReason, eventEntryCap } from '../../insights/constants'
import { rowsMeasure } from '../../insights/event-rows'
import { AddFormulaButton, FormulaRows } from '../../insights/formula-editor'
import type { FormulasController } from '../../insights/formula-state'
import { eventRowColors } from '../../insights/helpers'
import { totalsRowNames } from '../../insights/retention-totals'
import { RetentionTotalsHint } from '../../insights/retention-totals-hint'
import type { TopKState } from '../../insights/top-k'
import { TopKControls } from '../../insights/top-k-controls'

export type InsightFieldsProps = {
  insightType: InsightType
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  globalSchema: GetFilterSchemaResponse | null
  globalSchemaError: string | null
  eventFilters: EventFiltersController
  filterState: FilterStateController
  breakdowns: string[]
  addBreakdown: (property: string) => void
  removeBreakdown: (property: string) => void
  // Paired so the top-k editor is wired all-or-nothing (passing only one half
  // would silently render no controls).
  topKEditor?: { value: TopKState; onChange: (next: TopKState) => void }
  renderRowExtra?: (
    entry: EventFilterEntry,
    rowSchema: GetFilterSchemaResponse | null,
    rowSchemaError: string | null,
  ) => ReactNode
  formulas?: FormulasController
}

export const InsightFields = ({
  insightType,
  schema,
  schemaError,
  globalSchema,
  globalSchemaError,
  eventFilters,
  filterState,
  breakdowns,
  addBreakdown,
  removeBreakdown,
  topKEditor,
  renderRowExtra,
  formulas,
}: InsightFieldsProps) => {
  const isRetention = insightType === InsightType.RETENTION
  const addsUp = !!rowsMeasure(insightType, eventFilters.entries)
  const isUserFlow = insightType === InsightType.USER_FLOW
  const isTopK = insightType === InsightType.TOP_K
  const isMap = insightType === InsightType.MAP
  const { propFilters, addFilter, updateFilter, removeFilter } = filterState

  const maxEvents = eventEntryCap(insightType)
  const rows = eventFilters.validEntries.length
  const formulaEditor = insightType === InsightType.TRENDS ? formulas : undefined

  return (
    <div className="space-y-3">
      {/* User-flow has its own controls (rendered by the parent); it shows no event bar here. */}
      {!isUserFlow ? (
        <>
          {isTopK && topKEditor ? (
            <div className="flex flex-wrap items-center gap-2">
              <TopKControls
                topK={topKEditor.value}
                onChange={topKEditor.onChange}
                schema={globalSchema}
                schemaError={globalSchemaError}
              />
            </div>
          ) : null}
          <div className="space-y-1">
            <EventFilterBar
              filtersAtom={eventFilters.filtersAtom}
              events={schema?.events}
              schema={schema}
              schemaError={schemaError}
              showLetters={!isTopK && !isMap && !addsUp}
              rowNames={addsUp ? totalsRowNames() : undefined}
              seriesColors={eventRowColors(
                eventFilters.entries,
                eventFilters.validEntries,
                insightType === InsightType.TRENDS,
              )}
              getEventColor={eventName => getSeriesColor(eventName).dot}
              renderRowExtra={renderRowExtra}
              maxEvents={maxEvents}
              capReason={eventCapReason(insightType)}
              extraRows={formulaEditor ? <FormulaRows formulas={formulaEditor} rows={rows} /> : null}
              addActions={formulaEditor && rows > 0 ? <AddFormulaButton formulas={formulaEditor} /> : null}
            />
            {isRetention && !addsUp ? (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Tooltip>
                  <TooltipTrigger className="inline-flex cursor-help items-center">
                    <CircleHelp className="h-3.5 w-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-xs text-xs">
                    <Trans>Use up to two events: A defines the cohort entry event, B defines the return event.</Trans>
                  </TooltipContent>
                </Tooltip>
                <span>
                  <Trans>Retention supports up to 2 events.</Trans>
                </span>
              </div>
            ) : null}
            {addsUp ? <RetentionTotalsHint /> : null}
            {isTopK || isMap ? (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Tooltip>
                  <TooltipTrigger className="inline-flex cursor-help items-center">
                    <CircleHelp className="h-3.5 w-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-xs text-xs">
                    {isMap ? (
                      <Trans>
                        Optionally scope the map to a single event (with per-event filters). Without a scope, all events
                        participate.
                      </Trans>
                    ) : (
                      <Trans>
                        Optionally scope the ranking to a single event (with per-event filters). Without a scope, all
                        events participate.
                      </Trans>
                    )}
                  </TooltipContent>
                </Tooltip>
                <span>
                  <Trans>Event scope is optional.</Trans>
                </span>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {propFilters.map((filter, index) => (
          <FilterChip
            key={`filter-${index}`}
            filter={filter}
            onRemove={() => removeFilter(index)}
            onUpdate={next => updateFilter(index, next)}
          />
        ))}
        <FilterBuilder
          schema={globalSchema}
          schemaError={globalSchemaError}
          onAdd={addFilter}
          disabled={limitReached(propFilters.length, QUERY_LIMITS.groupFilters, 'filters')}
        />
        {/* Breakdowns don't apply to top-k or map (the dimension is the breakdown) or user flow. */}
        {!isTopK && !isMap && !isUserFlow && (
          <>
            {propFilters.length > 0 || breakdowns.length > 0 ? <span className="mx-0.5 h-4 w-px bg-border" /> : null}
            {breakdowns.map(property => (
              <BreakdownChip key={property} property={property} onRemove={() => removeBreakdown(property)} />
            ))}
            <BreakdownBuilder
              schema={globalSchema}
              schemaError={globalSchemaError}
              breakdowns={breakdowns}
              onAdd={addBreakdown}
              onRemove={removeBreakdown}
              disabled={breakdowns.length >= 5 ? { reason: t`Up to 5 breakdowns` } : undefined}
            />
          </>
        )}
      </div>
    </div>
  )
}
