import { create, equals } from '@bufbuild/protobuf'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  ComparePeriod,
  type DashboardTile,
  DashboardTileViewMode,
  InsightTileContentSchema,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import IncludeCookielessToggle from '@/components/include-cookieless-toggle'
import { OptionChip } from '@/components/option-chip'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type EventFilterEntry, useEventFilters } from '@/hooks/use-event-filters'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { cn } from '@/lib/utils'
import { ensureFilterSchemaAtom, filterSchemaAtom, filterSchemaErrorAtom } from '../../events/filter-schema.atoms'
import { eventCapNotice, eventEntryCap, INSIGHT_TYPES, isIncompleteNumericAggregation } from '../../insights/constants'
import { InsightsRowAggregationControls } from '../../insights/controls'
import { cookielessAffectsQuery, isPersonBasedInsight } from '../../insights/cookieless'
import { parseFormula } from '../../insights/formula'
import { RowVisibilityToggle } from '../../insights/formula-editor'
import { useFormulas } from '../../insights/formula-state'
import { MapControls } from '../../insights/map-controls'
import { UserFlowControls } from '../../insights/user-flow-controls'
import { compareBlockedReason } from '../compare-query'
import { buildInsightSpec, getInsightEditorDefaults } from '../query'
import { DEFAULT_DASHBOARD_TILE_VIEW_MODE } from '../tile-settings'
import { InsightFields } from './insight-fields'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

type DataTabProps = {
  tile: DashboardTile
  // `opening` marks what a tile writes as it opens (bots a crawler tile was saved without), which is no edit.
  onPatch: (patch: Partial<DashboardTile>, opening?: boolean) => void
}

// Each insight type puts something different in this section, and "Events" is actively wrong for
// the two that carry none.
const sectionLabel = (insightType: InsightType) => {
  if (insightType === InsightType.TOP_K) return 'Ranking'
  if (insightType === InsightType.USER_FLOW) return 'Flow'
  if (insightType === InsightType.MAP) return 'Map'
  return 'Events'
}

// The view a tile is pinned to by its insight type: the type's only renderer, and one no other
// insight type can draw. Keyed off the type so the two directions of the reconciliation below
// (pin on switch-to, release on switch-away) cannot fall out of step.
const PINNED_VIEW_MODE: Partial<Record<InsightType, DashboardTileViewMode>> = {
  [InsightType.USER_FLOW]: DashboardTileViewMode.SANKEY,
  [InsightType.MAP]: DashboardTileViewMode.MAP,
}

const PINNED_VIEW_MODES = new Set(Object.values(PINNED_VIEW_MODE))

export const DataTab = (props: DataTabProps) => {
  // Remount on tile change so useEventFilters/useFilterState re-seed cleanly.
  return <DataTabInner key={props.tile.id} {...props} />
}

const DataTabInner = ({ tile, onPatch }: DataTabProps) => {
  if (tile.content.case === 'markdown') return <MarkdownDataTab tile={tile} onPatch={onPatch} />
  return <InsightDataTab tile={tile} onPatch={onPatch} />
}

const InsightDataTab = ({ tile, onPatch }: DataTabProps) => {
  const ensureSchema = useSetAtom(ensureFilterSchemaAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  useEffect(() => {
    ensureSchema()
  }, [ensureSchema])

  const defaults = useMemo(() => getInsightEditorDefaults(tile), [tile])
  const [insightType, setInsightType] = useState(defaults.insightType)
  // Rows past the type's cap go before the first spec, so opening such a tile writes nothing either.
  const eventFilters = useEventFilters(defaults.eventEntries.slice(0, eventEntryCap(defaults.insightType)))
  // Unless they are past a chart's limit, saved over MCP or before the limits: the server would refuse to draw that
  // tile, and the board to be saved with it, so the cut goes into the draft as the tile opens, and says so.
  const [openedPastLimit] = useState(() => {
    const cap = eventEntryCap(defaults.insightType)
    if (cap === undefined || defaults.eventEntries.length <= cap) return undefined
    return eventCapNotice(defaults.insightType)
  })
  useEffect(() => {
    if (openedPastLimit) toast.warning(openedPastLimit, { id: 'event-cap' })
  }, [openedPastLimit])
  const formulas = useFormulas(defaults.formulas, eventFilters.filtersAtom)
  const filterState = useFilterState(defaults.propFilters)
  const [breakdowns, setBreakdowns] = useState<string[]>(defaults.breakdowns)
  const [userFlowConfig, setUserFlowConfig] = useState(defaults.userFlowConfig)
  const [topK, setTopK] = useState(defaults.topK)
  const [map, setMap] = useState(defaults.map)
  const [includeCookieless, setIncludeCookieless] = useState(defaults.includeCookieless)
  const [includeBots, setIncludeBots] = useState(defaults.includeBots)
  const [kept] = useState({ breakdownLimit: defaults.breakdownLimit, conversionWindow: defaults.conversionWindow })

  // Truncate leftover event rows when switching to an insight type with a smaller event cap (retention = 2,
  // top-k and map = 1, funnel = 20). See eventEntryCap. The server would refuse to draw that tile and the
  // board to be saved with it, so the shorter rows go into the draft.
  const store = useStore()
  const { filtersAtom, reset: resetEntries } = eventFilters
  useEffect(() => {
    const cap = eventEntryCap(insightType)
    if (cap === undefined) return
    const entries = store.get(filtersAtom)
    if (entries.length <= cap) return
    resetEntries(entries.slice(0, cap))
    const notice = eventCapNotice(insightType)
    if (notice) toast.warning(notice, { id: 'event-cap' })
  }, [insightType, store, filtersAtom, resetEntries])

  const isUserFlow = insightType === InsightType.USER_FLOW

  // User flow narrows by its scope event, if it has one; every other insight type narrows by the
  // events in its rows. Reading the rows for a user-flow tile would intersect property keys across
  // event rows it no longer displays and never sends, silently truncating the property list with
  // the event bar that would explain it off screen. Same rule as the Insights page.
  const schemaEventKinds = () => {
    if (!isUserFlow) return eventFilters.entries.map(entry => entry.kind)
    return userFlowConfig.scope.kind ? [userFlowConfig.scope.kind] : []
  }

  const { schema: globalSchema, schemaError: globalSchemaError } = useGlobalFilterSchema({
    baseSchema: schema,
    baseSchemaError: schemaError,
    selectedEventKinds: schemaEventKinds(),
  })

  const spec = useMemo(
    () =>
      buildInsightSpec({
        insightType,
        validEntries: eventFilters.validEntries,
        formulas: formulas.formulas,
        propFilters: filterState.propFilters,
        breakdowns,
        userFlowConfig,
        topK,
        map,
        includeCookieless,
        includeBots,
        ...kept,
      }),
    [
      kept,
      insightType,
      eventFilters.validEntries,
      formulas.formulas,
      filterState.propFilters,
      breakdowns,
      userFlowConfig,
      topK,
      map,
      includeCookieless,
      includeBots,
    ],
  )
  const botsForced = specReadsBotOnlyData(spec)

  // Opening a tile writes nothing: the first spec is the editor's reading of the saved one, not the saved one. Except
  // bots a tile reads only with them, which a tile saved without them would never show, and rows past a chart's limit.
  const [openedSpec] = useState(spec)
  const edited = useRef(
    (botsForced && tile.content.case === 'insight' && !tile.content.value.spec?.includeBots) ||
      openedPastLimit !== undefined,
  )
  const opening = useRef(true)
  useEffect(() => {
    const opened = opening.current
    opening.current = false
    if (tile.content.case !== 'insight') return
    if (!edited.current && equals(InsightQuerySpecSchema, spec, openedSpec)) return
    edited.current = true
    const patch: Partial<DashboardTile> = {
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec }) },
    }
    // Both directions, or the tile strands: Sankey and Map are each the only view their insight
    // type can take, and the only one no other insight type can render. Switching away used to
    // leave viewMode on SANKEY.
    const pinnedViewMode = PINNED_VIEW_MODE[insightType]
    if (pinnedViewMode !== undefined) {
      if (tile.viewMode !== pinnedViewMode) patch.viewMode = pinnedViewMode
    } else if (PINNED_VIEW_MODES.has(tile.viewMode)) {
      patch.viewMode = DEFAULT_DASHBOARD_TILE_VIEW_MODE
    }
    onPatch(patch, opened)
    // Keyed on `spec`, which every editor input feeds. Exclude `tile` and `onPatch`: this fires
    // only on editor-state changes, not on parent re-renders that produce a new tile object
    // identity. In-place mutation of the same tile from outside the panel will not re-seed local
    // editor state. DataTab is keyed by tile.id, and the panel by undo and redo, so those re-seed cleanly.
    //
    // The viewMode reconciliation above reads `tile.viewMode` as a decision input, not just as a
    // guard, so it is worth being explicit that the exclusion is still safe: React rebuilds this
    // closure every render and only *runs* the newest one, so the read is never stale, and the
    // patch lands synchronously in the draft the `tile` prop derives from. What the
    // exclusion does mean is that the reconciliation is fire-and-forget: a viewMode changed from
    // outside this column is not corrected until some editor state here changes. Harmless only
    // because the Display column offers a user-flow tile no view but Sankey.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see comment above
  }, [spec])

  const addBreakdown = (property: string) => {
    setBreakdowns(current => (current.includes(property) || current.length >= 5 ? current : [...current, property]))
  }
  const removeBreakdown = (property: string) => {
    setBreakdowns(current => current.filter(p => p !== property))
  }

  const hasFormulas = formulas.formulas.some(
    formula => 'node' in parseFormula(formula.expression, eventFilters.validEntries.length),
  )
  // Per-event measure picker (Total events / Unique users / Sum / ...). Only TRENDS
  // supports per-event aggregation; funnel and retention always use total counts. With a formula, the eye that hides
  // the row.
  const renderRowExtra = useMemo(() => {
    if (insightType !== InsightType.TRENDS) return undefined
    return (entry: EventFilterEntry, rowSchema: GetFilterSchemaResponse | null, rowSchemaError: string | null) => (
      <>
        <InsightsRowAggregationControls
          entry={entry}
          rowSchema={rowSchema}
          rowSchemaError={rowSchemaError}
          filtersAtom={eventFilters.filtersAtom}
          setAggregation={eventFilters.setAggregation}
          setAggregationProperty={eventFilters.setAggregationProperty}
        />
        {hasFormulas ? (
          <RowVisibilityToggle
            hidden={entry.hidden === true}
            onChange={hidden => eventFilters.setHidden(entry.id, hidden)}
          />
        ) : null}
      </>
    )
  }, [
    insightType,
    hasFormulas,
    eventFilters.filtersAtom,
    eventFilters.setAggregation,
    eventFilters.setAggregationProperty,
    eventFilters.setHidden,
  ])

  const hasIncompleteNumericAggregation = useMemo(
    () =>
      insightType === InsightType.TRENDS &&
      eventFilters.validEntries.some(entry =>
        isIncompleteNumericAggregation(entry.aggregation, entry.aggregationProperty),
      ),
    [insightType, eventFilters.validEntries],
  )

  const cookielessMatters = cookielessAffectsQuery({
    insightType,
    entries: eventFilters.validEntries,
    topK,
    map,
  })

  return (
    <div className="space-y-4">
      <Section label="Insight type">
        <OptionChip
          label="insight"
          options={INSIGHT_TYPES}
          value={insightType}
          onChange={next => setInsightType(next)}
        />
      </Section>

      <Section label={sectionLabel(insightType)}>
        {insightType === InsightType.USER_FLOW ? (
          <UserFlowControls
            config={userFlowConfig}
            onChange={setUserFlowConfig}
            schema={schema}
            schemaError={schemaError}
            events={schema?.events}
          />
        ) : null}
        {insightType === InsightType.MAP ? (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <MapControls map={map} onChange={setMap} schema={globalSchema} schemaError={globalSchemaError} />
          </div>
        ) : null}
        <InsightFields
          insightType={insightType}
          schema={schema}
          schemaError={schemaError}
          globalSchema={globalSchema}
          globalSchemaError={globalSchemaError}
          eventFilters={eventFilters}
          filterState={filterState}
          breakdowns={breakdowns}
          addBreakdown={addBreakdown}
          removeBreakdown={removeBreakdown}
          renderRowExtra={renderRowExtra}
          topKEditor={{ value: topK, onChange: setTopK }}
          formulas={formulas}
        />
        {hasIncompleteNumericAggregation ? (
          <p className="mt-2 text-xs text-muted-foreground">Select a numeric property to run this aggregation.</p>
        ) : null}
      </Section>

      <div className="flex flex-wrap items-center gap-2">
        {cookielessMatters ? (
          <IncludeCookielessToggle
            includeCookieless={includeCookieless}
            personBased={isPersonBasedInsight(insightType, topK)}
            onChange={setIncludeCookieless}
          />
        ) : null}
        <IncludeBotsToggle includeBots={includeBots} forced={botsForced} onChange={setIncludeBots} />
        {tileOptionApplicability(tile).showCompareOption ? (
          <>
            <span className="mx-0.5 h-4 w-px bg-border" />
            <CompareCheckbox
              compare={tile.compare}
              blockedReason={compareBlockedReason(tile.viewMode, spec)}
              onChange={compare => onPatch({ compare })}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}

// A blocked comparison reads unchecked because the tile draws without it; the stored choice returns
// once the tile qualifies again.
const CompareCheckbox = ({
  compare,
  blockedReason,
  onChange,
}: {
  compare: ComparePeriod
  blockedReason: string | null
  onChange: (compare: ComparePeriod) => void
}) => {
  const control = (
    <span className={cn('flex items-center gap-2 text-xs', blockedReason && 'text-faint')}>
      <Checkbox
        id="tile-compare-prior"
        checked={compare === ComparePeriod.PRIOR && !blockedReason}
        disabled={blockedReason != null}
        onCheckedChange={checked => onChange(checked ? ComparePeriod.PRIOR : ComparePeriod.UNSPECIFIED)}
      />
      <label htmlFor="tile-compare-prior">Compare to prior period</label>
    </span>
  )
  if (!blockedReason) return control
  return (
    <Tooltip>
      <TooltipTrigger render={control} />
      <TooltipContent className="text-xs">{blockedReason}</TooltipContent>
    </Tooltip>
  )
}

const MarkdownDataTab = ({ tile, onPatch }: DataTabProps) => {
  if (tile.content.case !== 'markdown') return null
  const body = tile.content.value.body
  return (
    <Section label="Body">
      <textarea
        className="h-48 w-full rounded-md border border-border bg-background p-2 text-sm"
        value={body}
        onChange={e =>
          onPatch({
            content: { case: 'markdown', value: create(MarkdownTileContentSchema, { body: e.target.value }) },
          })
        }
      />
    </Section>
  )
}
