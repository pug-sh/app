import type { ReactNode } from 'react'
import { NotLoadedPrint } from '@/components/not-loaded-print'
import { useNearScreen } from '@/hooks/use-near-screen'
import { cn } from '@/lib/utils'
import { OverviewTileShell } from './overview-tile-shell'

// Builds its tile, and so asks for its data, once the page has scrolled within 300px of it, and keeps it from then on.
// Until then an empty tile of the same size (className) holds its place, so nothing moves when it is built.
export const DeferredTile = ({
  title,
  className,
  children,
}: {
  title: string
  className: string
  children: ReactNode
}) => {
  const { near, watch } = useNearScreen()

  if (near) return children
  return (
    <OverviewTileShell
      ref={watch}
      title={title}
      footer=""
      className={cn(className, 'print:aspect-auto print:h-auto print:min-h-0')}
    >
      <NotLoadedPrint />
    </OverviewTileShell>
  )
}
