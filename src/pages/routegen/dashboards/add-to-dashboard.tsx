import { useAtomValue, useSetAtom } from 'jotai'
import { Globe, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import type { DashboardTileInput } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { canAtom } from '@/auth/permissions'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Skeleton } from '@/components/ui/skeleton'
import { DASHBOARD_TIME_RANGE_PRESETS, fmtDateRange, resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { useProjectNavigate } from '@/lib/project-path'
import { errorReason, toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { UNTITLED_DASHBOARD_NAME } from './constants'
import {
  type AddTarget,
  addToDashboardAtom,
  dashboardListAtom,
  dashboardListErrorAtom,
  fetchDashboardsAtom,
} from './dashboard.atoms'

const HOUR_MS = 60 * 60 * 1000

// By name where both have one. Else by the days, and the hour they start at: a page left open keeps the end it had.
const sameRange = (a: TimeRange, b: TimeRange) => {
  if (a.label && b.label) return a.label === b.label
  return fmtDateRange(a) === fmtDateRange(b) && Math.abs(a.from.getTime() - b.from.getTime()) < HOUR_MS
}

const presetOf = (range: TimeRange | undefined) =>
  DASHBOARD_TIME_RANGE_PRESETS.find(preset => range && sameRange(range, preset.resolve()))?.value ??
  TimeRangePreset.UNSPECIFIED

// A tile follows its dashboard's range, so say which that is when the chart was showing another.
const rangeNote = (shown: TimeRange | undefined, preset: TimeRangePreset) => {
  const range = resolveDashboardTimeRangePreset(preset)
  if (!shown || sameRange(shown, range)) return undefined
  return `It shows the ${range.label?.toLowerCase()} there, as the rest of the dashboard does.`
}

type AddToDashboardProps = {
  tile: DashboardTileInput
  // The range the chart is showing. A text tile has none.
  range: TimeRange | undefined
  feature: { featureId: string; featureName: string }
  excludeId?: string
  onClose: () => void
}

const DashboardNameSkeleton = ({ className }: { className: string }) => (
  <div className="flex h-8 items-center px-2">
    <Skeleton className={cn('h-3 bg-muted-foreground/15', className)} />
  </div>
)

// The project's dashboards, to put a tile on one of them or on a new one. Its popup needs its own capture marker, since
// it's drawn outside <main> and lists what people named their dashboards.
export const AddToDashboard = ({ tile, range, feature, excludeId, onClose }: AddToDashboardProps) => {
  const dashboards = useAtomValue(dashboardListAtom)
  const error = useAtomValue(dashboardListErrorAtom)
  const canCreate = useAtomValue(canAtom)('create', 'dashboard')
  const fetchDashboards = useSetAtom(fetchDashboardsAtom)
  const addToDashboard = useSetAtom(addToDashboardAtom)
  const navigate = useProjectNavigate()
  const [query, setQuery] = useState('')

  useEffect(() => {
    fetchDashboards()
  }, [fetchDashboards])

  const add = async (target: AddTarget) => {
    onClose()
    const id = toast.loading('Adding to the dashboard')
    const open = (dashboardId: string) => ({ label: 'Open', onClick: () => navigate(`/dashboards/${dashboardId}`) })
    try {
      const { id: dashboardId, displayName } = await addToDashboard({ target, tile, feature })
      toast.success(`Added to ${displayName || UNTITLED_DASHBOARD_NAME}`, {
        id,
        description: rangeNote(range, target.defaultTimeRange),
        action: open(dashboardId),
      })
    } catch (err) {
      // The server gives a reason when it refuses. Without one the answer may be what was lost, not the tile.
      const unsure = !('newName' in target) && !errorReason(err)
      toastRPCError(err, 'Failed to add to the dashboard', {
        id,
        ...(unsure && {
          description: 'The tile may be there anyway. Check before you add it again.',
          action: open(target.id),
        }),
      })
    }
  }

  if (error && !dashboards) {
    return (
      <div className="flex items-center justify-between gap-2 p-2.5 text-muted-foreground text-sm">
        {error}
        <Button size="sm" variant="outline" onClick={() => fetchDashboards()}>
          Retry
        </Button>
      </div>
    )
  }

  const search = <CommandInput autoFocus value={query} onValueChange={setQuery} placeholder="Search dashboards" />
  // Without New dashboard, which an early Enter would pick.
  if (!dashboards) {
    return (
      <Command shouldFilter={false} label="Dashboards">
        {search}
        <div role="status" aria-label="Loading dashboards" className="p-1">
          <DashboardNameSkeleton className="w-36" />
          <DashboardNameSkeleton className="w-24" />
          <DashboardNameSkeleton className="w-44" />
        </div>
      </Command>
    )
  }

  const typed = query.trim()
  const others = dashboards.filter(dashboard => dashboard.id !== excludeId)
  const matches = others.filter(dashboard => dashboard.displayName.toLowerCase().includes(typed.toLowerCase()))
  const noneYet = excludeId ? 'No other dashboards yet' : 'No dashboards yet'

  return (
    <Command shouldFilter={false} label="Dashboards">
      {search}
      <CommandList className="max-h-none">
        {matches.length > 0 ? (
          <CommandGroup className="max-h-60 overflow-y-auto">
            {matches.map(dashboard => (
              <CommandItem key={dashboard.id} value={dashboard.id} onSelect={() => add(dashboard)}>
                <span className="truncate">{dashboard.displayName || UNTITLED_DASHBOARD_NAME}</span>
                {dashboard.shareId ? (
                  <span
                    data-slot="command-shortcut"
                    className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground text-xs"
                  >
                    <Globe className="size-3" />
                    Public
                  </span>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : (
          <p className="px-3 py-2 text-muted-foreground text-xs">
            {others.length > 0 ? 'No dashboards found' : noneYet}
          </p>
        )}
        {canCreate ? (
          <CommandGroup className="border-border/60 border-t">
            <CommandItem
              value="new"
              onSelect={() => add({ newName: typed || UNTITLED_DASHBOARD_NAME, defaultTimeRange: presetOf(range) })}
            >
              <Plus />
              <span className="truncate">{typed ? `New dashboard “${typed}”` : 'New dashboard'}</span>
            </CommandItem>
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  )
}
