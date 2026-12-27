import { Trans } from '@lingui/react/macro'
import { CircleHelp } from 'lucide-react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { totalsHint } from './retention-totals'

/** The line under the two events of a retention that adds up: who is in it, and for how long they count. */
export const RetentionTotalsHint = ({ granularity }: { granularity?: Granularity }) => (
  <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
    <Tooltip>
      <TooltipTrigger className="mt-px inline-flex shrink-0 cursor-help items-center">
        <CircleHelp className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="max-w-xs text-xs">
        <Trans>
          The filters and the breakdown below look at the first event. To narrow the second one, filter its own row.
          With the same event in both, the first one counts too.
        </Trans>
      </TooltipContent>
    </Tooltip>
    <span>{totalsHint(granularity)}</span>
  </div>
)
