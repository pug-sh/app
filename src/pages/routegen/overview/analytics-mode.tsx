import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import ProjectLink from '@/components/project-link'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { sentenceGap } from '@/lib/intl'
import type { CompareTo } from '../dashboards/compare-query'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { ActivityMapTile } from './activity-map-tile'
import { activeUsersTitle, buildTopEventsQuery, buildTrendsQuery, eventsPerUserTitle } from './analytics-queries'
import BreakdownTile from './breakdown-tile'
import { DeferredTile } from './deferred-tile'
import FunnelTile from './funnel-tile'
import type { GlobalOverrides } from './global-overrides'
import KpiTile from './kpi-tile'
import { overviewBindingsAtom, overviewSchemaAtom } from './overview.atoms'
import OverviewSectionHeader, { ActivityHeader } from './overview-section-header'
import { OverviewTileShell, ViaEvent } from './overview-tile-shell'
import { composeFunnelSteps } from './tile-bindings'
import { OverviewTileMenu } from './tile-menu'

// Device/acquisition auto-properties are queried literally rather than resolved from
// schema.autoPropertyKeys: that rollup is sparse and omits keys (e.g. $os) the raw
// events still carry. The Query RPC reads raw events, so these breakdowns populate.
const OS_PROPERTY = '$os'
const UTM_SOURCE_PROPERTY = '$utmSource'

type Props = GlobalOverrides & { compareTo: CompareTo }

const AnalyticsMode = ({ globalTimeRange, globalGranularity, compareTo }: Props) => {
  const schema = useAtomValue(overviewSchemaAtom)
  const bindings = useAtomValue(overviewBindingsAtom)
  // Without dates of the page's, a tile covers its own. Settled here, once for its chart and its links.
  const last30 = useMemo(
    () => globalTimeRange ?? resolveDashboardTimeRangePreset(TimeRangePreset.LAST_30_DAYS),
    [globalTimeRange],
  )
  const last90 = useMemo(
    () => globalTimeRange ?? resolveDashboardTimeRangePreset(TimeRangePreset.LAST_90_DAYS),
    [globalTimeRange],
  )
  if (!schema || !bindings) return null

  const funnelSteps = composeFunnelSteps(bindings)
  const showConversionSection = funnelSteps.length >= 2
  // Prefer an explicit conversion-like event; otherwise the funnel's last step is the
  // deepest conversion. Only read in the showConversionSection branch, where funnelSteps
  // has >= 2 entries, so the fallback index is always valid.
  const conversionKind = bindings.conversionLike ?? funnelSteps[funnelSteps.length - 1]

  const activeQuery = buildTrendsQuery(bindings.primary, AggregationType.UNIQUE_USERS)
  const conversionQuery = buildTrendsQuery(conversionKind, AggregationType.TOTAL)
  const topEventsQuery = buildTopEventsQuery()

  return (
    <div className="flex flex-col gap-9">
      <section className="flex flex-col gap-4">
        <ActivityHeader />
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
            <KpiTile
              title={activeUsersTitle(globalGranularity)}
              via={bindings.primary}
              query={buildTrendsQuery(bindings.primary, AggregationType.UNIQUE_USERS)}
              range={last30}
              granularity={globalGranularity}
              queryKeyPrefix="overview-kpi-active"
              compareTo={compareTo}
            />
            <KpiTile
              title={t`Event volume`}
              via={bindings.primary}
              query={buildTrendsQuery(bindings.primary, AggregationType.TOTAL)}
              range={last30}
              granularity={globalGranularity}
              queryKeyPrefix="overview-kpi-volume"
              compareTo={compareTo}
            />
            <KpiTile
              title={eventsPerUserTitle(globalGranularity)}
              via={bindings.primary}
              query={buildTrendsQuery(bindings.primary, AggregationType.PER_USER_AVG)}
              range={last30}
              granularity={globalGranularity}
              queryKeyPrefix="overview-kpi-avg-per-user"
              compareTo={compareTo}
            />
            {bindings.signinLike ? (
              <KpiTile
                title={t`New signups`}
                via={bindings.signinLike}
                // The title promises a count over the whole window, so the aggregation has to be one
                // whose buckets sum. Per-bucket uniques don't, and would render a sixty-signup month
                // as the average: "New signups: 2".
                query={buildTrendsQuery(bindings.signinLike, AggregationType.TOTAL)}
                range={last30}
                granularity={globalGranularity}
                queryKeyPrefix="overview-kpi-signups"
                compareTo={compareTo}
              />
            ) : null}
            {bindings.conversionLike ? (
              <KpiTile
                title={t`Conversions`}
                via={bindings.conversionLike}
                query={buildTrendsQuery(bindings.conversionLike, AggregationType.TOTAL)}
                range={last30}
                granularity={globalGranularity}
                queryKeyPrefix="overview-kpi-conversions"
                compareTo={compareTo}
              />
            ) : null}
          </div>

          <div className="grid min-h-0 grid-cols-1 gap-3.5 lg:h-[440px] lg:grid-cols-5">
            <div className="h-[440px] min-h-0 overflow-hidden lg:col-span-2 lg:h-full">
              <ActivityMapTile primary={bindings.primary} range={last30} granularity={globalGranularity} />
            </div>
            <div className="min-h-0 overflow-hidden lg:col-span-3 lg:h-full">
              <OverviewTileShell
                title={t`Active users trend`}
                footer={<ViaEvent event={bindings.primary} />}
                menu={
                  <OverviewTileMenu
                    title={t`Active users trend`}
                    query={activeQuery}
                    range={last90}
                    granularity={globalGranularity}
                  />
                }
                contentClassName="flex flex-col"
                className="h-[440px] lg:h-full"
              >
                <div className="min-h-0 flex-1">
                  <DashboardInsightContent
                    query={activeQuery}
                    defaultTimeRange={undefined}
                    timeRangeOverride={last90}
                    granularityOverride={globalGranularity}
                    viewMode={DashboardTileViewMode.LINE}
                    queryKeyPrefix="overview-trend-active"
                    compact
                    lightMetrics
                  />
                </div>
              </OverviewTileShell>
            </div>
          </div>
        </div>
      </section>

      {showConversionSection ? (
        <section className="flex flex-col gap-4">
          <OverviewSectionHeader title={t`Conversion`} description={t`How users move toward your key outcome.`} />
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            <FunnelTile bindings={bindings} range={last30} granularity={globalGranularity} />
            <OverviewTileShell
              title={t`Conversion trend`}
              footer={<ViaEvent event={conversionKind} />}
              menu={
                <OverviewTileMenu
                  title={t`Conversion trend`}
                  query={conversionQuery}
                  range={last90}
                  granularity={globalGranularity}
                />
              }
              contentClassName="flex flex-col"
              className="h-[480px]"
            >
              <div className="min-h-0 flex-1">
                <DashboardInsightContent
                  query={conversionQuery}
                  defaultTimeRange={undefined}
                  timeRangeOverride={last90}
                  granularityOverride={globalGranularity}
                  viewMode={DashboardTileViewMode.LINE}
                  queryKeyPrefix="overview-trend-conversion"
                  compact
                  lightMetrics
                />
              </div>
            </OverviewTileShell>
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-4">
        <OverviewSectionHeader title={t`Acquisition`} description={t`Where your users are coming from.`} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          <DeferredTile title={t`Platform breakdown`} className="h-[480px]">
            <BreakdownTile
              title={t`Platform breakdown`}
              eventKind={bindings.primary}
              breakdownProperty={OS_PROPERTY}
              queryKeyPrefix="overview-breakdown-os"
              range={last30}
              granularity={globalGranularity}
            />
          </DeferredTile>
          <DeferredTile title={t`Traffic source`} className="h-[480px]">
            <BreakdownTile
              title={t`Traffic source`}
              eventKind={bindings.primary}
              breakdownProperty={UTM_SOURCE_PROPERTY}
              queryKeyPrefix="overview-breakdown-utm-source"
              range={last30}
              granularity={globalGranularity}
            />
          </DeferredTile>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <OverviewSectionHeader title={t`Top events`} description={t`The most frequent events across all kinds.`} />
        <DeferredTile title={t`Most frequent events`} className="h-[420px]">
          <OverviewTileShell
            title={t`Most frequent events`}
            footer={t`across all events`}
            menu={
              <OverviewTileMenu
                title={t`Most frequent events`}
                query={topEventsQuery}
                range={last90}
                granularity={globalGranularity}
              />
            }
            className="h-[420px]"
          >
            <DashboardInsightContent
              query={topEventsQuery}
              defaultTimeRange={undefined}
              timeRangeOverride={last90}
              granularityOverride={globalGranularity}
              queryKeyPrefix="overview-top-events"
              compact
            />
          </OverviewTileShell>
        </DeferredTile>
      </section>

      <div className="border-t border-border/60 pt-1.5 text-center">
        <p className="text-xs text-muted-foreground">
          <Trans>Want a view tailored to your team?</Trans>
          {sentenceGap()}
          <ProjectLink href="/dashboards" className="text-link hover:underline underline-offset-4">
            <Trans>Build your own →</Trans>
          </ProjectLink>
        </p>
      </div>
    </div>
  )
}

export default AnalyticsMode
