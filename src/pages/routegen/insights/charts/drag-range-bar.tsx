import { Trans } from '@lingui/react/macro'
import { Plus, ZoomIn } from 'lucide-react'
import { memo, use, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useChartHover, useChartPortalContainer, useChartStable } from '@/components/charts/chart-context'
import { Button } from '@/components/ui/button'
import { emptyNote } from '@/data/annotations.atoms'
import type { Bucket } from './annotation-buckets'
import { type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { useDraggedRange, useEdgeX, usePickedRange } from './chart-notes'
import { ISOLATED, keepFromDocument, leavePlot } from './chart-pointer'
import { centredAt } from './date-labels'
import { formatWhen } from './note-text'
import { nearestNoteButton } from './notes-drawer-state'

// Marks the buckets a person drags across on a time-series chart, which ChartTooltip names, and offers to zoom in to
// them or to write a note on them once they let go. A drag leads to nothing without an AnnotationsProvider, nor for
// someone who can do neither.
export const DragRangeBar = memo(function DragRangeBar() {
  const annotations = use(ChartAnnotationsContext)
  return annotations && <DraggedRange annotations={annotations} />
})

// Drawn over the series, as AnnotationLayer is.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
DragRangeBar.displayName = 'DragRangeBar'
Object.assign(DragRangeBar, { __isPostOverlay: true })

const BUTTON_CLASS = 'max-w-full hover:bg-foreground/10 dark:hover:bg-foreground/10'

function DraggedRange({ annotations }: { annotations: ChartAnnotations }) {
  const { range, timeZone, canWrite, zoom } = annotations
  const { containerRef, margin, width, innerHeight } = useChartStable()
  const container = useChartPortalContainer(containerRef)
  const { selection } = useChartHover()
  const x = useEdgeX()
  const dragged = useDraggedRange()
  const [picked, setPicked] = usePickedRange()
  const child = useRef<SVGGElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const shown = dragged ?? picked
  const open = shown !== undefined

  // The chart's selection is gone once the drag ends, so the last one is kept for it.
  const before = useRef<Bucket>(undefined)
  useLayoutEffect(() => {
    if (!selection && before.current) setPicked(before.current)
    before.current = dragged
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

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // A dashboard being edited would let go of its tile as well.
      e.stopPropagation()
      close()
    }
    // On its way down, before anything can keep it to itself.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, close])

  // Cut where the chart's own window starts or ends within them, so that each bucket keeps its value. The window can
  // also be the next one, whose buckets are yet to come.
  const zoomTo = ({ start, end }: Bucket) => {
    const cuts = (time: Date) => start < time && time < end
    zoom?.({
      from: cuts(range.from) ? range.from : start,
      to: cuts(range.to) ? range.to : new Date(end.getTime() - 1),
    })
    setPicked(undefined)
  }
  // The drawer gives the focus back to what it was opened from, and this bar is gone by then.
  const addNote = ({ start, end }: Bucket) => {
    const rail = container?.querySelector('[data-chart-notes]') ?? null
    annotations.compose({ ...emptyNote(start), end }, nearestNoteButton(rail, x(start)))
    setPicked(undefined)
  }

  const left = shown ? x(shown.start) : 0
  const right = shown ? x(shown.end) : 0

  return (
    <g ref={child} onMouseOut={keepFromDocument} onMouseUp={keepFromDocument}>
      {shown ? (
        <g data-drag-band className="pointer-events-none print:hidden">
          <rect x={left} width={right - left} height={innerHeight} className="fill-foreground/10" />
          {[left, right].map(edge => (
            <line key={edge} x1={edge} x2={edge} y2={innerHeight} className="stroke-foreground/35" />
          ))}
        </g>
      ) : null}
      {picked && container
        ? createPortal(
            <div
              ref={bar}
              role="group"
              aria-label={formatWhen({ ...picked, ongoing: false }, timeZone)}
              className="absolute z-50 flex w-max max-w-[calc(100%-8px)] flex-wrap justify-center gap-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/14 motion-safe:animate-in motion-safe:duration-120 motion-safe:fade-in print:hidden"
              // Its outline and shadow would be cut off at the edge of a tile.
              style={{ ...centredAt(margin.left + (left + right) / 2, width, 4), top: margin.top }}
              data-pug-no-capture
              {...ISOLATED}
              onPointerEnter={() => leavePlot(child.current)}
            >
              {zoom ? (
                <Button size="xs" variant="ghost" className={BUTTON_CLASS} onClick={() => zoomTo(picked)}>
                  <ZoomIn aria-hidden />
                  <span className="truncate">
                    <Trans>Zoom in</Trans>
                  </span>
                </Button>
              ) : null}
              {canWrite ? (
                <Button size="xs" variant="ghost" className={BUTTON_CLASS} onClick={() => addNote(picked)}>
                  <Plus aria-hidden />
                  <span className="truncate">
                    <Trans>Add note for this range</Trans>
                  </span>
                </Button>
              ) : null}
            </div>,
            container,
          )
        : null}
    </g>
  )
}
