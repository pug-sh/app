import { Trans } from '@lingui/react/macro'
import { nameComma } from '@/lib/intl'
import { isSavedKind, type NameOf } from '@/lib/saved-events'
import { cn } from '@/lib/utils'

interface Unseen {
  unseen: readonly string[]
  nameOf: NameOf
}

const isOneSaved = (unseen: readonly string[]) => unseen.length === 1 && isSavedKind(unseen[0])

/** Says which of a chart's events haven't come in. */
export const NoneYet = ({ unseen, nameOf }: Unseen) => {
  const list = unseen.map(nameOf).join(nameComma())
  if (isOneSaved(unseen)) {
    return (
      <Trans>
        “<span translate="no">{list}</span>” hasn't happened yet
      </Trans>
    )
  }
  return unseen.length === 1 ? (
    <Trans>
      No <span translate="no">{list}</span> events yet
    </Trans>
  ) : (
    <Trans>
      No events yet for <span translate="no">{list}</span>
    </Trans>
  )
}

/** Says what becomes of a chart that waits for them. */
export const FillsByItself = ({ unseen }: Pick<Unseen, 'unseen'>) =>
  isOneSaved(unseen) ? (
    <Trans>None of its events has come in. This chart fills by itself once one does.</Trans>
  ) : (
    <Trans>This chart fills by itself once they come in</Trans>
  )

/** Asks whether another event was meant, which is one to press where somebody can change the chart. */
export const DidYouMean = ({ name, onTake }: { name: string; onTake?: () => void }) =>
  onTake ? (
    <Trans>
      Did you mean{' '}
      <button type="button" translate="no" className="text-link underline-offset-4 hover:underline" onClick={onTake}>
        {name}
      </button>
      ?
    </Trans>
  ) : (
    <Trans>
      Did you mean <span translate="no">{name}</span>?
    </Trans>
  )

/**
 * Both, below a chart that draws the other events. In a tile, `lines` is the most that each may take: two where the
 * chart gives way to them. One that keeps its height leaves a single line, and the question shows only if it fits.
 */
export const NoneYetLine = ({
  unseen,
  nameOf,
  alike,
  onTake,
  lines,
}: Unseen & {
  alike?: string
  onTake?: () => void
  lines?: 1 | 2
}) => {
  const cut = cn(lines === 2 && 'line-clamp-2', lines === 1 && 'max-w-full truncate')
  return (
    <p
      className={cn(
        'mt-1 flex shrink-0 flex-wrap gap-x-2 text-xs text-muted-foreground wrap-anywhere',
        // On the tile's own ground, since a short tile's chart reaches under it.
        lines === 1 && 'relative max-h-4 overflow-hidden bg-background',
      )}
    >
      <span className={cut}>
        <NoneYet unseen={unseen} nameOf={nameOf} />
      </span>
      {alike && (
        <span className={cut}>
          <DidYouMean name={alike} onTake={onTake} />
        </span>
      )}
    </p>
  )
}
