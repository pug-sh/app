import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Funnel } from 'lucide-react'
import type { PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import type { EmptyQualifier } from '@/components/activity-map-view'
import { FILTER_OPERATORS, filterValueLabel } from '@/components/event-filters/filter-model'
import { fromProtoFilter } from '@/components/event-filters/filter-proto'
import { filterSubject } from '@/components/event-filters/visit-filters'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { dashboardFilterOverlap } from './dashboard-filters'

type Overlap = ReturnType<typeof dashboardFilterOverlap>

export const filteredEmptyQualifier = (overlap: Overlap, filtered: boolean): EmptyQualifier | undefined => {
  if (overlap.filters.length > 0) return 'both'
  return filtered ? 'dashboard' : undefined
}

const Name = ({ children }: { children: string }) => (
  <span translate="no" className="font-mono">
    {children}
  </span>
)

const describeFilter = (filter: PropertyFilter) => {
  const active = fromProtoFilter(filter)
  const symbol = FILTER_OPERATORS.find(option => option.value === active.operator)?.symbol
  return [filterSubject(active), symbol, filterValueLabel(active)].filter(Boolean).join(' ')
}

export const FilterOverlapFlag = ({ overlap }: { overlap: Overlap }) => (
  <Tooltip>
    <TooltipTrigger
      aria-label={t`Overlaps the dashboard filters`}
      className="mt-1 ml-auto inline-flex shrink-0 cursor-help text-muted-foreground transition-colors hover:text-foreground"
    >
      <Funnel className="size-3.5" />
    </TooltipTrigger>
    <TooltipContent side="bottom" align="end" className="flex-col items-start">
      {[...new Set(overlap.filters.map(describeFilter))].map(condition => (
        <p key={condition}>
          <Trans>
            Has its own <Name>{condition}</Name> filter. Both apply.
          </Trans>
        </p>
      ))}
      {overlap.splits.map(property => (
        <p key={property}>
          <Trans>
            Split by <Name>{property}</Name>, which the dashboard filters.
          </Trans>
        </p>
      ))}
    </TooltipContent>
  </Tooltip>
)
