import { type Atom, useAtomValue } from 'jotai'
import { useMemo } from 'react'
import HoverSwap from '@/components/hover-swap'
import { useRelativeTime } from '@/hooks/use-relative-time'
import { formatDateTime } from '@/lib/timestamp'
import { type AnswerAge, isOld } from './stored-answers'

// An old answer says so while a newer one loads, and keeps its age in view if none arrives. A recent one shows its
// age only on hover, in a tile at least 16rem wide.
export const TileAnswerAge = ({ age }: { age: AnswerAge }) => {
  const relative = useRelativeTime(age.computedAt)
  const old = isOld(age)
  return (
    <span
      className={[
        'mt-1 ml-auto min-w-0 truncate text-xs text-muted-foreground',
        old ? '' : 'hidden @min-[16rem]:group-hover:inline',
      ].join(' ')}
    >
      {old && age.updating ? (
        'Updating…'
      ) : (
        <HoverSwap primary={`Updated ${relative}`} secondary={formatDateTime(age.computedAt)} />
      )}
    </span>
  )
}

export const AnswerTime = ({ computedAt }: { computedAt: Date }) => {
  const relative = useRelativeTime(computedAt)
  return (
    <span className="text-xs text-muted-foreground">
      <HoverSwap primary={`Updated ${relative}`} secondary={formatDateTime(computedAt)} />
    </span>
  )
}

// The board's oldest answer, comparisons included: how far behind the whole board can be.
export const BoardAnswerTime = ({ times }: { times: Atom<ReadonlyMap<string, number>> }) => {
  const shown = useAtomValue(times)
  const oldest = shown.size > 0 ? Math.min(...shown.values()) : undefined
  const computedAt = useMemo(() => (oldest === undefined ? undefined : new Date(oldest)), [oldest])
  return computedAt ? <AnswerTime computedAt={computedAt} /> : null
}
