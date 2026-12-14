import { replaceUrlIfChanged, setOrDelete } from '@/hooks/use-filter-query-params'
import { last24HoursRange } from '@/lib/date-presets'
import { COMPARE_TO, type CompareTo } from '../dashboards/compare-query'
import { isTrafficStatId, type TrafficStatId } from './traffic-queries'

// Overview-local URL state: in traffic mode, which stat drives the chart, and in both modes what the
// page compares against. The Traffic vs Product view
// mode is a persisted preference, not URL state — see overviewModeAtom in overview.atoms.ts. Kept out
// of the shared insights filter-params hook (that's for the Insights page's filter grammar) since this
// is specific to this page. Time range + granularity still ride the shared
// readTimeGranularityQueryParams helpers.
export type OverviewMode = 'traffic' | 'product'

const STAT_PARAM = 'stat'
const COMPARE_PARAM = 'compare'

const DEFAULT_TRAFFIC_STAT: TrafficStatId = 'users'
const DEFAULT_COMPARE_TO: CompareTo = 'prior'

// The default landing window for both overview modes: the last 24 hours, hour-bucketed (granularity
// resolves to HOUR from this range via autoGranularity). One line so the default policy lives here
// while the range primitive stays in date-presets.
export const resolveOverviewDefaultRange = () => last24HoursRange()

export const readTrafficStat = (search = window.location.search) => {
  const raw = new URLSearchParams(search).get(STAT_PARAM)
  return isTrafficStatId(raw) ? raw : DEFAULT_TRAFFIC_STAT
}

// The stat only applies in traffic mode, so `mode` gates it: drop the param in product mode and when
// it's the default, keeping a shared link clean.
export const writeTrafficStatParam = (mode: OverviewMode, stat: TrafficStatId) => {
  const url = new URL(window.location.href)
  setOrDelete(url, STAT_PARAM, mode === 'traffic' && stat !== DEFAULT_TRAFFIC_STAT ? stat : undefined)
  replaceUrlIfChanged(url)
}

const isCompareTo = (value: string | null): value is CompareTo => COMPARE_TO.some(option => option === value)

// An unknown value, from an old or hand-edited link, reads as the default.
export const readCompareTo = (search = window.location.search) => {
  const raw = new URLSearchParams(search).get(COMPARE_PARAM)
  return isCompareTo(raw) ? raw : DEFAULT_COMPARE_TO
}

// The default stays out of the URL, as the stat's does.
export const writeCompareParam = (compareTo: CompareTo) => {
  const url = new URL(window.location.href)
  setOrDelete(url, COMPARE_PARAM, compareTo === DEFAULT_COMPARE_TO ? undefined : compareTo)
  replaceUrlIfChanged(url)
}
