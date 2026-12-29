import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Play } from 'lucide-react'
import type { RecordingStream } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import SectionHeader from '@/components/section-header'
import { formatDuration } from '@/lib/duration'
import { formatClock, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { pathOf } from '../path-of'

export const PageLoads = ({
  streams,
  playing,
  onPick,
}: {
  streams: RecordingStream[]
  playing: number
  onPick: (page: number) => void
}) => (
  <section className="xl:col-span-full">
    <SectionHeader title={t`Page loads`} count={streams.length} />
    <table className="w-full table-fixed">
      <colgroup>
        <col />
        <col className="w-20 sm:w-28" />
        <col className="w-32" />
      </colgroup>
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground uppercase tracking-wider">
          <th className="py-2 pr-4 pl-2 text-left font-medium">
            <Trans>Page</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium">
            <Trans context="when a session began">Started</Trans>
          </th>
          <th className="py-2 pr-2 text-right font-medium">
            <Trans>Duration</Trans>
          </th>
        </tr>
      </thead>
      <tbody>
        {streams.map((stream, i) => {
          const start = tsToDate(stream.startTime)
          const end = tsToDate(stream.endTime)
          return (
            <tr
              key={stream.streamId}
              className={cn(
                'border-b border-border/50 text-xs text-muted-foreground transition-colors',
                i === playing ? 'bg-primary/10 dark:bg-primary/20' : 'hover:bg-muted/40',
              )}
            >
              <td className="py-2.5 pr-4 pl-2">
                <button
                  type="button"
                  translate="no"
                  aria-current={i === playing || undefined}
                  title={stream.pageUrl}
                  className="flex max-w-full items-center gap-1.5 text-link hover:underline underline-offset-4"
                  onClick={() => onPick(i)}
                >
                  <Play className={cn('size-3 shrink-0', i === playing && 'fill-current')} />
                  <span className="truncate">{pathOf(stream.pageUrl) || stream.streamId.slice(0, 8)}</span>
                </button>
              </td>
              <td className="py-2.5 pr-4 tabular-nums">{start && formatClock(start)}</td>
              <td className="py-2.5 pr-2 text-right tabular-nums">
                {start && end && formatDuration(end.getTime() - start.getTime())}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  </section>
)
