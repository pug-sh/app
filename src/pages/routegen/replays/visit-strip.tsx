import { useAtomValue } from 'jotai'
import { Flag } from 'lucide-react'
import { memo, type PointerEvent, useMemo, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { resolveKind } from '@/lib/event-aliases'
import { getSeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import type { Step } from '../profiles/[profileId]/sessions/[sessionId]/fold'
import { MarkTooltip } from './[sessionId]/marks'
import { chapterAt, PageTrack, Whereabouts } from './[sessionId]/page-track'
import { chaptersOf, goalsOf, isPageView, type Mark, marksOf, pagesOf, type Reached } from './[sessionId]/steps'

// The pointer is taken to mean a mark this near.
const NEAR_PX = 6

// The rest is as tall as on the seek bar.
const SHAPES: Record<string, string> = { click: 'h-1.5 opacity-60', rage_click: 'h-3.5' }

const MarkShape = ({ mark, reached }: { mark: Mark; reached: Reached[] }) => {
  const { kind } = mark.steps[0].event
  const color = getSeriesColor(kind).dot
  if (goalsOf(mark.steps, reached).length > 0) {
    return <Flag className="size-3.5 translate-x-1/2" fill={color} stroke={color} />
  }
  return (
    <span className={cn('w-1 rounded-full', SHAPES[resolveKind(kind)] ?? 'h-2.5')} style={{ backgroundColor: color }} />
  )
}

/**
 * A visit in one line, like the seek bar its replay has: a stretch for each page, marks for what they did there, and how
 * far it was watched. `onPoint` hears the second under the pointer.
 */
export const VisitStrip = memo(function VisitStrip({
  total,
  firstUrl,
  steps,
  reached,
  watched,
  onPoint,
}: {
  total: number
  firstUrl: string
  steps: Step[]
  reached: Reached[]
  watched: number
  onPoint: (second: number | undefined) => void
}) {
  useAtomValue(themeRevisionAtom)
  const [pointed, setPointed] = useState<number>()
  const chapters = useMemo(
    () => chaptersOf(pagesOf(steps, [], [{ streamId: '', url: firstUrl, from: 0, to: total }]), total),
    [steps, total, firstUrl],
  )
  const marks = useMemo(() => {
    const told = steps.filter(step => !isPageView(step.event) || goalsOf([step], reached).length > 0)
    return marksOf(told, total, reached)
  }, [steps, total, reached])

  const chapter = chapterAt(chapters, pointed)
  const mark = marks.find(({ at }) => at === pointed)

  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    const at = Math.max(0, Math.min(1, (clientX - left) / width)) * total
    const away = (mark: Mark) => Math.abs(mark.at - at)
    const nearest = marks.reduce<Mark | undefined>((a, b) => (a && away(a) <= away(b) ? a : b), undefined)
    const next = nearest && (away(nearest) / total) * width <= NEAR_PX ? nearest.at : at
    setPointed(next)
    onPoint(Math.floor(next / 1000))
  }
  const leave = () => {
    setPointed(undefined)
    onPoint(undefined)
  }

  return (
    // Its arrow comes down over the marks, where it would take the pointer from them.
    <Tooltip trackCursorAxis="x" disableHoverablePopup>
      <TooltipTrigger
        render={<div />}
        aria-hidden
        className="relative z-1 h-5"
        onPointerDown={point}
        onPointerMove={point}
        onPointerLeave={leave}
      >
        <PageTrack className="inset-x-0 bottom-1" chapters={chapters} total={total} upTo={watched} pointed={chapter} />
        {marks.map(mark => (
          <span
            key={mark.at}
            className="absolute bottom-2.5 flex -translate-x-1/2 animate-in items-end fade-in"
            style={{ left: `${(100 * mark.at) / total}%` }}
          >
            <MarkShape mark={mark} reached={reached} />
          </span>
        ))}
        {pointed !== undefined && (
          <span
            className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/60"
            style={{ left: `${(100 * pointed) / total}%` }}
          />
        )}
      </TooltipTrigger>
      {pointed !== undefined && (
        <TooltipContent sideOffset={8}>
          <div className="min-w-0 flex-1 space-y-1">
            <Whereabouts at={pointed} chapter={chapter} />
            {mark && <MarkTooltip steps={mark.steps} goals={goalsOf(mark.steps, reached)} withClock={false} />}
          </div>
        </TooltipContent>
      )}
    </Tooltip>
  )
})
