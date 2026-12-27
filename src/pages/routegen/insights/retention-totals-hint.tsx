import { Trans } from '@lingui/react/macro'
import { CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { totalsHint } from './retention-totals'

/** A line under the event rows, which says more on its icon. */
export const RowsHint = ({ more, children }: { more: ReactNode; children: ReactNode }) => (
  <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
    <Tooltip>
      <TooltipTrigger className="mt-px inline-flex shrink-0 cursor-help items-center">
        <CircleHelp className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="max-w-xs text-xs">
        {more}
      </TooltipContent>
    </Tooltip>
    <span>{children}</span>
  </div>
)

/** The one of a retention that adds up: who is in it, and for how long they count. */
export const RetentionTotalsHint = ({ granularity }: { granularity?: Granularity }) => (
  <RowsHint
    more={
      <Trans>
        The filters and the breakdown below look at the first event. To narrow the second one, filter its own row. With
        the same event in both, the first one counts too.
      </Trans>
    }
  >
    {totalsHint(granularity)}
  </RowsHint>
)
