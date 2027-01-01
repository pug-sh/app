import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { List } from 'lucide-react'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { useNearScreen } from '@/hooks/use-near-screen'
import { replayClock } from '@/lib/duration'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { Notice } from '../notice'
import { GoalNames } from './goal-names'
import { goalsOf, type Reached } from './steps'

// More than are in sight at once, and few enough to draw while a replay plays.
const ROWS_PER_BATCH = 50
const ROW_PX = 42
const FADE_PX = 24

// Memoized, or every row would be drawn again whenever the replay gets to the next one.
const EventRow = memo(function EventRow({
  row,
  reached,
  playing,
  onSeek,
}: {
  row: Step
  reached: Reached[]
  playing: boolean
  onSeek: (at: number) => void
}) {
  useAtomValue(themeRevisionAtom)
  const { event, at, count } = row
  const clock = replayClock(at)
  return (
    <li
      aria-current={playing || undefined}
      className={cn('group/row flex', playing && 'bg-primary/10 dark:bg-primary/20')}
    >
      <div className="w-14 shrink-0 border-b border-border/50 transition-colors group-hover/row:bg-muted/40">
        <button
          type="button"
          aria-label={t`Go to ${clock}`}
          className="flex h-10.25 w-full items-center pl-2 text-xs tabular-nums text-link hover:underline underline-offset-4"
          onClick={() => onSeek(at)}
        >
          {clock}
        </button>
      </div>
      <div className="min-w-0 flex-1">
        <TimelineEventItem
          event={event}
          timeLabel={null}
          aside={
            <>
              {count > 1 && <span className="text-xs tabular-nums text-muted-foreground">×{formatCount(count)}</span>}
              <GoalNames goals={goalsOf([row], reached)} />
            </>
          }
          place="replay"
          rail={false}
        />
      </div>
    </li>
  )
})

// Some of the rows, drawn once the list or the replay gets to them: those of a long visit can be thousands.
const Batch = memo(function Batch({
  rows,
  reached,
  playing,
  onSeek,
  first,
}: {
  rows: Step[]
  reached: Reached[]
  // The one of them that the replay is at, if any.
  playing: Step | undefined
  onSeek: (at: number) => void
  first: boolean
}) {
  const { near, watch } = useNearScreen(() => first, false)
  const [played, setPlayed] = useState(false)
  if (playing && !played) setPlayed(true)
  if (!near && !played) {
    return (
      <li aria-hidden className="print:hidden">
        <div ref={watch} style={{ height: rows.length * ROW_PX }} />
      </li>
    )
  }
  return rows.map(row => (
    <EventRow key={row.key} row={row} reached={reached} playing={row === playing} onSeek={onSeek} />
  ))
})

// What happened during the visit, by the replay's clock.
export const Events = ({
  rows,
  error,
  onRetry,
  reached,
  playing,
  onSeek,
}: {
  // Undefined until they are in.
  rows: Step[] | undefined
  error: string | null
  onRetry: () => void
  reached: Reached[]
  // The row that the replay is at.
  playing: number
  onSeek: (at: number) => void
}) => {
  const batches = useMemo(() => {
    const count = Math.ceil((rows?.length ?? 0) / ROWS_PER_BATCH)
    return Array.from({ length: count }, (_, i) => rows!.slice(i * ROWS_PER_BATCH, (i + 1) * ROWS_PER_BATCH))
  }, [rows])

  const listRef = useRef<HTMLDivElement>(null)
  const lastRef = useRef<Element>(null)
  // The list follows the replay, but whoever scrolled away from the last row is left where they are.
  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.querySelector('[aria-current]')
    if (!list || !row) return
    const last = lastRef.current
    lastRef.current = row
    const topOf = (el: Element) => el.getBoundingClientRect().top - list.getBoundingClientRect().top
    const inSight = (el: Element) => topOf(el) > -ROW_PX / 2 && topOf(el) <= list.clientHeight - FADE_PX - ROW_PX
    if (inSight(row) || (last?.isConnected && !inSight(last))) return
    // Below the three before it, so that most of the list is what comes next.
    list.scrollTop += topOf(row) - 3 * ROW_PX
  }, [playing])

  return (
    // Beside the player its own size counts for nothing, so it is as tall as that, and scrolls.
    <section className="xl:col-start-2 xl:row-start-1 xl:flex xl:min-h-96 xl:flex-col xl:contain-size">
      <SectionHeader title={t`Events`} />
      <div ref={listRef} className="xl:min-h-0 xl:overflow-y-auto xl:mask-b-from-[calc(100%-1.5rem)] xl:pb-6">
        {error && <LoadError message={error} retry={onRetry} />}
        {!rows && !error && <TimelineSkeleton rows={6} rail={false} />}
        {rows?.length === 0 && <Notice icon={List} text={t`No events found`} />}
        <ol>
          {batches.map((batch, i) => (
            <Batch
              key={i}
              rows={batch}
              reached={reached}
              playing={batch[playing - i * ROWS_PER_BATCH]}
              onSeek={onSeek}
              first={i === 0}
            />
          ))}
        </ol>
      </div>
    </section>
  )
}
