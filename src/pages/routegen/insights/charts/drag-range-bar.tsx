import { Trans } from '@lingui/react/macro'
import { BookOpen, ContactRound, Filter, Plus, TrendingUpDown, ZoomIn } from 'lucide-react'
import {
  memo,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { trackFeature } from '@/analytics/pug'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { ListLink } from '@/components/list-link'
import { Button, buttonVariants } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { emptyNote, type NoteDraft } from '@/data/annotations.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart, ListTarget, PartLinks } from '@/lib/insights-link'
import { cn } from '@/lib/utils'
import { ExplainPanel } from '../explain/explain-panel'
import { explainBlocked } from '../explain/explain-request'
import { bucketFunnelText } from '../over-time-words'
import { type Bucket, cutToChart, isSameSpan } from './annotation-buckets'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { useBucketAt, useDraggedRange, usePickedRange, usePlacedNotes, usePlaceOf } from './chart-notes'
import { ISOLATED, keepFromDocument, leavePlot } from './chart-pointer'
import { centredAt, useDateLabels } from './date-labels'
import { formatWhen } from './note-text'
import { nearestNoteButton } from './notes-drawer-state'
import { countSeeEvents, countSeePeople, PartLinksContext } from './part-links'
import { useSeriesUnder } from './series-under'

// The chart's series, in the order it draws them: what each is called, its color and what it counts.
interface DrawnSeries {
  names: readonly string[]
  colors: readonly SeriesColor[]
  parts?: readonly ChartPart[]
}

// Marks the buckets a person drags across on a time-series chart, or the one they click, which ChartTooltip names, and
// offers to say why they moved, to zoom in to them, to see their events and people, or one bucket's funnel, or to write
// a note on them once they let go. Neither leads to anything without an AnnotationsProvider.
export const DragRangeBar = memo(function DragRangeBar(series: DrawnSeries) {
  const annotations = use(ChartAnnotationsContext)
  return annotations && <DraggedRange annotations={annotations} {...series} />
})

// Drawn over the series, as AnnotationLayer is.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
DragRangeBar.displayName = 'DragRangeBar'
Object.assign(DragRangeBar, { __isPostOverlay: true })

const BUTTON_CLASS = 'max-w-full hover:bg-foreground/10 dark:hover:bg-foreground/10'

function DraggedRange({ annotations, names, colors, parts }: { annotations: ChartAnnotations } & DrawnSeries) {
  const { chartQuery, figure, granularity, range, timeZone, canWrite, zoom, showFunnel } = annotations
  const { containerRef, margin, width, innerHeight, xScale, composedBarDataKeys } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const { selection } = useChartHover()
  const labels = useDateLabels()
  const placeOf = usePlaceOf()
  const { chips, bucketAt } = usePlacedNotes()
  const bucketUnder = useBucketAt()
  const seriesUnder = useSeriesUnder(names.length)
  const keys = names.map((name, i) => JSON.stringify([name, parts?.[i]]))
  const linksTo = use(PartLinksContext)
  const dragged = useDraggedRange()
  const [picked, setPicked] = usePickedRange()
  const child = useRef<SVGGElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const shown = dragged ?? picked
  const open = shown !== undefined
  // What the panel was last opened on, which it has until it has faded out, and whether that was without a pointer.
  const [explained, setExplained] = useState<Bucket & { byKeyboard: boolean }>()
  const explaining = picked !== undefined && picked === explained
  // What the last press closed, and whether that press went on to a second bucket.
  const press = useRef<{ closed?: typeof picked; isDrag?: boolean }>({})

  // The chart's selection is gone once the drag ends, so the last one is kept for it.
  const before = useRef<Bucket>(undefined)
  useLayoutEffect(() => {
    if (!selection && before.current) setPicked(before.current)
    before.current = dragged
    if (dragged) press.current.isDrag = true
  })

  // Calls a drag off too. The chart ends one at a release alone, so it gets one made up for it.
  const close = useCallback(() => {
    before.current = undefined
    child.current?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    setPicked(undefined)
  }, [setPicked])

  useEffect(() => {
    // Where the chart has its own handlers.
    const plot = child.current?.parentElement
    if (!plot) return
    // The chart ends a drag at the edge of its plot, short of a last bucket the pointer overshoots. A pointer that is
    // held on to never leaves. Not one that opens the browser's menu, nor a finger, which the chart follows by itself.
    // Not one on a note's marker, whose click would then go to the plot.
    const hold = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-note-marker]')) return
      if (e.button === 0 && !e.ctrlKey && e.pointerType !== 'touch') plot.setPointerCapture(e.pointerId)
    }
    plot.addEventListener('pointerdown', hold)
    // The chart takes any button for the start of a drag. On a Mac that menu gets the release, so the drag would go on
    // without a button down, and elsewhere it opens once the drag has ended.
    plot.addEventListener('contextmenu', close)
    return () => {
      plot.removeEventListener('pointerdown', hold)
      plot.removeEventListener('contextmenu', close)
    }
  }, [close])

  // The chart tells of no click, and its hover is gone from the press on, so the bucket is told by the pointer.
  const pick = useEffectEvent((e: MouseEvent) => {
    const { closed, isDrag } = press.current
    // The browser has a click for a drag too. One on a note's marker opens the note, and one with Ctrl a Mac's menu.
    if (isDrag || e.ctrlKey || (e.target as Element).closest('[data-note-marker]')) return
    const bucket = bucketUnder(e)
    if (!bucket) return
    const index = names.length > 1 ? seriesUnder(e, bucket) : undefined
    const series = index === undefined ? undefined : keys[index]
    // One on what was open leaves it closed, and so does one beside every series.
    if (closed && isSameSpan(bucket, closed) && (series === undefined || series === closed.series)) return
    setPicked({ ...bucket, series })
  })
  useEffect(() => {
    const plot = child.current?.parentElement
    if (!plot) return
    const onClick = (e: MouseEvent) => pick(e)
    plot.addEventListener('click', onClick)
    return () => plot.removeEventListener('click', onClick)
  }, [])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if ([bar, panel].some(({ current }) => current?.contains(e.target as Node))) return
      press.current = { closed: picked }
      if (open) close()
    }
    // On its way down, before anything can keep it to itself.
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, picked, close])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // A dashboard being edited would let go of its tile as well.
      e.stopPropagation()
      close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, close])

  const { isOne, left, right } = shown ? placeOf(shown) : { isOne: false, left: 0, right: 0 }
  // Its time, for a page's range. A day that is over ends a millisecond before the next one, as the date picker has it.
  const timeOf = (picked: Bucket) => {
    const { from, to } = cutToChart(picked, range)
    return { from, to: to < picked.end ? to : new Date(to.getTime() - 1) }
  }
  const zoomTo = (picked: Bucket) => {
    zoom?.(timeOf(picked))
    setPicked(undefined)
  }
  const showFunnelOf = (picked: Bucket) => {
    showFunnel?.(timeOf(picked))
    setPicked(undefined)
  }
  // Which series the bar is about, where that is one of several. Without one, as after a drag, it is about them all.
  const index = picked?.series === undefined ? -1 : keys.indexOf(picked.series)
  const part = parts?.[names.length === 1 ? 0 : index]
  // Over the dates that the bar names, also where a running total or an average took in earlier ones.
  const links = picked && linksTo?.(part, timeOf(picked))
  // Not those of several series at once: someone can be in more than one, so the chart has no number for them.
  const people = names.length === 1 || index >= 0 ? links?.people : undefined
  const explain = (picked: Bucket, { pointerType, detail }: Partial<PointerEvent>) => {
    trackFeature({ featureId: 'chart.explain', featureName: 'Why did this move?' }, { openedFrom: 'chart' })
    // One of its own, or a later click on the same bucket would open the panel rather than the bar. The keyboard's
    // click and a screen reader's name no pointer. Before Safari 18.2 none does, and a mouse's is told by its count.
    const span = { ...picked, byKeyboard: !(pointerType ?? detail) }
    setPicked(span)
    setExplained(span)
  }
  // The panel stands beside all of the height of what it is about.
  const anchor = useMemo(
    () =>
      container && explained
        ? {
            contextElement: container,
            getBoundingClientRect: () => {
              const { x, y } = container.getBoundingClientRect()
              const { left, right } = placeOf(explained)
              return DOMRect.fromRect({
                x: x + margin.left + left,
                y: y + margin.top,
                width: right - left,
                height: innerHeight,
              })
            },
          }
        : undefined,
    [container, explained, placeOf, margin.left, margin.top, innerHeight],
  )
  const noteButtonAt = useCallback(
    (x: number) => nearestNoteButton(container?.querySelector('[data-chart-notes]') ?? null, x),
    [container],
  )
  // A note's button shows its card once it has the focus, which nobody who came with a mouse has asked for.
  const returnFocus = useCallback(
    () => (explained?.byKeyboard ? noteButtonAt(placeOf(explained).left) : undefined),
    [explained, noteButtonAt, placeOf],
  )
  // Beside the note's own marker, as if it had been pressed there: a bar chart has it at its bucket's bar.
  const openNote = useCallback(
    (id: string) => {
      const at = chips.find(({ note }) => note.id === id)?.at
      const from = (at && noteButtonAt(xScale(composedBarDataKeys ? bucketAt(at) : at))) ?? container
      close()
      if (from) annotations.open([id], from)
    },
    [annotations, bucketAt, chips, close, composedBarDataKeys, container, noteButtonAt, xScale],
  )
  const saveNote = useCallback(
    (note: NoteDraft) => {
      trackFeature({ featureId: 'chart.save_as_note', featureName: 'Save as note' })
      const from = explained && noteButtonAt(placeOf(explained).left)
      close()
      annotations.compose(note, from)
    },
    [annotations, close, explained, noteButtonAt, placeOf],
  )
  // The drawer gives the focus back to what it was opened from, and this bar is gone by then.
  const addNote = ({ start, end }: Bucket) => {
    const note = emptyNote(start)
    annotations.compose(isOne ? note : { ...note, end }, noteButtonAt(left))
    setPicked(undefined)
  }

  return (
    <g ref={child} onMouseOut={keepFromDocument} onMouseUp={keepFromDocument}>
      {shown ? (
        <g data-drag-band className="pointer-events-none print:hidden">
          <rect x={left} width={right - left} height={innerHeight} className="fill-foreground/10" />
          {[...new Set([left, right])].map(edge => (
            <line key={edge} x1={edge} x2={edge} y2={innerHeight} className="stroke-foreground/35" />
          ))}
        </g>
      ) : null}
      {picked && !explaining && container
        ? createPortal(
            <div
              ref={bar}
              role="group"
              aria-label={
                (isOne && labels?.tooltip(picked.start)) || formatWhen({ ...picked, ongoing: false }, timeZone)
              }
              className="absolute z-50 flex w-max max-w-[calc(100%-8px)] flex-wrap justify-center gap-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/14 motion-safe:animate-in motion-safe:duration-120 motion-safe:fade-in print:hidden"
              // Its outline and shadow would be cut off at the edge of a tile.
              style={{ ...centredAt(margin.left + (left + right) / 2, width, 4), top: margin.top }}
              data-pug-no-capture
              {...ISOLATED}
              onPointerEnter={() => leavePlot(child.current)}
            >
              <WhyButton
                blocked={explainBlocked(chartQuery, granularity, cutToChart(picked, range), figure)}
                onClick={e => explain(picked, e)}
              />
              {zoom && !isOne ? (
                <Button size="xs" variant="ghost" className={BUTTON_CLASS} onClick={() => zoomTo(picked)}>
                  <ZoomIn aria-hidden />
                  <span className="truncate">
                    <Trans>Zoom in</Trans>
                  </span>
                </Button>
              ) : null}
              {showFunnel && isOne && granularity ? (
                <Button size="xs" variant="ghost" className={BUTTON_CLASS} onClick={() => showFunnelOf(picked)}>
                  <Filter aria-hidden />
                  <span className="truncate">{bucketFunnelText(granularity)}</span>
                </Button>
              ) : null}
              <SeeLinks
                events={links?.events}
                people={people}
                openedFrom={isOne ? 'bucket' : 'range'}
                series={index < 0 ? undefined : { name: names[index], color: colors[index] }}
              />
              {canWrite ? (
                <Button size="xs" variant="ghost" className={BUTTON_CLASS} onClick={() => addNote(picked)}>
                  <Plus aria-hidden />
                  <span className="truncate">
                    {isOne ? <Trans>Add note</Trans> : <Trans>Add note for this range</Trans>}
                  </span>
                </Button>
              ) : null}
            </div>,
            container,
          )
        : null}
      {container
        ? createPortal(
            <div className="contents" {...ISOLATED} onPointerEnter={() => leavePlot(child.current)}>
              <ExplainPanel
                chart={annotations}
                span={explained}
                open={explaining}
                anchor={anchor}
                popup={panel}
                returnFocus={returnFocus}
                onOpenNote={openNote}
                onSaveNote={canWrite ? saveNote : undefined}
                onClose={close}
              />
            </div>,
            container,
          )
        : null}
    </g>
  )
}

// To the events that the bar is about, and the people behind them. One of several series has its name before them, or
// they would seem to be about them all.
function SeeLinks({
  events,
  people,
  openedFrom,
  series,
}: PartLinks & {
  openedFrom: 'bucket' | 'range'
  series?: { name: string; color?: SeriesColor }
}) {
  const nameId = useId()
  if (!events && !people) return null
  const links = (
    <>
      {events ? (
        <SeeLink to={events} icon={<BookOpen aria-hidden />} onOpen={() => countSeeEvents(openedFrom)}>
          <Trans>See events</Trans>
        </SeeLink>
      ) : null}
      {people ? (
        <SeeLink to={people} icon={<ContactRound aria-hidden />} onOpen={() => countSeePeople(openedFrom)}>
          <Trans>See people</Trans>
        </SeeLink>
      ) : null}
    </>
  )
  if (!series) return links
  return (
    <div
      role="group"
      aria-labelledby={nameId}
      className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-y-1"
    >
      <span id={nameId} className="flex max-w-48 min-w-0 items-center gap-1.5 pl-2 text-xs text-muted-foreground">
        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: series.color?.dot }} />
        <span translate="no" className="truncate">
          {series.name}
        </span>
      </span>
      {links}
    </div>
  )
}

function SeeLink({
  to,
  icon,
  onOpen,
  children,
}: {
  to: ListTarget
  icon: ReactNode
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <ListLink
      to={to}
      className={cn(buttonVariants({ size: 'xs', variant: 'ghost' }), BUTTON_CLASS)}
      // Before the link's own, which hears of no click that opens a new tab.
      onClickCapture={onOpen}
    >
      {icon}
      <span className="truncate">{children}</span>
    </ListLink>
  )
}

// Greyed out with the reason where it has no answer, and never missing, or nobody would come to look for it.
function WhyButton({ blocked, onClick }: { blocked: string | undefined; onClick: (e: MouseEvent) => void }) {
  const reasonId = useId()
  const button = (
    <Button
      size="xs"
      variant="ghost"
      className={cn(
        BUTTON_CLASS,
        blocked && 'cursor-not-allowed text-faint hover:bg-transparent hover:text-faint dark:hover:bg-transparent',
      )}
      aria-disabled={blocked ? true : undefined}
      aria-describedby={blocked ? reasonId : undefined}
      onClick={blocked ? undefined : e => onClick(e.nativeEvent)}
    >
      <TrendingUpDown aria-hidden />
      <span className="truncate">
        <Trans>Why did this move?</Trans>
      </span>
    </Button>
  )
  if (!blocked) return button
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom">{blocked}</TooltipContent>
      <span id={reasonId} className="sr-only">
        {blocked}
      </span>
    </Tooltip>
  )
}
