import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { memo, useState } from 'react'
import SectionHeader from '@/components/section-header'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { Button } from '@/components/ui/button'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { replayClock } from '@/lib/duration'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { GoalNames } from './goal-names'
import { goalsOf, type Reached } from './steps'

// Few enough to open while a replay plays.
const ROWS_PER_BATCH = 200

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
  page,
  rows,
  reached,
  playing,
  onSeek,
}: {
  // The address of that page, where the visit has more than one.
  page?: string
  // Undefined until they are in.
  rows: Step[] | undefined
  reached: Reached[]
  // The row that the replay is at.
  playing: number
  onSeek: (at: number) => void
}) => {
  const [shown, setShown] = useState(ROWS_PER_BATCH)
  if (rows?.length === 0) return null
  return (
    <section className="mt-8">
      <SectionHeader
        title={t`Events`}
        count={
          page && (
            <span translate="no" title={page} className="block max-w-60 truncate sm:max-w-96">
              {page.replace(/^\w+:\/\//, '')}
            </span>
          )
        }
      />
      {!rows && <TimelineSkeleton rows={6} rail={false} />}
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
    </section>
  )
}
