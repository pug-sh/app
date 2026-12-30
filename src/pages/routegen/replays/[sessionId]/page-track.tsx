import { replayClock } from '@/lib/duration'
import { cn } from '@/lib/utils'
import type { Chapter } from './steps'

export const chapterAt = (chapters: Chapter[], at: number | undefined) =>
  at === undefined ? undefined : chapters.find(({ to }) => at <= to)

// The bar of a replay: a stretch for each page that was open, all of it filled up to one moment.
export const PageTrack = ({
  className,
  chapters,
  total,
  upTo,
  pointed,
}: {
  className: string
  chapters: Chapter[]
  total: number
  upTo: number
  pointed: Chapter | undefined
}) => (
  <div className={cn('absolute h-1', className)}>
    {chapters.map(({ from, to }) => (
      <span
        key={from}
        className={cn(
          'absolute inset-y-0 overflow-hidden rounded-full transition-colors',
          from === pointed?.from ? 'bg-muted-foreground/45' : 'bg-muted-foreground/20',
        )}
        style={{
          left: `${(100 * from) / total}%`,
          width: `calc(${(100 * (to - from)) / total}% - ${to < total ? 2 : 0}px)`,
        }}
      >
        <span
          className="block h-full bg-primary"
          style={{ width: `${100 * Math.max(0, Math.min(1, (upTo - from) / (to - from || 1)))}%` }}
        />
      </span>
    ))}
  </div>
)

export const Whereabouts = ({ at, chapter }: { at: number; chapter: Chapter | undefined }) => (
  <p className="flex gap-2">
    <span className="tabular-nums">{replayClock(at)}</span>
    <span translate="no" className="truncate text-muted-foreground">
      {chapter?.path}
    </span>
  </p>
)
