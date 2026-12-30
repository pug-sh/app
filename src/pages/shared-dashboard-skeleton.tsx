import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { TilesSkeleton } from './routegen/dashboards/[dashboardId]/dashboard-skeleton'

// This route renders standalone, outside the <main> that carries the marker in App.tsx, and it is
// entirely a customer's data: their dashboard, tile titles, and event names, shown to the public.
// It needs its own boundary or click capture would read all of it back out.
export const Shell = ({
  isChanged = false,
  children,
}: {
  // Whether a visitor has picked dates or a granularity, which the address doesn't say.
  isChanged?: boolean
  children: ReactNode
}) => (
  <div
    className="min-h-screen overflow-auto"
    data-slot="shared-dashboard"
    data-pug-no-capture
    data-lost-on-reload={isChanged || undefined}
  >
    {/* `public/_headers` says the same, but only Cloudflare Pages reads that. */}
    <meta name="robots" content="noindex" />
    <div className="mx-auto max-w-6xl px-6 py-8" data-fits-paper>
      <div className="mb-8 flex items-center gap-3">
        <img src="/logo.svg" alt="" className="size-9" />
        {/* oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name */}
        <span className="text-lg font-medium tracking-tight">Pug</span>
      </div>
      {children}
    </div>
  </div>
)

export const SharedDashboardSkeleton = () => (
  <Shell>
    <div className="mb-6 flex flex-col gap-4 md:flex-row md:justify-between">
      <Skeleton className="my-1 h-7 w-56 bg-muted-foreground/15" />
      <div className="flex flex-wrap justify-end gap-2">
        <Skeleton className="h-7 w-38 bg-muted-foreground/15" />
        <Skeleton className="h-7 w-53 bg-muted-foreground/15" />
      </div>
    </div>
    <TilesSkeleton />
  </Shell>
)
