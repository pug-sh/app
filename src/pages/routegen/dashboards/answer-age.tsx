import { t } from '@lingui/core/macro'
import { type Atom, useAtomValue } from 'jotai'
import { useMemo } from 'react'
import HoverSwap from '@/components/hover-swap'
import { useRelativeTime } from '@/hooks/use-relative-time'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { type AnswerAge, isOld } from './stored-answers'

// An old answer says so while a newer one loads, and keeps its age in view if none arrives. A recent one shows its
// age only on hover, in a tile at least 16rem wide, and not while editing. It stays mounted, so its timer sees it age.
export const TileAnswerAge = ({ age, editing }: { age: AnswerAge; editing?: boolean }) => {
  const relative = useRelativeTime(age.computedAt)
  const old = isOld(age)
  let shown = ''
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
  if (!old) shown = editing ? 'hidden' : 'hidden @min-[16rem]:group-hover:inline'
  return (
    <span className={['mt-1 ml-auto min-w-0 truncate text-xs text-muted-foreground', shown].join(' ')}>
      {old && age.updating ? (
        t`Updating…`
      ) : (
        <HoverSwap primary={t`Updated ${relative}`} secondary={formatDateTime(age.computedAt)} />
      )}
    </span>
  )
}

export const AnswerTime = ({ computedAt, className }: { computedAt: Date; className?: string }) => {
  const relative = useRelativeTime(computedAt)
  return (
    <span className={cn('text-xs text-muted-foreground', className)}>
      <HoverSwap primary={t`Updated ${relative}`} secondary={formatDateTime(computedAt)} />
    </span>
  )
}

// The oldest answer on the board, comparisons included: how far behind the tiles reached so far can be. Before the first
// one it only keeps its room, so the buttons beside it stay where they are when it comes.
export const BoardAnswerTime = ({
  times,
  hasCharts,
}: {
  times: Atom<ReadonlyMap<string, number>>
  hasCharts: boolean
}) => {
  const shown = useAtomValue(times)
  const oldest = shown.size > 0 ? Math.min(...shown.values()) : undefined
  const computedAt = useMemo(() => new Date(oldest ?? Date.now()), [oldest])
  if (oldest === undefined && !hasCharts) return null
  return <AnswerTime computedAt={computedAt} className={oldest === undefined ? 'invisible' : undefined} />
}
