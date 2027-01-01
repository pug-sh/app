import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType, RetentionMeasure } from '@/api/genproto/shared/insights/v1/insights_pb'
import { BreakdownBuilder, BreakdownChip, EventFilterBar, FilterBuilder, FilterChip } from '@/components/event-filters'
import type { EventFilterEntry, EventFiltersController } from '@/hooks/use-event-filters'
import type { FilterStateController } from '@/hooks/use-filter-state'
import { getSeriesColor } from '@/lib/event-colors'
import { limitReached, QUERY_LIMITS } from '@/lib/query-limits'
import { eventCapReason, eventEntryCap } from '../../insights/constants'
import { askedRows, rowsMeasure, takesAnyEvent, takesSavedEvents } from '../../insights/event-rows'
import { AddFormulaButton, FormulaRows } from '../../insights/formula-editor'
import type { FormulasController } from '../../insights/formula-state'
import { eventRowColors } from '../../insights/helpers'
import { noBreakdownYet } from '../../insights/new-and-lost'
import { asksForValues, formDays, type RetentionOptionsController } from '../../insights/retention-options'
import { optionsHint, totalsRowNames } from '../../insights/retention-totals'
import { FiltersLookAtA, RetentionTotalsHint, RowsHint } from '../../insights/retention-totals-hint'
import { SessionsHint } from '../../insights/sessions-hint'
import { SpendRow } from '../../insights/spend-row'
import type { TopKState } from '../../insights/top-k'
import { TopKControls } from '../../insights/top-k-controls'
import { notWithWeekdayHour } from '../../insights/weekday-hour-view'

export type InsightFieldsProps = {
  insightType: InsightType
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  globalSchema: GetFilterSchemaResponse | null
  globalSchemaError: string | null
  eventFilters: EventFiltersController
  filterState: FilterStateController
  breakdowns: string[]
  breakdownSchema: GetFilterSchemaResponse | null
  // Which step of a funnel its breakdowns go by.
  breakdownStep?: ReactNode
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
  retention: RetentionOptionsController
  unseen: readonly string[]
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
  breakdownSchema,
  breakdownStep,
  addBreakdown,
  removeBreakdown,
  topKEditor,
  renderRowExtra,
  formulas,
  retention,
  unseen,
}: InsightFieldsProps) => {
  const isRetention = insightType === InsightType.RETENTION
  const retentionMeasure = rowsMeasure(insightType, eventFilters.entries)
  const addsUp = !!retentionMeasure
  const ofSpend = retentionMeasure === RetentionMeasure.RETURN_ON_SPEND
  const { join } = retention.options
  const retentionDays = formDays(eventFilters.entries, retention.options)
  const isUserFlow = insightType === InsightType.USER_FLOW
  const isTopK = insightType === InsightType.TOP_K
  const isMap = insightType === InsightType.MAP
  const isHowOften = insightType === InsightType.HOW_OFTEN
  const isNewAndLost = insightType === InsightType.NEW_AND_LOST
  const { propFilters, addFilter, updateFilter, removeFilter } = filterState

  const maxEvents = eventEntryCap(insightType)
  const sentRows = askedRows(insightType, eventFilters.entries)
  const rows = sentRows.length
  const formulaEditor = insightType === InsightType.TRENDS ? formulas : undefined
  const getEventColor = (eventName: string) => getSeriesColor(eventName).dot
  // It has none yet, and those of the chart before it are back with that one.
  const splits = isNewAndLost ? [] : breakdowns
  const breakdownsOff = () => {
    if (insightType === InsightType.WEEKDAY_HOUR) return { reason: notWithWeekdayHour() }
    if (isNewAndLost) return { reason: noBreakdownYet() }
    return breakdowns.length >= 5 ? { reason: t`Up to 5 breakdowns` } : undefined
  }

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
              anyEvent={isRetention}
              allowAnyEvent={takesAnyEvent(insightType)}
              onlyRow={insightType === InsightType.SESSION_STATS}
              seriesColors={eventRowColors(eventFilters.entries, sentRows, insightType)}
              getEventColor={getEventColor}
              unseen={unseen}
              offersSaved={takesSavedEvents(insightType)}
              renderRowExtra={renderRowExtra}
              maxEvents={maxEvents}
              capReason={eventCapReason(insightType)}
              extraRows={
                <>
                  {formulaEditor ? <FormulaRows formulas={formulaEditor} rows={rows} /> : null}
                  {ofSpend ? (
                    <SpendRow
                      retention={retention}
                      breakdowns={breakdowns}
                      events={schema?.events}
                      schema={schema}
                      schemaError={schemaError}
                      getEventColor={getEventColor}
                      unseen={unseen}
                    />
                  ) : null}
                </>
              }
              addActions={formulaEditor && rows > 0 ? <AddFormulaButton formulas={formulaEditor} /> : null}
            />
            {isRetention && !addsUp ? (
              <RowsHint
                more={
                  <>
                    <Trans>Use up to two events: people start with A and come back with B.</Trans>
                    {asksForValues(insightType, eventFilters.entries, retention.options) ? <FiltersLookAtA /> : null}
                  </>
                }
              >
                {optionsHint(join, retentionDays) ?? <Trans>Retention supports up to 2 events.</Trans>}
              </RowsHint>
            ) : null}
            {addsUp ? <RetentionTotalsHint join={join} days={retentionDays} ofSpend={ofSpend} /> : null}
            {insightType === InsightType.SESSION_STATS ? <SessionsHint /> : null}
            {isTopK || isMap ? (
              <RowsHint
                more={
                  isMap
                    ? t`Optionally scope the map to a single event (with per-event filters). Without a scope, all events participate.`
                    : t`Optionally scope the ranking to a single event (with per-event filters). Without a scope, all events participate.`
                }
              >
                <Trans>Event scope is optional.</Trans>
              </RowsHint>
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
          visitsOf={schema}
          onAdd={addFilter}
          disabled={limitReached(propFilters.length, QUERY_LIMITS.groupFilters, 'filters')}
        />
        {/* Breakdowns don't apply to top-k or map (the dimension is the breakdown), how often or user flow. */}
        {!isTopK && !isMap && !isUserFlow && !isHowOften && (
          <>
            {propFilters.length > 0 || splits.length > 0 ? <span className="mx-0.5 h-4 w-px bg-border" /> : null}
            {splits.map(property => (
              <BreakdownChip key={property} property={property} onRemove={() => removeBreakdown(property)} />
            ))}
            {breakdownStep}
            <BreakdownBuilder
              schema={breakdownSchema}
              schemaError={globalSchemaError}
              breakdowns={splits}
              onAdd={addBreakdown}
              onRemove={removeBreakdown}
              disabled={breakdownsOff()}
            />
          </>
        )}
      </div>
    </div>
  )
}
