import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { List } from 'lucide-react'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { Button } from '@/components/ui/button'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { replayClock } from '@/lib/duration'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { Notice } from '../notice'
import { GoalNames } from './goal-names'
import { goalsOf, type Reached } from './steps'

// Few enough to open while a replay plays.
const ROWS_PER_BATCH = 200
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

// What happened during the page load that plays, by the replay's clock.
export const Events = ({
  className,
  page,
  rows,
  error,
  onRetry,
  reached,
  playing,
  onSeek,
}: {
  className?: string
  // The address of that page, where the visit has more than one.
  page?: string
  // Undefined until they are in.
  rows: Step[] | undefined
  error: string | null
  onRetry: () => void
  reached: Reached[]
  // The row that the replay is at.
  playing: number
  onSeek: (at: number) => void
}) => {
  const [shown, setShown] = useState(ROWS_PER_BATCH)
  // The next ones, once the replay gets to them. A leap far ahead would draw thousands at once, so that waits.
  if (playing >= shown && playing < shown + ROWS_PER_BATCH) setShown(shown + ROWS_PER_BATCH)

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
    <section className={cn('xl:col-start-2 xl:row-start-1 xl:flex xl:min-h-96 xl:flex-col xl:contain-size', className)}>
      <SectionHeader
        title={t`Events`}
        count={
          page && (
            <span translate="no" title={page} className="block max-w-60 truncate">
              {page.replace(/^\w+:\/\//, '')}
            </span>
          )
        }
      />
      <div ref={listRef} className="xl:min-h-0 xl:overflow-y-auto xl:mask-b-from-[calc(100%-1.5rem)] xl:pb-6">
        {error && <LoadError message={error} retry={onRetry} />}
        {!rows && !error && <TimelineSkeleton rows={6} rail={false} />}
        {rows?.length === 0 && <Notice icon={List} text={t`No events found`} />}
        <ol>
          {rows?.slice(0, shown).map((row, i) => (
            <EventRow key={row.key} row={row} reached={reached} playing={i === playing} onSeek={onSeek} />
          ))}
        </ol>
        {rows && shown < rows.length && (
          <Button
            variant="outline"
            size="sm"
            className="my-4 w-full"
            onClick={() => setShown(count => count + ROWS_PER_BATCH)}
          >
            <Trans>Show more events</Trans>
          </Button>
        )}
      </div>
    </section>
  )
}
