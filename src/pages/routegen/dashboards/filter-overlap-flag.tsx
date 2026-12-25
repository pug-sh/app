import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Funnel } from 'lucide-react'
import type { PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import { FILTER_OPERATORS, filterValueLabel } from '@/components/event-filters/filter-model'
import { fromProtoFilter } from '@/components/event-filters/filter-proto'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { dashboardFilterOverlap } from './dashboard-filters'

type Overlap = ReturnType<typeof dashboardFilterOverlap>

export const filteredEmptyQualifier = (overlap: Overlap, filtered: boolean) => {
  /* oxlint-disable lingui/no-unlocalized-strings -- the end of a sentence Insights has yet to mark, in content.tsx */
  if (overlap.filters.length > 0) return "under both this tile's filters and the dashboard's"
  if (filtered) return 'under the dashboard filters'
  /* oxlint-enable lingui/no-unlocalized-strings */
  return undefined
}

const Name = ({ children }: { children: string }) => (
  <span translate="no" className="font-mono">
    {children}
  </span>
)

const describeFilter = (filter: PropertyFilter) => {
  const active = fromProtoFilter(filter)
  const symbol = FILTER_OPERATORS.find(option => option.value === active.operator)?.symbol
  return [active.property, symbol, filterValueLabel(active)].filter(Boolean).join(' ')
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
