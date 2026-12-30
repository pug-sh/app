import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { PanelsTopLeft } from 'lucide-react'
import { useState } from 'react'
import {
  DashboardTileInputSchema,
  type VisualizationOptions,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Can } from '@/auth/can'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AddToDashboard } from '../dashboards/add-to-dashboard'
import { dashboardName } from '../dashboards/dashboard.atoms'
import { isDashboardView, tileViewModeFor } from '../dashboards/tile-settings'
import type { ViewMode } from './constants'
import { formulaError } from './formula-state'

// oxlint-disable-next-line lingui/no-unlocalized-strings -- our analytics stay English
const FEATURE = { featureId: 'insights.add_to_dashboard', featureName: 'Add to dashboard' }

export const AddToDashboardButton = ({
  title,
  spec,
  limitReason,
  viewReason,
  viewMode,
  visualization,
  range,
}: {
  title: string
  spec: InsightQuerySpec
  // The limit the chart is over, which keeps the page from drawing it.
  limitReason: string | null
  // Why no tile can show the page's view.
  viewReason: string | undefined
  viewMode: ViewMode
  visualization?: VisualizationOptions
  range: TimeRange | undefined
}) => {
  const [open, setOpen] = useState(false)
  const error = formulaError(spec)
  const tileViewMode = isDashboardView(viewMode) ? tileViewModeFor(spec.insightType, viewMode) : undefined
  let blocked: string | undefined
  if (tileViewMode === undefined) blocked = t`Dashboards can't show this view yet`
  else if (error) blocked = t`Fix the formula first. ${error}`
  else if (limitReason) blocked = t`Fix the query first. ${limitReason}`
  else blocked = viewReason
  return (
    <Can action="update" resource="dashboard">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="outline" size="sm" disabled={!!blocked} title={blocked} />}>
          <PanelsTopLeft className="size-4" />
          <Trans>Add to dashboard</Trans>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-0" aria-label={t`Add to dashboard`} data-pug-no-capture>
          <AddToDashboard
            tile={create(DashboardTileInputSchema, {
              displayName: dashboardName(title),
              content: { case: 'insight', value: { spec } },
              viewMode: tileViewMode,
              visualization,
            })}
            range={range}
            feature={FEATURE}
            onClose={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </Can>
  )
}
