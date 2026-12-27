import { create, equals } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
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
import { Granularity, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import IncludeCookielessToggle from '@/components/include-cookieless-toggle'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type EventFilterEntry, useEventFilters } from '@/hooks/use-event-filters'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { cn } from '@/lib/utils'
import { ensureFilterSchemaAtom, filterSchemaAtom, filterSchemaErrorAtom } from '../../events/filter-schema.atoms'
import { ColumnsMenu } from '../../insights/columns-menu'
import { eventCapNotice, eventShapeCap, isIncompleteNumericAggregation } from '../../insights/constants'
import { InsightsRowAggregationControls, InsightTypeChip } from '../../insights/controls'
import { cookielessAffectsQuery, isPersonBasedInsight } from '../../insights/cookieless'
import { rowsFor, rowsMeasure } from '../../insights/event-rows'
import { parseFormula } from '../../insights/formula'
import { RowVisibilityToggle } from '../../insights/formula-editor'
import { useFormulas } from '../../insights/formula-state'
import { MapControls } from '../../insights/map-controls'
import { asksForValues, formDays, isOpenEnded, useRetentionOptions } from '../../insights/retention-options'
import { fillIn, type RetentionShortcut } from '../../insights/retention-shortcuts'
import { UserFlowControls } from '../../insights/user-flow-controls'
import { pickBindings } from '../../overview/tile-bindings'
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
  // The board's, which the tile is drawn at.
  granularity?: Granularity
}

// Each insight type puts something different in this section, and "Events" is actively wrong for
// the two that carry none.
const sectionLabel = (insightType: InsightType) => {
  if (insightType === InsightType.TOP_K) return t`Ranking`
  if (insightType === InsightType.USER_FLOW) return t`Flow`
  if (insightType === InsightType.MAP) return t`Map`
  return t`Events`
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

const DataTabInner = (props: DataTabProps) => {
  if (props.tile.content.case === 'markdown') return <MarkdownDataTab {...props} />
  return <InsightDataTab {...props} />
}

const InsightDataTab = ({ tile, onPatch, granularity = Granularity.DAY }: DataTabProps) => {
  const ensureSchema = useSetAtom(ensureFilterSchemaAtom)
  const schema = useAtomValue(filterSchemaAtom)
  const schemaError = useAtomValue(filterSchemaErrorAtom)
  useEffect(() => {
    ensureSchema()
  }, [ensureSchema])

  const defaults = useMemo(() => getInsightEditorDefaults(tile), [tile])
  const [insightType, setInsightType] = useState(defaults.insightType)
  // Rows past the type's shape are dropped before the first spec, so opening such a tile writes nothing either. Rows
  // past a limit stay: the tile names the limit, and whoever opened it picks which to remove.
  const eventFilters = useEventFilters(defaults.eventEntries.slice(0, eventShapeCap(defaults.insightType)))
  const formulas = useFormulas(defaults.formulas, eventFilters.filtersAtom)
  const retention = useRetentionOptions(defaults.retention)
  const filterState = useFilterState(defaults.propFilters)
  const [breakdowns, setBreakdowns] = useState<string[]>(defaults.breakdowns)
  const [userFlowConfig, setUserFlowConfig] = useState(defaults.userFlowConfig)
  const [topK, setTopK] = useState(defaults.topK)
  const [map, setMap] = useState(defaults.map)
  const [includeCookieless, setIncludeCookieless] = useState(defaults.includeCookieless)
  const [includeBots, setIncludeBots] = useState(defaults.includeBots)
  const [kept] = useState({
    breakdownLimit: defaults.breakdownLimit,
    conversionWindow: defaults.conversionWindow,
    savedGroups: defaults.savedGroups,
  })

  const isUserFlow = insightType === InsightType.USER_FLOW
  const isTrends = insightType === InsightType.TRENDS
  const isRetention = insightType === InsightType.RETENTION
  const addsUp = !!rowsMeasure(insightType, eventFilters.entries)

  // User flow narrows by its scope event, if it has one; every other insight type narrows by the
  // events in its rows. Reading the rows for a user-flow tile would intersect property keys across
  // event rows it no longer displays and never sends, silently truncating the property list with
  // the event bar that would explain it off screen. Same rules as the Insights page.
  const schemaEventKinds = () => {
    if (isUserFlow) return userFlowConfig.scope.kind ? [userFlowConfig.scope.kind] : []
    const kinds = eventFilters.entries.map(entry => entry.kind)
    return asksForValues(insightType, eventFilters.entries, retention.options) ? kinds.slice(0, 1) : kinds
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
        entries: eventFilters.entries,
        formulas: formulas.formulas,
        propFilters: filterState.propFilters,
        breakdowns,
        userFlowConfig,
        topK,
        map,
        retention: retention.options,
        includeCookieless,
        includeBots,
        ...kept,
      }),
    [
      kept,
      insightType,
      eventFilters.entries,
      formulas.formulas,
      filterState.propFilters,
      breakdowns,
      userFlowConfig,
      topK,
      map,
      retention.options,
      includeCookieless,
      includeBots,
    ],
  )
  const botsForced = specReadsBotOnlyData(spec)

  // Opening a tile writes nothing: the first spec is the editor's reading of the saved one, not the saved one. Except
  // bots a tile reads only with them, which a tile saved without them would never show.
  const [openedSpec] = useState(spec)
  const edited = useRef(botsForced && tile.content.case === 'insight' && !tile.content.value.spec?.includeBots)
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

  // A type that takes fewer events keeps the first ones (see rowsFor). The rest go with the switch, in one write: an
  // effect would first put every event under the new type in the draft, and would cut a tile that is only opened.
  const changeInsightType = (next: InsightType) => {
    if (next === insightType) return
    setInsightType(next)
    const { entries, validEntries, reset } = eventFilters
    const rows = rowsFor(next, entries)
    if (rows === entries) return
    reset(rows)
    const notice = validEntries.length > rows.length && eventCapNotice(next)
    if (notice) toast.warning(notice, { id: 'event-cap' })
  }

  const takeShortcut = (shortcut: RetentionShortcut) => {
    const form = { insightType, entries: eventFilters.entries, breakdowns, retention: retention.options }
    const filled = fillIn(shortcut, form, pickBindings(schema?.events ?? []))
    setInsightType(filled.insightType)
    eventFilters.reset(filled.entries)
    setBreakdowns(filled.breakdowns)
    retention.update(filled.retention)
  }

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
  // supports every one of them; retention has its own for its second event, and a funnel always uses total counts.
  // With a formula, the eye that hides the row.
  const renderRowExtra = useMemo(() => {
    if (!isTrends && !isRetention) return undefined
    return (entry: EventFilterEntry, rowSchema: GetFilterSchemaResponse | null, rowSchemaError: string | null) => (
      <>
        <InsightsRowAggregationControls
          insightType={insightType}
          entry={entry}
          rowSchema={rowSchema}
          rowSchemaError={rowSchemaError}
          filtersAtom={eventFilters.filtersAtom}
          optionsAtom={retention.optionsAtom}
          setAggregation={eventFilters.setAggregation}
          setAggregationProperty={eventFilters.setAggregationProperty}
        />
        {hasFormulas && isTrends ? (
          <RowVisibilityToggle
            hidden={entry.hidden === true}
            onChange={hidden => eventFilters.setHidden(entry.id, hidden)}
          />
        ) : null}
      </>
    )
  }, [
    insightType,
    isTrends,
    isRetention,
    hasFormulas,
    eventFilters.filtersAtom,
    eventFilters.setAggregation,
    eventFilters.setAggregationProperty,
    eventFilters.setHidden,
    retention.optionsAtom,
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
      <Section label={t`Insight type`}>
        <div className="flex flex-wrap items-center gap-2">
          <InsightTypeChip
            value={insightType}
            onChange={changeInsightType}
            onShortcut={schema || schemaError ? takeShortcut : undefined}
          />
          {isRetention ? (
            <ColumnsMenu
              value={formDays(eventFilters.entries, retention.options)}
              onChange={retention.update}
              isOpenEnded={isOpenEnded(eventFilters.entries, retention.options)}
              granularity={granularity}
            />
          ) : null}
        </div>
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
          retention={retention}
        />
        {hasIncompleteNumericAggregation ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <Trans>Select a numeric property to run this aggregation.</Trans>
          </p>
        ) : null}
      </Section>

      <div className="flex flex-wrap items-center gap-2">
        {cookielessMatters ? (
          <IncludeCookielessToggle
            includeCookieless={includeCookieless}
            personBased={isPersonBasedInsight(insightType, topK)}
            addsUp={addsUp}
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
      <label htmlFor="tile-compare-prior">
        <Trans>Compare to prior period</Trans>
      </label>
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
    <Section label={t`Body`}>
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
