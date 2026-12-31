import { useNow } from '@/hooks/use-relative-time'
import { stillCountingText } from './still-counting-text'

/** Over a funnel whose dates have just ended, for as long as whoever started in them can still finish. */
export const StillCountingLine = ({ until, timeZone }: { until: Date; timeZone: string }) => {
  const now = useNow()
  if (until.getTime() <= now) return null
  return <p className="shrink-0 pb-2 text-xs text-muted-foreground">{stillCountingText(until, timeZone)}</p>
}
