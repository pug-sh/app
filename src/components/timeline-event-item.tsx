import { t } from '@lingui/core/macro'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { EventActions } from '@/components/event-actions'
import { EventPeek } from '@/components/event-cards/peek'
import { EventDetails } from '@/components/event-details'
import HoverSwap from '@/components/hover-swap'
import { InlineEventProps } from '@/components/inline-event-props'
import { PassiveWord } from '@/components/passive-word'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { getSeriesColor, seriesInk } from '@/lib/event-colors'
import { withoutPassiveMark } from '@/lib/passive-events'
import { structToEntries } from '@/lib/struct'
import { cn } from '@/lib/utils'
import { resolveInlineProps } from '@/lib/well-known-events'

const TimelineEventItem = ({
  event,
  timeLabel,
  aside,
  place,
  range,
  rail = true,
}: {
  event: ActivityEvent
  timeLabel: { primary: string; secondary: string } | null
  // What the list itself says about it, beside its name.
  aside?: ReactNode
  // Where it stands, and that page's dates if it has any: what an open event leads to is over the same ones.
  place: 'profile' | 'session' | 'replay'
  range?: TimeRange
  // The line and dot that join a timeline's rows. A short list of recent events, like the profile overview's, has no
  // timeline to draw.
  rail?: boolean
}) => {
  const [expanded, setExpanded] = useState(false)
  const listed = withoutPassiveMark(event)
  const autoProps = structToEntries(listed.autoProperties)
  const customProps = structToEntries(event.customProperties)
  const inlineResult = resolveInlineProps(event.kind, event.customProperties, event.autoProperties)
  const hasMore = autoProps.length > 0 || customProps.length > 3
  const colors = getSeriesColor(event.kind)

  return (
    <div
      className={cn(
        'group relative border-b border-border/50 print:break-inside-avoid',
        rail && 'pl-8',
        hasMore && 'cursor-pointer',
      )}
      onClick={() => hasMore && setExpanded(!expanded)}
    >
      {rail && (
        <>
          <div className="absolute left-2.75 top-0 bottom-0 w-px bg-border" />
          <div
            className="absolute left-1.5 top-3.5 w-3 h-3 rounded-full border-2 border-background"
            style={{ backgroundColor: colors.dot }}
          />
        </>
      )}

      <div className={cn('py-2.5 pr-3 transition-colors', hasMore && 'hover:bg-muted/40')}>
        <div className="flex items-center gap-3">
          {/* On a narrow row the time wraps under a long event name rather than running past the row's edge. */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Badge
              translate="no"
              variant="secondary"
              className="text-xs font-medium px-2 py-0.5 shrink-0 max-w-full"
              style={{ backgroundColor: colors.fill, color: seriesInk(colors) }}
            >
              {event.kind}
            </Badge>
            {timeLabel && (
              <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
                <HoverSwap primary={timeLabel.primary} secondary={timeLabel.secondary} />
              </span>
            )}
            {event.passive && <PassiveWord />}
            {aside}
          </div>
          <div className="min-w-0 flex-1">
            <InlineEventProps {...inlineResult} />
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-1 print:hidden">
            {/* A card's "+N more" opens the row, which lists everything. */}
            <EventPeek event={listed} onExpand={() => setExpanded(true)} />
            {hasMore &&
              (expanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
              ))}
          </span>
        </div>

        {expanded && (
          <div className="mt-2">
            <EventDetails
              event={event}
              listed={listed}
              actions={<EventActions event={event} range={range} place={place} />}
            />
          </div>
        )}
      </div>
    </div>
  )
}

// Grey rows as tall as the real ones, while those are on the way.
export const TimelineSkeleton = ({ rows, rail = true }: { rows: number; rail?: boolean }) => (
  <div role="status" aria-label={t`Loading events`}>
    {Array.from({ length: rows }, (_, row) => (
      <div
        key={row}
        className={cn('relative flex h-10.5 items-center gap-3 border-b border-border/50', rail && 'pl-8')}
      >
        {rail && (
          <>
            <div className="absolute left-2.75 top-0 bottom-0 w-px bg-border" />
            <div className="absolute left-1.5 top-3.5 size-3 rounded-full border-2 border-background bg-border" />
          </>
        )}
        <Skeleton className="h-5 w-24 rounded-full bg-muted-foreground/15" />
        <Skeleton className="h-3 w-24 bg-muted-foreground/15" />
      </div>
    ))}
  </div>
)

export default TimelineEventItem
