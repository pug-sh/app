import { clone, create, equals } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  ComparePeriod,
  type DashboardTile,
  InsightTileContentSchema,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import IncludeCookielessToggle from '@/components/include-cookieless-toggle'
import { OptionChip } from '@/components/option-chip'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type EventFilterEntry, useEventFilters } from '@/hooks/use-event-filters'
import { useFilterState } from '@/hooks/use-filter-state'
import { useGlobalFilterSchema } from '@/hooks/use-global-filter-schema'
import { useEventNamer, useSavedEvents } from '@/hooks/use-saved-events'
import { useUnseen } from '@/hooks/use-unseen'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { isSavedKind } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import { ensureFilterSchemaAtom, filterSchemaAtom, filterSchemaErrorAtom } from '../../events/filter-schema.atoms'
import { openedStep, useBreakdownStep } from '../../insights/breakdown-step'
import { BreakdownStepChip } from '../../insights/breakdown-step-chip'
import { ColumnsMenu } from '../../insights/columns-menu'
import { eventCapNotice, eventShapeCap, insightTypes } from '../../insights/constants'
import { InsightsRowAggregationControls } from '../../insights/controls'
import { cookielessAffectsQuery, cookielessBlockedReason, isPersonBasedInsight } from '../../insights/cookieless'
import { askedRows, rowsFor, rowsMeasure } from '../../insights/event-rows'
import { parseFormula } from '../../insights/formula'
import { RowVisibilityToggle } from '../../insights/formula-editor'
import { useFormulas } from '../../insights/formula-state'
import { FunnelControls } from '../../insights/funnel-controls'
import { MapControls } from '../../insights/map-controls'
import { asksForValues, formDays, isOpenEnded, useRetentionOptions } from '../../insights/retention-options'
import { flowEventKinds, flowFilterKinds } from '../../insights/user-flow'
import { UserFlowControls } from '../../insights/user-flow-controls'
import { usualRangeNeeds } from '../../insights/usual-range'
import { weekdayHourBlockedReason } from '../../insights/weekday-hour-view'
import { compareBlockedReason } from '../compare-query'
import {
  askedFormulas,
  buildInsightSpec,
  choseBots,
  getInsightEditorDefaults,
  sameApartFrom,
  specHasIncompleteNumericAggregation,
} from '../query'
import { DEFAULT_DASHBOARD_TILE_VIEW_MODE, isPinnedViewMode, PINNED_VIEW_MODE, specForView } from '../tile-settings'
import { InsightFields } from './insight-fields'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

type DataTabProps = {
  tile: DashboardTile
  // `found` marks what is no edit, as Pug adds it by itself: the bots that a tile needs and was saved without. With
  // `opening`, nobody has edited the tile's query before.
  onPatch: (patch: Partial<DashboardTile>, opening?: boolean, found?: boolean) => void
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
  const isTrends = insightType === InsightType.TRENDS
  // Rows past the type's shape are dropped before the first spec, so opening such a tile writes nothing either. Rows
  // past a limit stay: the tile names the limit, and whoever opened it picks which to remove.
  const eventFilters = useEventFilters(defaults.eventEntries.slice(0, eventShapeCap(defaults.insightType)))
  const formulas = useFormulas(defaults.formulas, eventFilters.filtersAtom, isTrends)
  const retention = useRetentionOptions(defaults.retention)
  const filterState = useFilterState(defaults.propFilters)
  const [breakdowns, setBreakdowns] = useState<string[]>(defaults.breakdowns)
  const [userFlowConfig, setUserFlowConfig] = useState(defaults.userFlowConfig)
  const [topK, setTopK] = useState(defaults.topK)
  const [map, setMap] = useState(defaults.map)
  const [includeCookieless, setIncludeCookieless] = useState(defaults.includeCookieless)
  // None until somebody uses the switch. Until then the tile keeps what was chosen before, which one with a saved event
  // tells only once the project's are known.
  const [pickedBots, setPickedBots] = useState<boolean>()
  const { events: savedEvents } = useSavedEvents(eventFilters.entries.some(({ kind }) => isSavedKind(kind)))
  const nameOf = useEventNamer()
  const savedSpec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  const [openedWith] = useState(savedSpec)
  const includeBots = pickedBots ?? choseBots(openedWith, savedEvents)
  const [funnelOptions, setFunnelOptions] = useState({
    conversionWindow: defaults.conversionWindow,
    includeStepTiming: defaults.includeStepTiming,
    sameProperties: defaults.sameProperties,
    includePoints: defaults.includePoints,
  })
  const [kept] = useState({
    breakdownLimit: defaults.breakdownLimit,
    savedGroups: defaults.savedGroups,
  })

  const isFunnel = insightType === InsightType.FUNNEL
  const isUserFlow = insightType === InsightType.USER_FLOW
  const isRetention = insightType === InsightType.RETENTION
  const hasFunnelViews = isFunnel && eventFilters.validEntries.length > 1
  const isHowOften = insightType === InsightType.HOW_OFTEN
  const retentionMeasure = rowsMeasure(insightType, eventFilters.entries)
  const addsUp = !!retentionMeasure

  // The hours of a week are a view of a trend, which the Display column picks, and a type of their own in the query.
  // A row that still waited for its event can bring a second one beside them, which makes the tile a line again.
  const savedType = savedSpec?.insightType
  const isWeekdayHour =
    isTrends &&
    savedType === InsightType.WEEKDAY_HOUR &&
    !weekdayHourBlockedReason({
      events: askedRows(insightType, eventFilters.entries),
      breakdowns,
      formulas: askedFormulas(insightType, eventFilters.entries, formulas.formulas),
    })
  const askedType = isWeekdayHour ? InsightType.WEEKDAY_HOUR : insightType

  // User flow names its events in fields of its own; every other insight type names them in its rows. Reading the rows
  // for a user-flow tile would intersect property keys across event rows it no longer displays and never sends,
  // silently truncating the property list with the event bar that would explain it off screen. Same rules as the
  // Insights page.
  const chartEventKinds = () =>
    isUserFlow ? flowEventKinds(userFlowConfig) : eventFilters.entries.map(entry => entry.kind)
  const filtersLookAtFirst = asksForValues(insightType, eventFilters.entries, retention.options)
  // Those whose properties the chart's filters read.
  const filteredKinds = () => {
    if (isUserFlow) return flowFilterKinds(userFlowConfig)
    return filtersLookAtFirst ? chartEventKinds().slice(0, 1) : chartEventKinds()
  }

  const {
    schema: globalSchema,
    anySchema,
    schemaOf,
    schemaError: globalSchemaError,
    kindSchemas,
    kindError,
  } = useGlobalFilterSchema({
    baseSchema: schema,
    baseSchemaError: schemaError,
    selectedEventKinds: filteredKinds(),
  })
  const { breakdownStep, isUpToPug, pickBreakdownStep, onSplit } = useBreakdownStep({
    rows: eventFilters.validEntries,
    breakdowns,
    schemaOf,
    loading: !kindSchemas && !kindError,
    opened: openedStep(defaults, defaults.eventEntries),
    written: savedSpec,
  })
  const unseen = useUnseen(
    retentionMeasure === RetentionMeasure.RETURN_ON_SPEND
      ? [...chartEventKinds(), retention.options.spend.kind]
      : chartEventKinds(),
  )

  const spec = useMemo(
    () =>
      buildInsightSpec({
        insightType: askedType,
        entries: eventFilters.entries,
        formulas: formulas.formulas,
        propFilters: filterState.propFilters,
        breakdowns,
        breakdownStep,
        userFlowConfig,
        topK,
        map,
        retention: retention.options,
        includeCookieless,
        includeBots,
        saved: savedEvents,
        // The Display column's, so it is read off the tile when that is written.
        includeUsualRange: false,
        ...funnelOptions,
        ...kept,
      }),
    [
      kept,
      askedType,
      eventFilters.entries,
      formulas.formulas,
      filterState.propFilters,
      breakdowns,
      breakdownStep,
      userFlowConfig,
      topK,
      map,
      retention.options,
      includeCookieless,
      includeBots,
      savedEvents,
      funnelOptions,
    ],
  )
  const botsForced = specReadsBotOnlyData(spec, savedEvents)

  // Opening a tile writes nothing: the first spec is the editor's reading of the saved one, not the saved one. Except
  // bots a tile reads only with them, which a tile saved without them would never show. For a saved event that is once
  // the project's are known, which can be later.
  const [openedSpec] = useState(spec)
  const edited = useRef(false)
  const typeBefore = useRef(savedType)
  useEffect(() => {
    const typeChanged = typeBefore.current !== savedType
    typeBefore.current = savedType
    if (tile.content.case !== 'insight') return
    const upToPug = { breakdownStep: isUpToPug, includeBots: pickedBots === undefined }
    const asOpened = !edited.current && sameApartFrom(upToPug, spec, openedSpec)
    if (asOpened && (!botsForced || savedSpec?.includeBots)) return
    edited.current = !asOpened
    // The Display column went to the hours of a week or away from them, and wrote the query with the view. Or the
    // dashboard found the step of its split, and wrote it.
    if ((typeChanged || isUpToPug) && savedSpec && equals(InsightQuerySpecSchema, spec, savedSpec)) return
    const asked = clone(InsightQuerySpecSchema, spec)
    // It goes for good with a second event, as the query can't hold it beside one.
    asked.includeUsualRange = !!savedSpec?.includeUsualRange && !usualRangeNeeds(spec)
    const patch: Partial<DashboardTile> = {
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, { spec: specForView(asked, tile.viewMode) }),
      },
    }
    // Both directions, or the tile strands: a pinned view is the only one its insight type can
    // take, and no other insight type can render it. Switching away used to leave viewMode on SANKEY.
    const pinnedViewMode = PINNED_VIEW_MODE[askedType]
    if (pinnedViewMode !== undefined) {
      if (tile.viewMode !== pinnedViewMode) patch.viewMode = pinnedViewMode
    } else if (isPinnedViewMode(tile.viewMode)) {
      patch.viewMode = DEFAULT_DASHBOARD_TILE_VIEW_MODE
    }
    const found = asOpened || (!!savedSpec && sameApartFrom(upToPug, asked, savedSpec))
    // The Display column can have written it meanwhile, which is an edit that Undo has to take back.
    onPatch(patch, asOpened && savedSpec === openedWith, found)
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
    // because the Display column offers a user-flow tile no view but Sankey, and changes the query itself
    // with the view that asks another one.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see comment above
  }, [spec])

  // A type that takes fewer events keeps the first ones (see rowsFor). The rest go with the switch, in one write: an
  // effect would first put every event under the new type in the draft, and would cut a tile that is only opened.
  const changeInsightType = (next: InsightType) => {
    if (next === insightType) return
    setInsightType(next)
    const { entries, validEntries, reset } = eventFilters
    const rows = rowsFor(next, entries, insightType)
    if (rows === entries) return
    reset(rows)
    const notice = validEntries.length > rows.length && eventCapNotice(next)
    if (notice) toast.warning(notice, { id: 'event-cap' })
  }

  const splitBy = (next: string[]) => {
    onSplit(next)
    setBreakdowns(next)
  }

  const hasFormulas =
    isTrends &&
    formulas.formulas.some(formula => 'node' in parseFormula(formula.expression, eventFilters.entries.length))
  // Per-event measure picker (Total events / Unique users / Sum / ...). Only TRENDS
  // supports every one of them; retention has its own for its second event, sessions and how often for their one row,
  // and a funnel always uses total counts.
  // With a formula, the eye that hides the row.
  const renderRowExtra = useMemo(() => {
    if (!isTrends && !isRetention && !isHowOften && insightType !== InsightType.SESSION_STATS) return undefined
    return (entry: EventFilterEntry, rowSchema: GetFilterSchemaResponse | null, rowSchemaError: string | null) => (
      <>
        <InsightsRowAggregationControls
          insightType={askedType}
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
    askedType,
    isTrends,
    isRetention,
    isHowOften,
    hasFormulas,
    eventFilters.filtersAtom,
    eventFilters.setAggregation,
    eventFilters.setAggregationProperty,
    eventFilters.setHidden,
    retention.optionsAtom,
  ])

  const cookielessMatters = cookielessAffectsQuery({
    insightType,
    entries: askedRows(insightType, eventFilters.entries),
    topK,
    map,
  })
  const cookielessBlocked = cookielessBlockedReason(insightType)

  return (
    <div className="space-y-4">
      <Section label={t`Insight type`}>
        <div className="flex flex-wrap items-center gap-2">
          <OptionChip label={t`insight`} options={insightTypes()} value={insightType} onChange={changeInsightType} />
          {hasFunnelViews ? (
            <OptionChip
              label={t`view`}
              options={[
                { label: t`Conversion`, value: 'conversion' },
                { label: t`Over time`, value: 'over-time' },
              ]}
              value={funnelOptions.includePoints ? 'over-time' : 'conversion'}
              onChange={view => setFunnelOptions(last => ({ ...last, includePoints: view === 'over-time' }))}
            />
          ) : null}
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
            asksWho
            schema={schema}
            schemaError={schemaError}
            events={schema?.events}
            unseen={unseen}
          />
        ) : null}
        {insightType === InsightType.MAP ? (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <MapControls map={map} onChange={setMap} schema={globalSchema} schemaError={globalSchemaError} />
          </div>
        ) : null}
        <InsightFields
          insightType={askedType}
          schema={schema}
          schemaError={schemaError}
          globalSchema={globalSchema}
          globalSchemaError={globalSchemaError}
          eventFilters={eventFilters}
          filterState={filterState}
          breakdowns={breakdowns}
          // One step of a funnel is enough to have it.
          breakdownSchema={isFunnel ? anySchema : globalSchema}
          breakdownStep={
            isFunnel && breakdowns.length > 0 && eventFilters.validEntries.length > 1 ? (
              <BreakdownStepChip
                rows={eventFilters.validEntries}
                breakdowns={breakdowns}
                schemaOf={schemaOf}
                nameOf={nameOf}
                value={breakdownStep}
                onChange={pickBreakdownStep}
              />
            ) : null
          }
          addBreakdown={property => splitBy([...breakdowns, property])}
          removeBreakdown={property => splitBy(breakdowns.filter(other => other !== property))}
          renderRowExtra={renderRowExtra}
          topKEditor={{ value: topK, onChange: setTopK }}
          formulas={formulas}
          retention={retention}
          unseen={unseen}
        />
        {isFunnel && (
          <FunnelControls
            options={funnelOptions}
            onChange={setFunnelOptions}
            overTime={hasFunnelViews && funnelOptions.includePoints ? { granularity } : undefined}
            kindSchemas={kindSchemas}
            kindError={kindError}
          />
        )}
        {specHasIncompleteNumericAggregation(spec) ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <Trans>Select a property to run this aggregation.</Trans>
          </p>
        ) : null}
      </Section>

      <div className="flex flex-wrap items-center gap-2">
        {cookielessMatters || cookielessBlocked ? (
          <IncludeCookielessToggle
            includeCookieless={includeCookieless}
            personBased={isPersonBasedInsight(insightType, topK)}
            addsUp={addsUp}
            byTry={spec.sameProperties.length > 0}
            blocked={cookielessBlocked}
            onChange={setIncludeCookieless}
          />
        ) : null}
        <IncludeBotsToggle includeBots={includeBots} forced={botsForced} onChange={setPickedBots} />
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
