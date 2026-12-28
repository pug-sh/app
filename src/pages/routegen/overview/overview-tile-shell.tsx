import { Trans } from '@lingui/react/macro'
import type { ReactNode, Ref } from 'react'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'

type Props = {
  title: ReactNode
  footer: ReactNode
  meta?: ReactNode
  menu?: ReactNode
  children: ReactNode
  contentClassName?: string
  className?: string
  ref?: Ref<HTMLDivElement>
}

// What a tile counts, for its footer.
export const ViaEvent = ({ event }: { event: string }) => {
  const name = <span translate="no">{event}</span>
  return <Trans>via {name}</Trans>
}

export function OverviewTileShell({ title, footer, meta, menu, children, contentClassName, className, ref }: Props) {
  return (
    <div
      ref={ref}
      className={cn('group/tile flex h-full min-h-0 flex-col overflow-hidden rounded-lg p-4', TILE_SURFACE, className)}
    >
      <div className="@container mb-3 flex shrink-0 flex-wrap items-start justify-between gap-1">
        <h3 className="truncate text-base tracking-[-0.01em]">{title}</h3>
        {(meta || menu) && (
          <div className="flex shrink-0 items-center gap-1 @max-[22rem]:gap-0">
            {meta}
            {menu}
          </div>
        )}
      </div>
      <div className={cn('relative min-h-0 flex-1', contentClassName)}>{children}</div>
      <p className="mt-2 shrink-0 text-xs text-faint">{footer}</p>
    </div>
  )
}
