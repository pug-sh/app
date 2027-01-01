import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check } from 'lucide-react'
import { type CSSProperties, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { StepTiming } from '@/api/genproto/shared/insights/v1/insights_pb'
import { FunnelChart as VendoredFunnel } from '@/components/charts/funnel-chart'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { compactNumber } from '@/lib/format'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { durationSeconds } from '../funnel-options'
import { isOthersBreakdown, stepRates } from '../helpers'
import { likelyText } from '../likely-range'
import { type OncePer, percentWithout } from '../once-per'
import { groupsDiffer, type RealOrChance } from '../real-or-chance'
import { formatValue } from '../value-format'
import { boldLabelWidth, labelWidth, rootScale } from './helpers'
import { LaterStepLine } from './later-step-line'
import { WORD_BREAKS } from './name-lines'
import { ROW_BUTTON, rowButton, usePartMenu } from './part-menu'
import { useStepMenu } from './step-menu'

export interface FunnelSeriesData {
  label: string
  // The values of the split it is for.
  breakdown?: Record<string, string>
  steps: ReadonlyArray<{
    readonly name: string
    // Of its event where that isn't its name, as with a saved one. Its colour goes by it.
    readonly kind?: string
    // What the whole funnel calls it, where these are only some of its steps.
    readonly label?: string
    readonly count: number
    readonly timing?: StepTiming
  }>
  // Which step of the funnel the first of them is, where that isn't step 1.
  firstStep?: number
  // Set for whoever never got to the step that splits the funnel, to its name. They are in none of the parts.
  neverGotTo?: string
  color: string
}

// ── Single funnel ───────────────────────────────────────────────────────────

// Step names repeat whenever a funnel revisits an event, as in page_view, signup and page_view again. The vendored
// charts key what they draw by label, so make them unique.
export const uniqueStepLabels = (steps: readonly { readonly name: string; readonly label?: string }[]) => {
  const seen = new Map<string, number>()
  return steps.map(({ name, label = name }) => {
    const count = seen.get(label) ?? 0
    seen.set(label, count + 1)
    if (count === 0) return label
    return `${label} (${count + 1})`
  })
}

const DetailLine = ({ label, likely, children }: { label: ReactNode; likely?: string; children: ReactNode }) => (
  <>
    <div className="flex items-center justify-between gap-4">
      <span className="min-w-0 text-muted-foreground wrap-anywhere">{label}</span>
      <span className="shrink-0 tabular-nums">{children}</span>
    </div>
    {likely ? <p className="text-right text-muted-foreground tabular-nums">{likely}</p> : null}
  </>
)

// How many events of a step lack the property that the funnel counts once per.
const WithoutLine = ({ property, step }: { property: string; step: OncePer['steps'][number] }) => {
  const { skipped } = step
  const percent = percentWithout(step)
  const share = percent > 0 ? formatPercent(percent) : `<${formatPercent(1)}`
  const label = (
    <Trans>
      Without <span translate="no">{property}</span>
    </Trans>
  )
  return (
    <DetailLine label={label}>
      {plural(skipped, { one: `# event (${share})`, other: `# events (${share})` })}
    </DetailLine>
  )
}

// What its box says of a step, and a menu that has the counts already.
const StepNumbers = ({
  steps,
  at,
  oncePer,
  withoutCounts = false,
}: {
  steps: FunnelSeriesData['steps']
  at: number
  oncePer?: OncePer
  withoutCounts?: boolean
}) => {
  const { count } = steps[at]
  const { fromStart, fromPrevious } = stepRates(steps, at)
  // The first step is always everybody, so it has nothing to be a share of.
  const before = at > 0 ? { start: steps[0].count, previous: steps[at - 1].count } : undefined
  // The range holds for a share of people. The tries of one person are too much alike for it.
  const likely = (part: number, whole: number) => (oncePer ? undefined : likelyText(part, whole))
  const events = oncePer?.steps[at]
  return (
    <div className="space-y-0.5">
      {!withoutCounts && (
        <DetailLine label={<Trans context="how many got through a funnel">Completed</Trans>}>
          {compactNumber(count)}
        </DetailLine>
      )}
      <DetailLine label={<Trans>From start</Trans>} likely={before && likely(count, before.start)}>
        {formatPercent(fromStart, 1)}
      </DetailLine>
      {before && fromPrevious !== undefined && (
        <DetailLine label={<Trans>From previous</Trans>} likely={likely(count, before.previous)}>
          {formatPercent(fromPrevious, 1)}
        </DetailLine>
      )}
      {before && !withoutCounts && (
        <DetailLine label={<Trans>Drop-off</Trans>}>{compactNumber(before.previous - count)}</DetailLine>
      )}
      {oncePer && events && events.skipped > 0 && <WithoutLine property={oncePer.property} step={events} />}
    </div>
  )
}

const FunnelTiming = ({ steps, className }: { steps: FunnelSeriesData['steps']; className?: string }) => {
  const labels = uniqueStepLabels(steps)
  return (
    <div className={cn('mt-3 shrink-0 overflow-x-auto', className)}>
      <table className="w-full text-left text-xs">
        <caption className="pb-2 text-left font-medium">
          <Trans>Time from previous step</Trans>
        </caption>
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-2 font-medium">
              <Trans>Step</Trans>
            </th>
            <th scope="col" className="px-2 py-1 text-right font-medium last:pr-0">
              <Trans>Average</Trans>
            </th>
            <th scope="col" className="px-2 py-1 text-right font-medium last:pr-0">
              <Trans>Median</Trans>
            </th>
            <th scope="col" className="px-2 py-1 text-right font-medium last:pr-0">
              <Trans>95th percentile</Trans>
            </th>
          </tr>
        </thead>
        <tbody>
          {steps.slice(1).map(({ count, timing }, index) => (
            <tr key={labels[index + 1]} className="border-t border-border/50">
              <th
                scope="row"
                translate="no"
                className="max-w-40 truncate py-1.5 pr-2 font-normal"
                title={labels[index + 1]}
              >
                {labels[index + 1]}
              </th>
              {count > 0 ? (
                [timing?.avg, timing?.median, timing?.p95].map((duration, column) => {
                  const seconds = durationSeconds(duration)
                  return (
                    <td key={column} className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums last:pr-0">
                      {seconds === undefined
                        ? '–'
                        : formatValue(seconds, { kind: VisualizationOptions_YAxisFormat.DURATION_SECONDS }, 'full')}
                    </td>
                  )
                })
              ) : (
                <td colSpan={3} className="py-1.5 pl-2 text-right text-muted-foreground">
                  <Trans>No conversions</Trans>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// The vendored funnel lets a long name of a step run into the next one, and has no prop for it.
const NAMES =
  '[&_div:has(>.text-muted-foreground)]:w-full [&_.text-muted-foreground]:w-full [&_.text-muted-foreground]:px-0.5 [&_.text-muted-foreground]:text-center'
// It gives the counts and the names 16% of its height each, which is less than a line of text in a small tile.
const LEAST_HEIGHTS = '[&_div:has(>.font-semibold)]:min-h-6 [&_div:has(>.text-muted-foreground)]:min-h-5'
const NAME_LINES = {
  1: '[&_.text-muted-foreground]:truncate',
  2: '[&_.text-muted-foreground]:line-clamp-2 [&_.text-muted-foreground]:whitespace-normal [&_.text-muted-foreground]:wrap-anywhere',
}

// The vendored funnel draws the numbers of a step in its middle, however narrow the step is. These are the widest of
// them, in px. What doesn't fit into a step is left out, in every funnel of the chart alike.
const STEP_GAP = 4
const widestNumbers = (series: FunnelSeriesData[]) => {
  const counts = series.flatMap(({ steps }) => steps.map(({ count }) => labelWidth(compactNumber(count))))
  const shares = series.flatMap(({ steps }) => steps.map((_, i) => stepRates(steps, i).fromStart))
  const widest = (some: number[]) => Math.max(0, ...some.map(share => boldLabelWidth(formatPercent(share))))
  return {
    // Drawn at 14px, and measured at 12.
    count: (Math.max(0, ...counts) * 14) / 12,
    percentage: widest(shares),
    under100: widest(shares.filter(share => share < 100)),
  }
}

// Wraps the vendored funnel (src/components/charts); never edit that directory.
// It renders values, percentage and step name inline; the drop-off tooltip and
// the step palette are ours to inject through props.
const SingleFunnel = ({
  series,
  colorByStep,
  compact = false,
  nameLines,
  widest,
  showsTiming,
  oncePer,
}: {
  series: FunnelSeriesData
  colorByStep: boolean
  compact?: boolean
  // How many lines there is room for below the funnel. The box of a step has its whole name.
  nameLines: keyof typeof NAME_LINES
  widest: ReturnType<typeof widestNumbers>
  showsTiming: boolean
  oncePer?: OncePer
}) => {
  const { steps, color } = series
  const names = useMemo(() => uniqueStepLabels(steps), [steps])
  const box = useRef<HTMLDivElement>(null)
  const [pointed, setPointed] = useState<number | null>(null)
  const numbersOf = (step: number) => <StepNumbers steps={steps} at={step} oncePer={oncePer} withoutCounts />
  const boxOf = (step: number) => {
    // The middle of the step, in percent of the chart. Moving the box back by the same percent of its own width keeps it
    // at the step and inside the chart, however wide its names make it.
    const anchor = ((step + 0.5) / steps.length) * 100
    return (
      <div
        ref={box}
        className="pointer-events-none absolute top-0 z-30 w-max min-w-[150px] max-w-[min(100%,20rem)] rounded-lg border border-border bg-popover p-2.5 shadow-sm text-xs"
        style={{ left: `${anchor}%`, transform: `translateX(-${anchor}%)` }}
      >
        <p translate="no" className="font-medium text-foreground mb-1.5 wrap-anywhere">
          {steps[step].name}
        </p>
        <StepNumbers steps={steps} at={step} oncePer={oncePer} />
      </div>
    )
  }
  const { opened, buttons, menu } = useStepMenu({ series, names, numbersOf, boxOf, onPoint: setPointed, box })
  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)

  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const measure = () => setWidth(element.offsetWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const stepWidth = (width + STEP_GAP) / steps.length - STEP_GAP
  // Beside a number on either side. The chart has 0.75rem there around a percentage, which can do with less.
  const spaceBeside = (number: number) => Math.min(12 * rootScale(), (stepWidth - number) / 2)
  // 100% says the least, so it goes before the others do.
  const shows100 = spaceBeside(widest.percentage) >= 1
  const space = spaceBeside(shows100 ? widest.percentage : widest.under100)

  const stages = useMemo(
    () =>
      steps.map((step, i) => ({
        // Two lines break between the parts of a name, as those of the times do.
        label: nameLines === 1 ? names[i] : names[i].split(WORD_BREAKS).join('\u200b'),
        value: step.count,
        color: colorByStep ? getSeriesColor(step.kind ?? step.name, i).line : color,
      })),
    [steps, names, color, colorByStep, nameLines, themeRevision],
  )

  return (
    // Its steps are placed in pixels.
    <div
      ref={root}
      className={cn('relative', compact && (showsTiming ? 'min-h-28 flex-1' : 'h-full min-h-0'))}
      data-keeps-width
    >
      <div translate="no" className="contents">
        <VendoredFunnel
          // Isolated, or its numbers would lie over the page's filter bar. The box of a step may, so it is outside.
          className={cn(
            'isolate [&_.font-semibold]:font-medium [&_.rounded-full]:px-(--space) [&_.rounded-full:empty]:hidden',
            NAMES,
            NAME_LINES[nameLines],
            LEAST_HEIGHTS,
            // Any lower, a narrow tile would have the counts on the funnel and the names hanging out below it.
            compact ? 'h-full' : 'min-h-32',
          )}
          color={color}
          data={stages}
          formatPercentage={pct => (pct < 100 || shows100 ? formatPercent(pct) : '')}
          formatValue={compactNumber}
          gap={STEP_GAP}
          grid={{ bands: false }}
          hoveredIndex={opened ? opened.step : pointed}
          onHoverChange={setPointed}
          showPercentage={space >= 1}
          showValues={!compact && spaceBeside(widest.count) >= 1}
          style={{ ...(compact && { aspectRatio: 'auto' }), '--space': `${space}px` } as CSSProperties}
        />
      </div>
      {buttons}
      {menu}
      {/* Where a mouse pressed, the menu comes up right there, and a finger's menu has the numbers itself. */}
      {opened ? opened.box : pointed !== null && steps[pointed] && boxOf(pointed)}
    </div>
  )
}

// ── Chart (one funnel, or small multiples per breakdown split) ──────────────

export const FunnelChart = ({
  series,
  colorByStep,
  compact = false,
  oncePer,
  className,
}: {
  series: FunnelSeriesData[]
  colorByStep?: boolean
  compact?: boolean
  oncePer?: OncePer
  className?: string
}) => {
  // A theme can bring another font.
  const themeRevision = useAtomValue(themeRevisionAtom)
  const widest = useMemo(() => widestNumbers(series), [series, themeRevision])
  const [first, ...rest] = series
  if (!first || first.steps.length === 0) return null

  // One series has a colour for each step. With a breakdown each series has its own, to tell them apart.
  const useStepColors = colorByStep ?? rest.length === 0

  if (rest.length === 0) {
    const showsTiming = first.steps.slice(1).some(({ timing }) => timing)
    return (
      <div
        className={cn(
          compact ? 'flex h-full min-h-0 w-full flex-col' : 'mt-4 p-4',
          compact && showsTiming && 'overflow-auto',
          className,
        )}
      >
        <SingleFunnel
          series={first}
          colorByStep={useStepColors}
          compact={compact}
          nameLines={compact ? 1 : 2}
          widest={widest}
          showsTiming={showsTiming}
          oncePer={oncePer}
        />
        {/* On a phone the second line of a name reaches below the funnel. */}
        {showsTiming && <FunnelTiming steps={first.steps} className={compact ? undefined : 'mt-6'} />}
      </div>
    )
  }

  // Two beside each other where the numbers of both have room. Two or three steps take as much as four, or the funnels
  // would be small.
  const perStep = Math.max(48 * rootScale(), Math.max(widest.count, widest.percentage) + 2 + STEP_GAP)
  const least = Math.max(4, first.steps.length) * perStep

  // The vendored chart draws exactly one funnel, so a breakdown becomes small
  // multiples: each split keeps its own taper instead of sharing a bar group.
  return (
    <div
      className={cn('mt-4 grid gap-x-6 gap-y-4', className)}
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(max(50% - 1rem, min(100%, ${least}px)), 1fr))` }}
    >
      {series.map(s => (
        <div key={s.label} className="min-w-0">
          <div className="flex items-center gap-1.5 mb-1">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color }} />
            <span translate="no" className="text-xs font-medium truncate">
              {s.label}
            </span>
          </div>
          <SingleFunnel
            series={s}
            colorByStep={useStepColors}
            nameLines={1}
            widest={widest}
            showsTiming={false}
            oncePer={oncePer}
          />
          {s.steps.slice(1).some(({ timing }) => timing) && <FunnelTiming steps={s.steps} />}
        </div>
      ))}
    </div>
  )
}

// ── Breakdown view (small multiples + series list with checkboxes) ───────────

// Small multiples cost far more room than the grouped bars they replaced, so the
// default shows fewer splits; the list below toggles the rest in.
const DEFAULT_VISIBLE = 4

// What a split's rate is worth beside the others'.
const Word = ({ word, className }: { word: RealOrChance | undefined; className?: string }) =>
  word && (
    <span title={t`Compared with all the others together`} className={cn('shrink-0 text-xs', className)}>
      {word === 'real' ? t`likely real` : t`could be chance`}
    </span>
  )

// Whoever never got to the step that splits a funnel. They have no value to compare, and so no rate.
const NeverGotThere = ({ series, oncePer }: { series: FunnelSeriesData; oncePer?: OncePer }) => {
  const { label, neverGotTo, steps } = series
  const { leads, open, shown, menu } = usePartMenu('row')
  // It has the steps before that one.
  const part = useMemo(() => ({ funnel: { side: 'never' as const, step: steps.length + 1 } }), [steps])
  const isButton = useMemo(() => leads(part), [leads, part])
  return (
    <>
      <div
        className={cn(
          '-mx-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm px-2 py-2.5 text-muted-foreground',
          isButton && cn(ROW_BUTTON, 'transition-colors hover:bg-muted/40'),
        )}
        {...(isButton && rowButton(!!shown, (under, byKeyboard) => open(part, label, under, byKeyboard)))}
      >
        {/* In line with the parts, which have a box to tick. */}
        <span className="w-3.5 shrink-0" />
        <span className="min-w-0 flex-1 basis-56 truncate text-sm">
          <Trans>
            Never got to <span translate="no">{neverGotTo}</span>
          </Trans>
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-3 text-xs">
          {oncePer ? (
            <span translate="no" className="truncate font-mono">
              {oncePer.property}
            </span>
          ) : (
            <Trans context="how many">People</Trans>
          )}
          <span className="w-14 shrink-0 text-right font-medium tabular-nums text-foreground">
            {compactNumber(steps[0]?.count ?? 0)}
          </span>
        </span>
      </div>
      {menu}
    </>
  )
}

export const FunnelBreakdownView = ({
  series: all,
  oncePer,
}: {
  // With whoever never got to the step that splits it, if there is one.
  series: FunnelSeriesData[]
  oncePer?: OncePer
}) => {
  const series = useMemo(() => all.filter(({ neverGotTo }) => !neverGotTo), [all])
  const never = all.find(({ neverGotTo }) => neverGotTo)
  // Visibility tracked by label (not index) so user toggles persist when bucket
  // ordering shifts. null = use default (first DEFAULT_VISIBLE entries).
  const [visibleLabels, setVisibleLabels] = useState<Set<string> | null>(null)
  const defaultVisibleLabels = useMemo(() => new Set(series.slice(0, DEFAULT_VISIBLE).map(s => s.label)), [series])
  const resolvedVisible = visibleLabels ?? defaultVisibleLabels

  const visibleSeries = useMemo(() => series.filter(s => resolvedVisible.has(s.label)), [series, resolvedVisible])

  const seriesStats = useMemo(() => {
    const groups = series.map(({ steps, breakdown = {} }) => ({
      people: steps[0]?.count ?? 0,
      did: steps.at(-1)?.count ?? 0,
      isRest: isOthersBreakdown(breakdown),
    }))
    // It compares groups of people, and a person's tries can be in several.
    const words = oncePer ? [] : groupsDiffer(groups)
    return series.map((s, i) => {
      const { people, did } = groups[i]
      return { ...s, rate: people > 0 ? (did / people) * 100 : 0, completed: did, word: words.at(i) }
    })
  }, [series, oncePer])

  const highestConv = seriesStats.reduce((best, s) => (s.rate > best.rate ? s : best), seriesStats[0])
  const mostCompleted = seriesStats.reduce((best, s) => (s.completed > best.completed ? s : best), seriesStats[0])
  const allRatesZero = seriesStats.every(s => s.rate === 0)
  const allCompletedZero = seriesStats.every(s => s.completed === 0)

  const toggleSeries = (label: string) =>
    setVisibleLabels(prev => {
      const next = new Set(prev ?? defaultVisibleLabels)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })

  if (!seriesStats.length) {
    if (!never) return null
    return (
      <div className="mt-4 space-y-4">
        <LaterStepLine series={all} />
        <NeverGotThere series={never} oncePer={oncePer} />
      </div>
    )
  }

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-0.5">
          <p className="text-xs font-normal text-muted-foreground">
            <Trans>Highest conversion rate</Trans>
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            {allRatesZero ? (
              <span className="text-lg font-medium tabular-nums text-muted-foreground">–</span>
            ) : (
              <>
                <span translate="no" className="text-sm font-medium">
                  {highestConv?.label}
                </span>
                <span className="text-lg font-medium tabular-nums text-foreground">
                  {formatPercent(highestConv?.rate ?? 0, 1)}
                </span>
                <Word word={highestConv?.word} className="text-muted-foreground" />
              </>
            )}
          </div>
        </div>
        <div className="space-y-0.5">
          <p className="text-xs font-normal text-muted-foreground">
            <Trans>Most conversions</Trans>
          </p>
          <div className="flex items-baseline gap-2">
            {allCompletedZero ? (
              <span className="text-lg font-medium tabular-nums text-muted-foreground">–</span>
            ) : (
              <>
                <span translate="no" className="text-sm font-medium">
                  {mostCompleted?.label}
                </span>
                <span className="text-lg font-medium tabular-nums text-foreground">
                  {compactNumber(mostCompleted?.completed ?? 0)}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      <LaterStepLine series={all} />

      {visibleSeries.length > 0 && (
        <FunnelChart
          series={visibleSeries}
          colorByStep={false}
          // The events are those of all parts together, so none is said to lack them.
          oncePer={oncePer && { ...oncePer, steps: [] }}
        />
      )}

      <div>
        {seriesStats.map(s => {
          const isVisible = resolvedVisible.has(s.label)
          return (
            <div
              key={s.label}
              className="group flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 border-b border-border/50 last:border-0 hover:bg-muted/40 -mx-2 px-2 rounded-sm transition-colors cursor-pointer"
              onClick={() => toggleSeries(s.label)}
            >
              <span
                className="w-3.5 h-3.5 rounded-sm border-2 shrink-0 transition-colors flex items-center justify-center"
                style={{ borderColor: s.color, background: isVisible ? s.color : 'transparent' }}
              >
                {isVisible && <Check className="w-2.5 h-2.5 text-white dark:text-black" strokeWidth={3} />}
              </span>
              <span className="flex min-w-0 flex-1 basis-56 items-baseline gap-3">
                <span translate="no" className="text-sm truncate">
                  {s.label}
                </span>
                <Word
                  word={s.word}
                  className={s.word === 'real' ? 'font-medium text-foreground' : 'text-muted-foreground'}
                />
              </span>
              {/* Below the name where the box is too narrow for both. */}
              <span className="ml-auto flex min-w-0 items-center gap-3">
                <span className="text-xs text-muted-foreground">
                  <Trans context="a funnel's rate">Conversion</Trans>
                </span>
                <span className="text-xs font-medium tabular-nums w-12 text-right">{formatPercent(s.rate, 1)}</span>
                <span className="text-xs text-muted-foreground ml-3">
                  <Trans context="how many got through a funnel">Completed</Trans>
                </span>
                <span className="text-xs font-medium tabular-nums w-14 text-right">{compactNumber(s.completed)}</span>
              </span>
            </div>
          )
        })}
        {never && <NeverGotThere series={never} oncePer={oncePer} />}
      </div>
    </div>
  )
}
