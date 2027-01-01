import { type ReactNode, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type Fit, fitNumbers } from './charts/fit-numbers'
import { labelWidth, plainLabelWidth, rootScale, yAxisLabelWidth } from './charts/helpers'
import { Numbers, type Summary, type SummaryProps, summarize } from './charts/summary-stats'

// The gap over each line under the chart, and what a line about events that haven't come in takes with it, in rem.
const LINE_GAP = 0.75
const NONE_YET_LINE = 2

// What a list beside a chart takes, and a name in it, in rem. Above the chart, where names are cut to make two columns,
// one keeps about seven letters.
const LIST_WIDTH = 11
const NAME_WIDTH = 6
const CUT_NAME_WIDTH = 3

// What that chart needs, in px, and what it needs next to the labels of its axis, so that long ones can't take its
// plot: 100px for that, and the margins around it (`useChartMargin`).
const CHART_WIDTH = 184
const PLOT_WIDTH = 143

// A chart without numbers.
const ALONE: Fit = { form: 'usual', shown: 0 }

const widest = (widths: number[]) => Math.max(0, ...widths)

// The widths that `fitNumbers` goes by, in px. A number is in text-sm, and the text around it in text-xs.
const widthsOf = ({ numbers, track, growthTrack, line }: Summary, hasAxis: boolean) => {
  const rem = 16 * rootScale()
  // The dot and the gaps, the number, and what is said of it, as "per day".
  const beforeName = numbers.map(
    ({ headline, unit }) =>
      1.5 * rem + (labelWidth(headline) * 14) / 12 + (unit ? 0.25 * rem + plainLabelWidth(unit) : 0),
  )
  const before = widest(beforeName)
  // About what the chart keeps for its labels, which are written like the figures of one day.
  const figures = numbers.flatMap(({ stats }) => stats.map(({ value }) => value))
  const labels = hasAxis ? (widest(figures.map(figure => yAxisLabelWidth(figure))) * rem) / 16 : 0
  return {
    rem,
    column: track * rem,
    withTrend: growthTrack * rem,
    line: Math.max(line * rem, before + CUT_NAME_WIDTH * rem),
    wholeLine: widest(numbers.map(({ name }, i) => beforeName[i] + plainLabelWidth(name))),
    list: Math.max(LIST_WIDTH * rem, before + NAME_WIDTH * rem),
    chart: Math.max(CHART_WIDTH, labels + PLOT_WIDTH),
  }
}

/**
 * A tile's chart with its numbers above it, or beside it once they no longer fit there (see `fitNumbers`).
 *
 * The room is measured before anything is painted, and again as the tile changes its size. It never depends on where
 * the numbers stand, so measuring can't go round in circles.
 */
export const NumbersAndChart = ({
  summary: props,
  chart,
  below = false,
  canStandBeside,
  shrinks,
  question,
  mayLeave = 0,
  placeholder,
  children,
}: {
  // Left out where the chart stands alone.
  summary?: SummaryProps
  chart: ReactNode
  // Whether the numbers go under the chart, where they aren't beside it.
  below?: boolean
  canStandBeside: boolean
  // Whether the chart gets smaller before a number is left out, where they can't stand beside it.
  shrinks: boolean
  // What the chart was asked for and how it's drawn, as text. A later answer to the same never moves the numbers.
  question: string
  // How many of the numbers can still turn out to be of events that have never come in. Those get a line under the
  // chart instead.
  mayLeave?: number
  // Drawn while it's open where the numbers go.
  placeholder: ReactNode
  // The lines under the chart.
  children: ReactNode
}) => {
  const box = useRef<HTMLDivElement>(null)
  const under = useRef<HTMLDivElement>(null)
  const last = useRef<{ asked: string; width: number; height: number; form: Fit['form'] }>(undefined)
  const seen = useRef({ height: 0, edited: false, lent: 0 })
  const [fit, setFit] = useState<Fit | undefined>(props ? undefined : ALONE)

  const summary = useMemo(() => props && summarize(props), [props])
  // A pie has no axis.
  const widths = useMemo(() => summary && widthsOf(summary, !shrinks), [summary, shrinks])

  const measure = useEffectEvent(() => {
    if (!box.current || !under.current) return
    const { width, height: inside } = box.current.getBoundingClientRect()
    // A tile has another header while its board is edited. The numbers stay where they'll be once that is gone.
    const edited = !!box.current.closest('[data-tile-editing]')
    const was = seen.current
    let lent = 0
    if (edited && was.edited) lent = was.lent
    else if (edited && was.height > 0) lent = was.height - inside
    seen.current = { height: inside, edited, lent }
    if (!summary || !widths) {
      // Somebody took the numbers away while it was still open where they go.
      if (!fit) setFit(ALONE)
      return
    }

    const { rem, ...least } = widths
    const count = summary.numbers.length
    const height = inside + lent
    const taken = under.current.getBoundingClientRect().height
    const room = { width, height: taken > 0 ? height - taken - LINE_GAP * rem : height, rem }
    const asked = `${canStandBeside} ${question}`
    const isNew = last.current?.asked !== asked
    const isSameRoom = last.current?.width === width && last.current.height === room.height
    const kept = !isNew && isSameRoom ? last.current?.form : undefined
    const fitFor = (count: number, height = room.height) =>
      fitNumbers({ ...room, height }, { count, named: summary.named, ...least }, { canStandBeside, shrinks, kept })

    // Nothing is laid out, as on a page that isn't shown.
    const next: Fit = width > 0 ? fitFor(count) : { form: 'usual', shown: count }
    // It waits rather than moves once it is drawn.
    if (isNew && mayLeave > 0) {
      const withLine = [1, mayLeave].map(gone => fitFor(count - gone, room.height - NONE_YET_LINE * rem).form)
      if (withLine.some(form => form !== next.form)) {
        if (fit) setFit(undefined)
        return
      }
    }
    last.current = { asked, width, height: room.height, form: next.form }
    if (fit?.form !== next.form || fit.shown !== next.shown || fit.columns !== next.columns) setFit(next)
  })

  useLayoutEffect(() => measure())
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(() => measure())
    if (box.current) sizes.observe(box.current)
    if (under.current) sizes.observe(under.current)
    return () => sizes.disconnect()
  }, [])

  const isBeside = !!summary && fit?.form === 'beside'
  const numbers = summary && fit && <Numbers summary={summary} fit={fit} listWidth={widths?.list} />
  return (
    <div ref={box} className="flex h-full min-h-0 flex-col gap-3">
      {fit ? (
        // The chart stays the one it is wherever the numbers go, so it isn't drawn in from the start again.
        <div className={isBeside ? 'flex min-h-0 flex-1 gap-4' : 'contents'}>
          {isBeside || below ? null : numbers}
          {chart}
          {isBeside || below ? numbers : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1">{placeholder}</div>
      )}
      <div ref={under} className="flex shrink-0 flex-col gap-3 empty:hidden">
        {children}
      </div>
    </div>
  )
}
