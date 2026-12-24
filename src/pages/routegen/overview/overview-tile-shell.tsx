import type { ReactNode, Ref } from 'react'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'

type Props = {
  title: ReactNode
  footer: ReactNode
  meta?: ReactNode
  children: ReactNode
  contentClassName?: string
  className?: string
  ref?: Ref<HTMLDivElement>
}

export function OverviewTileShell({ title, footer, meta, children, contentClassName, className, ref }: Props) {
  return (
    <div
      ref={ref}
      className={cn('flex h-full min-h-0 flex-col overflow-hidden rounded-lg p-4', TILE_SURFACE, className)}
    >
      <div className="mb-3 flex shrink-0 items-start justify-between gap-3">
        <h3 className="truncate text-base tracking-[-0.01em]">{title}</h3>
        {meta}
      </div>
      <div className={cn('relative min-h-0 flex-1', contentClassName)}>{children}</div>
      <p className="mt-2 shrink-0 text-xs text-faint">{footer}</p>
    </div>
  )
}
