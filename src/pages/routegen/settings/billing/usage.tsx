import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { CalendarRange, Clock, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { GetUsageResponse } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { usageRPCAtom } from '@/api/rpc'
import LoadError from '@/components/load-error'
import { OptionChip } from '@/components/option-chip'
import PendingFigure from '@/components/pending-figure'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { activeOrgAtom, projectsAtom, projectsLoadedAtom } from '@/data/workspace.atoms'
import { useBilling } from '@/hooks/use-billing'
import { type Usage as Allowance, allowanceUsage, formatEvents, hasLiveSubscription, TONE_FILL } from '@/lib/billing'
import { rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { toProtoTimeRange, tsToDate, validDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import ProjectBreakdown from './project-breakdown'
import { UsageChart } from './usage-chart'
import {
  buildUsageSeries,
  CURRENT_PERIOD,
  DAILY_ROW_CAP,
  formatPeriod,
  formatUtcStamp,
  granularityOptions,
  isLongRange,
  orgPeriod,
  rangeOptions,
  resolveUsageWindow,
  type UsageGranularity,
  type UsageRange,
  unmeteredTailDays,
  usageSeriesColors,
  type WindowState,
  windowState,
} from './usage-helpers'

// Carried with the response: derived from the picker, a pending pick would re-window and relabel it.
type Loaded = ReturnType<typeof resolveUsageWindow> & { usage: GetUsageResponse }

const NO_RANGE = { from: new Date(0), to: new Date(0) }

// Connect applies no deadline of its own, so a stalled socket would leave the page loading.
const LOAD_TIMEOUT_MS = 20_000

const BILLING_WAIT_MS = 3_000

const EMPTY_STATE_CLASS = cn('flex flex-col items-center justify-center py-16 text-muted-foreground')

const WindowTotal = ({
  state,
  total,
  allowance,
}: {
  state: WindowState
  total: number
  allowance: Allowance | null
}) => {
  if (state.kind === 'metered') {
    return (
      <span className="text-2xl tabular-nums">
        <span>{formatEvents(total)}</span>
        {allowance && (
          <>
            <span className="text-muted-foreground"> / {formatEvents(allowance.included)}</span>
            <span className="ml-2 text-sm text-muted-foreground">
              {plural(allowance.included, { one: 'free event', other: 'free events' })}
            </span>
          </>
        )}
      </span>
    )
  }
  return (
    <span className="text-2xl text-muted-foreground">{state.kind === 'pending' ? t`Not counted yet` : t`Unknown`}</span>
  )
}

const windowNote = (state: WindowState) => {
  if (state.kind === 'never') {
    return t`Usage has never been metered for this organization, so there is no count to show, not a zero.`
  }
  const meteredAt = formatUtcStamp(state.meteredAt)
  if (state.kind === 'pending') {
    return t`The meter has not reached this window yet, so there is no total for it, not a zero. Last metered ${meteredAt}.`
  }
  return t`Last metered ${meteredAt}`
}

const AllowanceBar = ({ allowance }: { allowance: Allowance }) => (
  <div
    className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted"
    role="progressbar"
    aria-label={t`Free events used this period`}
    aria-valuenow={allowance.percent}
    aria-valuemin={0}
    aria-valuemax={100}
  >
    <div className={cn('h-full rounded-full', TONE_FILL[allowance.tone])} style={{ width: `${allowance.percent}%` }} />
  </div>
)

const EmptyWindow = ({ unusable, metered }: { unusable: number; metered: boolean }) => {
  if (unusable > 0) {
    return (
      <div className={EMPTY_STATE_CLASS}>
        <p className="text-sm font-medium mb-1">
          <Trans>Usage could not be read for this window</Trans>
        </p>
        <p className="text-xs">
          {plural(unusable, {
            one: '# row was unusable, so there is no total to show, not a zero.',
            other: '# rows were unusable, so there is no total to show, not a zero.',
          })}
        </p>
      </div>
    )
  }
  return (
    <div className={EMPTY_STATE_CLASS}>
      <p className="text-sm font-medium mb-1">
        <Trans>No metered events in this window</Trans>
      </p>
      {metered && (
        <p className="text-xs">
          <Trans>A day with no events is stored as no row at all.</Trans>
        </p>
      )}
    </div>
  )
}

const Usage = () => {
  const org = useAtomValue(activeOrgAtom)
  const projects = useAtomValue(projectsAtom)
  const projectsLoaded = useAtomValue(projectsLoadedAtom)
  const usageRPC = useAtomValue(usageRPCAtom)
  const themeRevision = useAtomValue(themeRevisionAtom)
  const billing = useBilling()

  // A subscriber never gets the usage period: their allowance and bill both run on the billing period.
  const status = billing.status
  const subscribed = !!status && hasLiveSubscription(status)
  const periodStartMs = validDate(tsToDate(subscribed ? status?.currentPeriodStart : status?.periodStart))?.getTime()
  const periodEndMs = validDate(tsToDate(subscribed ? status?.currentPeriodEnd : status?.periodEnd))?.getTime()
  // Memoized on the instants: billing refetches on a return to the tab, and a new object would refetch usage.
  const period = useMemo(
    () => orgPeriod(periodStartMs, periodEndMs, subscribed),
    [periodStartMs, periodEndMs, subscribed],
  )
  // Per render, since the memo never sees the clock.
  const currentPeriod = period && period.to.getTime() > Date.now() ? period : null

  const [picked, setPicked] = useState<UsageRange>(CURRENT_PERIOD)
  const [granularity, setGranularity] = useState<UsageGranularity>('period')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fetching, setFetching] = useState(false)

  // Range changes, Refresh and Retry race each other; only the latest request may paint.
  const latestRequestRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = ++latestRequestRef.current
    if (!org?.id) {
      setError(t`No organization selected`)
      // The bump above keeps an in-flight response from painting over this, and orphans its `finally`.
      setFetching(false)
      return
    }
    // Per call, or a tab left open overnight refreshes into yesterday's window.
    const requested = resolveUsageWindow(picked, currentPeriod, granularity)
    const protoRange = toProtoTimeRange(requested.range)
    setFetching(true)

    // Only the call is guarded, so a bug in the state updates reaches the error boundary, not a retry.
    let resp: GetUsageResponse
    try {
      resp = await usageRPC.getUsage({ orgId: org.id, range: protoRange }, { timeoutMs: LOAD_TIMEOUT_MS })
    } catch (err) {
      if (requestId !== latestRequestRef.current) return
      // Keeps `loaded`, so a flaky refresh leaves the data on screen.
      const fallback = t`Failed to load usage`
      setError(rpcErrorMessage(err, fallback))
      toastRPCError(err, fallback)
      return
    } finally {
      if (requestId === latestRequestRef.current) setFetching(false)
    }

    if (requestId !== latestRequestRef.current) return
    setLoaded({ ...requested, usage: resp })
    setError(null)
  }, [usageRPC, org, picked, granularity, currentPeriod])

  // Waits for billing so a cold load doesn't draw 30 days and then swap to the period, but never past BILLING_WAIT_MS.
  const [billingWaitOver, setBillingWaitOver] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setBillingWaitOver(true), BILLING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  const billingSettled = billing.loaded || !org || billingWaitOver
  useEffect(() => {
    if (billingSettled) load()
  }, [load, billingSettled])

  // Tracked here, not in load(), which also runs on mount and on range changes.
  const refresh = () => {
    trackFeature({ featureId: 'usage.refresh', featureName: 'Refresh usage' })
    load()
  }

  // Until projects load, a missing name is not yet a deleted project.
  const projectName = useCallback(
    (id: string) => {
      const known = projects.find(p => p.id === id)?.displayName
      if (known) return known
      const shortId = id.slice(0, 8)
      if (!projectsLoaded) return t`Project ${shortId}…`
      return t`Unknown project (${shortId}…)`
    },
    [projects, projectsLoaded],
  )

  const series = useMemo(
    () =>
      buildUsageSeries(
        loaded?.usage.daily ?? [],
        loaded?.range ?? NO_RANGE,
        projectName,
        validDate(tsToDate(loaded?.usage.usageComputedAt)) ?? undefined,
        loaded?.buckets,
      ),
    [loaded, projectName],
  )

  useEffect(() => {
    if (series.outOfWindow === 0) return
    console.error(`usage: ${series.outOfWindow} out-of-window cell(s) in response for org ${org?.id ?? 'unknown'}`)
  }, [series.outOfWindow, org])

  // Keyed on themeRevision: the palette is module state (see lib/event-colors.ts).
  const seriesColors = useMemo(() => usageSeriesColors(series.names), [series.names, themeRevision])

  // What billing answers goes above this section, so drawn before it, the section would be pushed down.
  if (!loaded && !billingSettled) return null

  // Once a window is on screen, names that one, not the pending pick.
  const shown = loaded ?? resolveUsageWindow(picked, currentPeriod, granularity)
  const state =
    loaded && windowState(loaded.usage, loaded.range, series.projectTotals.length > 0 || series.outOfWindow === 0)
  const metered = state?.kind === 'metered'
  const unmeteredDays = loaded && metered ? unmeteredTailDays(loaded.range, state.meteredAt) : 0
  // The free allowance is for the current period, so a total of any other window isn't measured against it. That goes
  // for the last period's too, on screen until this one's lands.
  const current = shown.key === CURRENT_PERIOD && shown.range.from.getTime() === currentPeriod?.from.getTime()
  const allowanceFor = (events: number) => (current ? allowanceUsage(status, events) : null)
  const allowance = metered ? allowanceFor(series.windowTotal) : null

  const figure = () => {
    if (state) {
      return (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <WindowTotal state={state} total={series.windowTotal} allowance={allowance} />
          <span className="text-xs text-muted-foreground">{formatPeriod(shown.range.from, shown.range.to)}</span>
        </div>
      )
    }
    if (error) return <LoadError message={error} retry={load} />
    return (
      <div role="status" aria-label={t`Loading usage`} className="text-2xl">
        <PendingFigure />
      </div>
    )
  }

  const body = () => {
    if (!loaded || !state) {
      if (error) return null
      return (
        <>
          {allowanceFor(0) && <Skeleton className="mt-3 h-1.5 rounded-full bg-muted-foreground/15" />}
          <Skeleton className="mt-2.5 mb-0.5 h-3 w-48 bg-muted-foreground/15" />
          <Skeleton className="mt-6 h-70 bg-muted-foreground/8" />
        </>
      )
    }
    return (
      <>
        {allowance && <AllowanceBar allowance={allowance} />}
        {error && (
          <p className="mt-2 text-xs text-negative first-letter:uppercase">
            {t`${error}. Showing the last data that loaded.`}
          </p>
        )}
        {allowance?.tone === 'over' && (
          <p className="mt-2 text-xs text-negative">
            <Trans>
              You're past this period's free allowance. Nothing is being dropped: every event is still collected.
            </Trans>
          </p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{windowNote(state)}</p>
        {metered && (
          <>
            {series.outOfWindow > 0 && (
              <p className="mt-2 text-xs text-caution">
                {plural(series.outOfWindow, {
                  one: '# usage row fell outside the requested window and is missing from these totals.',
                  other: '# usage rows fell outside the requested window and are missing from these totals.',
                })}
              </p>
            )}
            {unmeteredDays > 0 && (
              <p className="mt-2 text-xs text-caution">
                {plural(unmeteredDays, {
                  1: 'Today is unmetered, not zero.',
                  other: 'The # days through today are unmetered, not zero.',
                })}
              </p>
            )}
            {loaded.usage.daily.length >= DAILY_ROW_CAP && (
              <p className="mt-2 text-xs text-caution">
                <Trans>
                  This window hit the row limit for one request, so its latest days may be missing from these totals.
                  Pick a shorter window.
                </Trans>
              </p>
            )}
          </>
        )}
        <div className="mt-6">
          {metered && series.projectTotals.length > 0 ? (
            <UsageChart
              series={series}
              colors={seriesColors}
              granularity={loaded.granularity}
              buckets={loaded.buckets}
            />
          ) : (
            <EmptyWindow unusable={series.outOfWindow} metered={metered && unmeteredDays === 0} />
          )}
        </div>
      </>
    )
  }

  return (
    <>
      <section>
        <SectionHeader
          title={t`Events`}
          description={t`Distinct events recorded across every project in this organization. Counted in UTC, so days and periods here won't line up with a project reporting in another timezone.`}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {figure()}
          {/* First on a phone, where it takes a line of its own, so the bar stays under its figure. */}
          <div className="flex shrink-0 items-center gap-2 max-sm:order-first max-sm:w-full max-sm:flex-wrap">
            <OptionChip
              label={t`range`}
              icon={CalendarRange}
              options={rangeOptions(shown.periodLabel ?? currentPeriod?.label)}
              value={shown.key}
              onChange={key => {
                // A pick that failed is still `picked`, and setPicked bails on an unchanged value.
                if (key === picked) load()
                else setPicked(key)
                trackFeature({ featureId: 'usage.range', featureName: 'Usage range' })
              }}
            />
            {isLongRange(shown.key) && (
              <div className="max-sm:order-last max-sm:w-full">
                <OptionChip
                  label={t`granularity`}
                  icon={Clock}
                  options={granularityOptions(shown.granularityLabel ?? currentPeriod?.unit)}
                  value={shown.granularity}
                  onChange={value => {
                    if (value === granularity) load()
                    else setGranularity(value)
                    trackFeature({ featureId: 'usage.granularity', featureName: 'Usage granularity' })
                  }}
                />
              </div>
            )}
            <Button variant="ghost" size="sm" onClick={refresh} disabled={fetching} aria-label={t`Refresh usage`}>
              <RefreshCw className={fetching && loaded ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </div>
        </div>
        {body()}
      </section>

      {(metered || (!loaded && !error)) && (
        <ProjectBreakdown
          projectTotals={loaded && series.projectTotals}
          windowTotal={series.windowTotal}
          colors={seriesColors}
          pendingRows={Math.min(projects.length, 5)}
        />
      )}
    </>
  )
}

export default Usage
