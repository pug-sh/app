import { clearField, clone, create, equals, fromJson, isFieldSet, type Message, toJsonString } from '@bufbuild/protobuf'
import { isReflectList, isReflectMessage, type ReflectMessage, reflect } from '@bufbuild/protobuf/reflect'
import {
  type VisualizationOptions,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { keepsFieldRules } from '@/lib/query-limits'
import type { ViewMode } from './constants'
import type { TimingPlot } from './funnel-timing'

/** How a chart is drawn, beside what it asks: all that was picked, also for kinds of charts that aren't shown now. */
export interface Look {
  view: ViewMode
  // Undefined where none is set.
  options: VisualizationOptions | undefined
  funnelView: 'conversion' | 'timing'
  timingPlot: TimingPlot
  timelineOpen: boolean
}

export const PLAIN_LOOK: Look = {
  view: 'line',
  options: undefined,
  funnelView: 'conversion',
  timingPlot: 'violin',
  timelineOpen: false,
}

/** What the look of a chart depends on. Its type is the form's and the address's, where sessions are one of their own. */
export type Chart = Pick<InsightQuerySpec, 'insightType' | 'includePoints'>

type Use = 'format' | 'dates' | 'trend' | 'room'

// What each option is for. It names all of them, so one that the server adds fails the type check until it is here.
const USE_OF: Record<Exclude<keyof VisualizationOptions, keyof Message>, Use> = {
  yAxisFormat: 'format',
  decimals: 'format',
  prefix: 'format',
  suffix: 'format',
  // Drawn over the line of a funnel too.
  goalLines: 'dates',
  trendLine: 'dates',
  rollingWindow: 'trend',
  runningTotal: 'trend',
  percentStack: 'trend',
  logScale: 'trend',
  zeroBaseline: 'trend',
  // These only save room in a small tile. Insights has the room, and no button that brings a hidden legend back.
  hideLegend: 'room',
  legendPosition: 'room',
  hidePieLabels: 'room',
  hideSparkline: 'room',
}

const { TRENDS, SESSION_STATS, WEEKDAY_HOUR, FUNNEL, NEW_AND_LOST, HOW_OFTEN, TOP_K, MAP } = InsightType

/** Whether a chart has a menu of views. The hours of a week are one of a trend's. */
export const hasViews = ({ insightType }: Chart) => [TRENDS, SESSION_STATS, WEEKDAY_HOUR].includes(insightType)

const isOverTime = ({ insightType, includePoints }: Chart) => insightType === FUNNEL && includePoints

const usesOf = (chart: Chart): Use[] => {
  if (hasViews(chart)) return ['format', 'dates', 'trend']
  if (isOverTime(chart)) return ['dates']
  return [HOW_OFTEN, TOP_K, MAP].includes(chart.insightType) ? ['format'] : []
}

// What was set back is as good as never set. A number never is: no decimals is a choice, and so is a target of 0.
const clearDefaults = (message: ReflectMessage) => {
  for (const field of message.fields) {
    const value = message.get(field)
    if (isReflectList(value)) {
      for (const item of value) if (isReflectMessage(item)) clearDefaults(item)
    }
    if (value === false || value === '' || (field.fieldKind === 'enum' && value === 0)) message.clear(field)
  }
}

const optionsFor = (uses: Use[], options: VisualizationOptions | undefined) => {
  if (!options) return undefined
  const own = clone(VisualizationOptionsSchema, options)
  clearDefaults(reflect(VisualizationOptionsSchema, own))
  for (const field of VisualizationOptionsSchema.fields) {
    if (!uses.includes(USE_OF[field.localName as keyof typeof USE_OF])) clearField(own, field)
  }
  return VisualizationOptionsSchema.fields.some(field => isFieldSet(own, field)) ? own : undefined
}

/** The options after a change to some of them, where `undefined` takes one out. */
export const withOptions = (options: VisualizationOptions | undefined, next: Partial<VisualizationOptions>) =>
  optionsFor(['format', 'dates', 'trend'], { ...(options ?? create(VisualizationOptionsSchema)), ...next })

/** Only how the numbers are printed. */
export const formatOnly = (options: VisualizationOptions | undefined) => optionsFor(['format'], options)

/** What a kind of chart has of a look. The address of one has that and no more. */
export const lookOf = (chart: Chart, look: Look): Look => {
  const isFunnel = chart.insightType === FUNNEL
  const hasDates = hasViews(chart) || isOverTime(chart) || chart.insightType === NEW_AND_LOST
  return {
    view: hasViews(chart) ? look.view : PLAIN_LOOK.view,
    options: optionsFor(usesOf(chart), look.options),
    funnelView: isFunnel ? look.funnelView : PLAIN_LOOK.funnelView,
    timingPlot: isFunnel ? look.timingPlot : PLAIN_LOOK.timingPlot,
    timelineOpen: hasDates && look.timelineOpen,
  }
}

/** A look without how its numbers are printed, for a chart whose numbers are of something else. */
export const withoutFormat = (look: Look): Look => ({ ...look, options: optionsFor(['dates', 'trend'], look.options) })

const sameOptions = (a: VisualizationOptions | undefined, b: VisualizationOptions | undefined) =>
  a === b || (!!a && !!b && equals(VisualizationOptionsSchema, a, b))

export const isSameLook = (a: Look, b: Look) =>
  a.view === b.view &&
  a.funnelView === b.funnelView &&
  a.timingPlot === b.timingPlot &&
  a.timelineOpen === b.timelineOpen &&
  sameOptions(a.options, b.options)

/** The options as an address has them, short: an enum is a number there. */
export const writeOptions = (options: VisualizationOptions) =>
  toJsonString(VisualizationOptionsSchema, options, { enumAsInteger: true })

// What the server refuses of an option beside another. look.test.ts asks the server's own rules about every two.
const { logScale, zeroBaseline, rollingWindow, runningTotal } = VisualizationOptionsSchema.field
const EXCLUDE_EACH_OTHER = [
  [logScale, zeroBaseline],
  [rollingWindow, runningTotal],
]

// By the name that we write it under: the proto's own name would be read too, and bring a list a second time.
const isOption = ([name, value]: [string, unknown]) => {
  if (!VisualizationOptionsSchema.fields.some(({ jsonName }) => jsonName === name)) return false
  try {
    const option = fromJson(VisualizationOptionsSchema, { [name]: value } as Parameters<typeof fromJson>[1])
    return keepsFieldRules(reflect(VisualizationOptionsSchema, option))
  } catch {
    return false
  }
}

/**
 * The options that a chart has in an address, and whether those are all that it says. One that can't be read, or that
 * the server would refuse, goes alone.
 */
export const readOptions = (chart: Chart, written: unknown) => {
  const uses = usesOf(chart)
  if (uses.length === 0) return { options: undefined, isWhole: true }
  const isObject = typeof written === 'object' && written !== null && !Array.isArray(written)
  const entries = isObject ? Object.entries(written) : []
  const taken = entries.filter(isOption)
  const read = fromJson(VisualizationOptionsSchema, Object.fromEntries(taken))
  clearDefaults(reflect(VisualizationOptionsSchema, read))
  const refused = EXCLUDE_EACH_OTHER.filter(pair => pair.every(field => isFieldSet(read, field)))
  for (const field of refused.flat()) clearField(read, field)
  return {
    options: optionsFor(uses, read),
    isWhole: isObject && taken.length === entries.length && refused.length === 0,
  }
}

/**
 * What the numbers of a chart are of, each once: an event's count, the sum of a property, a formula. Not who they are
 * of, which its splits and filters say, nor the rows that it hides.
 */
export const measuresOf = ({ session, topK, map, events, formulas }: InsightQuerySpec) => {
  const ranked = topK ?? map
  if (session) return [JSON.stringify([session.scope?.kind ?? '', session.metric])]
  if (ranked) return [JSON.stringify([ranked.scope?.kind ?? '', ranked.metric, ranked.metricProperty])]
  const rows = events.map(({ event, aggregation, aggregationProperty, percentile }) => [
    event?.kind ?? '',
    aggregation,
    aggregationProperty,
    percentile,
  ])
  const shown = rows.filter((_, row) => !events[row].hidden)
  return [...shown, ...formulas.map(({ expression }) => [expression, rows])].map(measure => JSON.stringify(measure))
}

/** Whether every number of a chart is one of these. */
export const isMeasuredAs = (spec: InsightQuerySpec, measures: readonly string[]) =>
  measuresOf(spec).every(measure => measures.includes(measure))
