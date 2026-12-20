import { Globe, Loader2 } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { reportError } from '@/analytics/sentry'
import { Button } from '@/components/ui/button'

// The way back is a reload, not another try: Safari keeps a failed download, so asking again changes nothing there.
const MapLoadFailed = () => (
  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
    <Globe className="size-7 opacity-15" />
    <p className="text-sm text-muted-foreground">Couldn't load the map</p>
    <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
      Refresh page
    </Button>
  </div>
)

// The map's code is a download of its own, and when it fails, only the map's place says so.
const ActivityHeatmapMap = lazy(() =>
  import('@/components/activity-heatmap-map').catch(error => {
    // A bug that throws while the map's code runs lands here too, so the console says which happened.
    console.error('map chunk failed to load', error)
    reportError(error)
    return { default: MapLoadFailed }
  }),
)

export type CountryActivity = {
  iso: string
  count: number
}

type ActivityMapViewProps = {
  countries: readonly CountryActivity[]
  loading: boolean
  error: string | null
  retry: () => void
  className?: string
  onCountrySelect?: (alpha2: string) => void
  selected?: readonly string[]
  emptyQualifier?: string
  // How a country's value reads on hover. Counts of events unless the caller's values are something else.
  formatCount?: (count: number) => string
}

const Spinner = ({ className }: { className: string }) => (
  <div className={`${className} flex items-center justify-center`}>
    <Loader2 className="size-4 animate-spin text-muted-foreground/70" />
  </div>
)

export const ActivityMapView = ({
  countries,
  loading,
  error,
  retry,
  className,
  onCountrySelect,
  selected,
  emptyQualifier,
  formatCount,
}: ActivityMapViewProps) => {
  const stateClass = className ?? 'absolute inset-0'

  if (loading && countries.length === 0) return <Spinner className={stateClass} />

  if (error) {
    return (
      <div className={`${stateClass} flex flex-col items-center justify-center gap-2 text-center`}>
        <Globe className="size-7 opacity-15" />
        <p className="text-sm text-muted-foreground">{error}</p>
        <Button variant="outline" size="sm" onClick={() => retry()}>
          Retry
        </Button>
      </div>
    )
  }

  if (countries.length === 0) {
    return (
      <div className={`${stateClass} flex flex-col items-center justify-center text-center`}>
        <Globe className="mb-2 size-7 opacity-15" />
        <p className="text-sm text-muted-foreground">
          {['No location data in this period', emptyQualifier].filter(Boolean).join(' ')}
        </p>
      </div>
    )
  }

  return (
    <div className={stateClass}>
      <Suspense fallback={<Spinner className="absolute inset-0" />}>
        <ActivityHeatmapMap
          countries={countries}
          onCountrySelect={onCountrySelect}
          selected={selected}
          formatCount={formatCount}
        />
      </Suspense>
    </div>
  )
}
