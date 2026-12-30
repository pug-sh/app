import { t } from '@lingui/core/macro'
import { type PointerEvent, type RefObject, useMemo, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { replayClock } from '@/lib/duration'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { Marks } from './marks'
import { chapterAt, PageTrack, Whereabouts } from './page-track'
import { chaptersOf, marksOf, type Reached } from './steps'

// Half the thumb: its middle gets no closer to an end.
const INSET_PX = 6

// Its own look, since a browser draws a thick bar in a blue of its own. The bar is drawn behind it.
const SLIDER = cn(
  'relative block h-4 w-full cursor-pointer appearance-none bg-transparent outline-none',
  '[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
  '[&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:ring-ring/50',
  'focus-visible:[&::-webkit-slider-thumb]:ring-3',
  '[&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0',
  '[&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:ring-ring/50 focus-visible:[&::-moz-range-thumb]:ring-3',
)

export const SeekBar = ({
  at,
  total,
  pageUrl,
  steps,
  reached,
  sliderRef,
  onSeek,
  onMark,
  onHold,
}: {
  at: number
  total: number
  pageUrl: string
  steps: Step[]
  reached: Reached[]
  sliderRef: RefObject<HTMLInputElement | null>
  onSeek: (to: number) => void
  onMark: (to: number) => void
  onHold: (held: boolean) => void
}) => {
  const [pointed, setPointed] = useState<number>()
  const chapters = useMemo(() => chaptersOf(steps, total || 1, pageUrl), [steps, total, pageUrl])
  const marks = useMemo(() => marksOf(steps, total, reached), [steps, total, reached])
  const chapter = chapterAt(chapters, pointed)
  const [clock, length] = [replayClock(at), replayClock(total)]

  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    setPointed(Math.max(0, Math.min(1, (clientX - left - INSET_PX) / (width - 2 * INSET_PX))) * total)
  }

  return (
    <div className="relative">
      <PageTrack
        className="inset-x-1.5 top-1/2 -translate-y-1/2"
        chapters={chapters}
        total={total || 1}
        upTo={at}
        pointed={chapter}
      />
      <Tooltip trackCursorAxis="x" disableHoverablePopup>
        <TooltipTrigger
          closeOnClick={false}
          render={
            <input
              ref={sliderRef}
              type="range"
              aria-label={t`Position in the replay`}
              aria-valuetext={t`${clock} of ${length}`}
              className={SLIDER}
              min={0}
              max={total}
              step="any"
              value={at}
              onPointerMove={point}
              onPointerLeave={() => setPointed(undefined)}
              onPointerDown={event => onHold(event.button === 0 && !event.ctrlKey)}
              onPointerUp={() => onHold(false)}
              onPointerCancel={() => onHold(false)}
              onChange={event => onSeek(event.currentTarget.valueAsNumber)}
            />
          }
        />
        {pointed !== undefined && (
          <TooltipContent sideOffset={8}>
            <Whereabouts at={pointed} chapter={chapter} />
          </TooltipContent>
        )}
      </Tooltip>
      <Marks marks={marks} reached={reached} total={total} onSeek={onMark} />
    </div>
  )
}
