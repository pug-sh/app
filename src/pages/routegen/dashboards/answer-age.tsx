import { t } from '@lingui/core/macro'
import { type Atom, useAtomValue } from 'jotai'
import { useMemo } from 'react'
import HoverSwap from '@/components/hover-swap'
import { useRelativeTime } from '@/hooks/use-relative-time'
import { formatDateTime } from '@/lib/timestamp'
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

export const AnswerTime = ({ computedAt }: { computedAt: Date }) => {
  const relative = useRelativeTime(computedAt)
  return (
    <span className="text-xs text-muted-foreground">
      <HoverSwap primary={t`Updated ${relative}`} secondary={formatDateTime(computedAt)} />
    </span>
  )
}

// The oldest answer on the board, comparisons included: how far behind the tiles reached so far can be.
export const BoardAnswerTime = ({ times }: { times: Atom<ReadonlyMap<string, number>> }) => {
  const shown = useAtomValue(times)
  const oldest = shown.size > 0 ? Math.min(...shown.values()) : undefined
  const computedAt = useMemo(() => (oldest === undefined ? undefined : new Date(oldest)), [oldest])
  return computedAt ? <AnswerTime computedAt={computedAt} /> : null
}
