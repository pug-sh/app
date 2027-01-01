import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  Calendar,
  ChartArea,
  ChartColumn,
  ChartColumnDecreasing,
  ChartColumnStacked,
  ChartLine,
  ChartPie,
  Copy,
  Diff,
  Grid3x3,
  Hash,
  LifeBuoy,
  Lock,
  LockOpen,
  type LucideIcon,
  Map as MapIcon,
  MoreHorizontal,
  Table2,
  Trash2,
  TrendingUp,
  Workflow,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightShare } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { useCan } from '@/auth/can'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { fmtChipRange, presetRangeAt } from '@/lib/date-presets'
import { chartHref } from '@/lib/insights-link'
import { alwaysRange, rollingLabel } from '@/lib/rolling-range'
import { toastRPCError } from '@/lib/rpc-error'
import { hasSavedEvent } from '@/lib/saved-events'
import { tsToDate } from '@/lib/timestamp'
import { PasswordForm } from './[dashboardId]/share-password'
import { TimeStat } from './list-row'
import { RowQuestion } from './row-question'
import { sharedPageUrl, shareMark } from './share-mark'
import {
  deleteSharedChartAtom,
  fetchSharedChartsAtom,
  type SharedChartChange,
  sharedChartsAtom,
  updateSharedChartAtom,
} from './shared-charts.atoms'
import { drawnViewMode, tileLook } from './tile-settings'

const VIEW_ICONS: Record<DashboardTileViewMode, LucideIcon> = {
  [DashboardTileViewMode.UNSPECIFIED]: ChartLine,
  [DashboardTileViewMode.LINE]: ChartLine,
  [DashboardTileViewMode.AREA]: ChartArea,
  [DashboardTileViewMode.BAR_GROUPED]: ChartColumn,
  [DashboardTileViewMode.BAR_STACKED]: ChartColumnStacked,
  [DashboardTileViewMode.TABLE]: Table2,
  [DashboardTileViewMode.KPI]: Hash,
  [DashboardTileViewMode.SANKEY]: Workflow,
  [DashboardTileViewMode.PIE]: ChartPie,
  [DashboardTileViewMode.MAP]: MapIcon,
  [DashboardTileViewMode.HOW_OFTEN]: ChartColumnDecreasing,
  [DashboardTileViewMode.WEEKDAY_HOUR]: Grid3x3,
  [DashboardTileViewMode.SUNBURST]: LifeBuoy,
  [DashboardTileViewMode.NEW_AND_LOST]: Diff,
}

// The dates that the link's page has right now. None for dates that only a later version of this app can read.
const linkRange = ({ dates }: InsightShare, timeZone: string) => {
  if (dates.case === 'rollingRange') {
    const label = rollingLabel(dates.value)
    return label ? presetRangeAt(label, new Date(), timeZone) : undefined
  }
  const [from, to] = [tsToDate(dates.value?.from), tsToDate(dates.value?.to)]
  return from && to ? { from, to } : undefined
}

const datesInWords = ({ dates }: InsightShare, range: ReturnType<typeof linkRange>, timeZone: string) => {
  if (dates.case === 'rollingRange') return alwaysRange(dates.value)
  return range && fmtChipRange(range, timeZone)
}

const SharedChartRow = ({ chart }: { chart: InsightShare }) => {
  const { id, displayName, shareId, hasPassword, allowDateChanges, creatorDisplayName, granularity } = chart
  const canChange = useCan()('update', 'insight_share')
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const spec = chart.insight?.spec
  const { events: saved } = useSavedEvents(hasSavedEvent(spec))
  const updateLink = useSetAtom(updateSharedChartAtom)
  const deleteLink = useSetAtom(deleteSharedChartAtom)
  const { copy } = useCopyToClipboard()
  const [asking, setAsking] = useState<'password' | 'no-password' | 'delete' | null>(null)
  // One change at a time, or the older of two answers could come last.
  const [busy, setBusy] = useState(false)
  const stopAsking = () => setAsking(null)

  // Answers whether it was done.
  const run = async (change: Promise<unknown>, failed: string) => {
    setBusy(true)
    try {
      await change
      return true
    } catch (err) {
      toastRPCError(err, failed)
      return false
    } finally {
      setBusy(false)
    }
  }
  const save = (change: SharedChartChange) => run(updateLink({ id, ...change }), t`Couldn't save the link`)

  const name = <span translate="no">{displayName}</span>
  if (asking === 'delete') {
    return (
      <div className="py-2 md:col-span-full">
        <RowQuestion
          question={<Trans>Delete the link to {name}?</Trans>}
          consequence={<Trans>It stops working at once and never comes back.</Trans>}
          action={t`Delete`}
          icon={Trash2}
          busy={busy}
          onCancel={stopAsking}
          onConfirm={async () => {
            // Its row goes with it.
            await run(deleteLink(id), t`Couldn't delete the link`)
            stopAsking()
          }}
        />
      </div>
    )
  }
  if (asking === 'no-password') {
    return (
      <div className="py-2 md:col-span-full">
        <RowQuestion
          question={<Trans>Remove the password of {name}?</Trans>}
          consequence={<Trans>Anyone with the link can then see this chart.</Trans>}
          action={t`Remove`}
          icon={LockOpen}
          busy={busy}
          onCancel={stopAsking}
          onConfirm={async () => {
            await save({ password: '' })
            stopAsking()
          }}
        />
      </div>
    )
  }

  const range = linkRange(chart, timeZone)
  const dates = datesInWords(chart, range, timeZone)
  const insightsHref = spec && range && chartHref(spec, range, granularity, { saved, look: tileLook(spec, chart) })
  // A view that this version doesn't know would take the whole list with it.
  const ViewIcon = VIEW_ICONS[drawnViewMode(spec, chart.viewMode) ?? DashboardTileViewMode.LINE] ?? ChartLine
  const { Icon: MarkIcon, label: mark } = shareMark({ hasSharePassword: hasPassword })

  return (
    <div className="group -mx-2 grid gap-3 rounded-lg px-2 py-4 transition-colors hover:bg-muted/40 md:col-span-full md:grid-cols-subgrid md:items-center md:gap-x-8">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-12 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground/70 transition-colors group-hover:bg-muted group-hover:text-muted-foreground">
          <ViewIcon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p translate="no" className="truncate text-sm font-medium text-foreground">
              {displayName}
            </p>
            <Badge variant="secondary" className="shrink-0">
              <MarkIcon />
              <span>{mark}</span>
            </Badge>
          </div>
          {asking === 'password' ? (
            <div className="mt-2 max-w-md">
              <PasswordForm
                shareId={shareId}
                replaces={hasPassword}
                inRow
                busy={busy}
                onSave={password => save({ password })}
                onClose={stopAsking}
              />
            </div>
          ) : (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {dates}
              {allowDateChanges && (
                <span>
                  {dates ? ' · ' : null}
                  <Trans>Others can change the dates</Trans>
                </span>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-muted-foreground text-xs md:contents">
        <span>
          {creatorDisplayName && (
            <Trans>
              Shared by <span translate="no">{creatorDisplayName}</span>
            </Trans>
          )}
        </span>
        <span>
          <TimeStat ts={chart.createTime} />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t`Link menu`}
                // As far in as a dashboard's, whose row ends in an arrow.
                className="mr-5 ml-auto text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
              />
            }
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48">
            <DropdownMenuItem
              onClick={async () => {
                if (await copy(sharedPageUrl(shareId), 'shared_chart')) toast.success(t`Link copied`)
              }}
            >
              <Copy className="size-4" />
              <Trans>Copy link</Trans>
            </DropdownMenuItem>
            {insightsHref && (
              <DropdownMenuItem render={<ProjectLink href={insightsHref} />}>
                <TrendingUp className="size-4" />
                <Trans>Open in Insights</Trans>
              </DropdownMenuItem>
            )}
            {canChange && (
              <>
                <DropdownMenuItem disabled={busy} onClick={() => setAsking('password')}>
                  <Lock className="size-4" />
                  <span>{hasPassword ? t`Change password` : t`Set a password`}</span>
                </DropdownMenuItem>
                {hasPassword && (
                  <DropdownMenuItem disabled={busy} onClick={() => setAsking('no-password')}>
                    <LockOpen className="size-4" />
                    <Trans>Remove password</Trans>
                  </DropdownMenuItem>
                )}
                <DropdownMenuCheckboxItem
                  checked={allowDateChanges}
                  disabled={busy}
                  closeOnClick
                  onCheckedChange={next => void save({ allowDateChanges: next })}
                >
                  <Calendar className="size-4" />
                  <Trans>Let others change the dates</Trans>
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => setAsking('delete')}>
                  <Trash2 className="size-4" />
                  <Trans>Delete link</Trans>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** The project's links to single charts, for as long as it has any. */
export const SharedCharts = ({ query }: { query: string }) => {
  const found = useAtomValue(sharedChartsAtom)
  const fetchSharedCharts = useSetAtom(fetchSharedChartsAtom)
  const typed = query.trim().toLowerCase()
  const charts = found?.charts?.filter(({ displayName }) => displayName.toLowerCase().includes(typed)) ?? []
  if (!found?.failed && charts.length === 0) return null

  return (
    <section className="pt-6">
      <SectionHeader title={t`Shared charts`} />
      {found?.failed && (
        <div className="flex items-center gap-2 py-2 text-muted-foreground text-sm">
          <Trans>Couldn't load the links to charts.</Trans>
          <Button variant="outline" size="sm" onClick={() => fetchSharedCharts()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      )}
      <div className="divide-y divide-border/60 md:grid md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:gap-x-8">
        {charts.map(chart => (
          <SharedChartRow key={chart.id} chart={chart} />
        ))}
      </div>
    </section>
  )
}
