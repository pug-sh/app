import { Trans } from '@lingui/react/macro'
import { TrendingUp } from 'lucide-react'
import { lazy } from 'react'
import { reportError } from '@/analytics/sentry'
import { Button } from '@/components/ui/button'

// The way back is a reload, not another try: Safari keeps a failed download, so asking again changes nothing there.
const LoadFailed = () => (
  <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground">
    <TrendingUp className="size-10 opacity-15" />
    <p className="text-sm">
      <Trans>Couldn't load the chart</Trans>
    </p>
    <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
      <Trans>Refresh page</Trans>
    </Button>
  </div>
)

// The treemap's code is a download of its own, and when it fails, only the chart's place says so.
export const TreemapChart = lazy(() =>
  import('./treemap-chart').catch(error => {
    console.error('treemap chunk failed to load', error)
    reportError(error)
    return { default: LoadFailed }
  }),
)
