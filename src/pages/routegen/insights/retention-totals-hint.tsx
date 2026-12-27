import { Trans } from '@lingui/react/macro'
import { CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Granularity, RetentionJoin } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { sentenceGap } from '@/lib/intl'
import type { RetentionDays } from './retention-days'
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

/** Said of rows A and B, where the filters of the whole chart don't look at both (see hasValues). */
export const FiltersLookAtA = () => (
  <>
    {sentenceGap()}
    <Trans>The filters and the breakdown below look at A. To narrow B, filter its own row.</Trans>
  </>
)

/** The one of a retention that adds up: who is in it, for how long they count, and what they are divided by. */
export const RetentionTotalsHint = ({
  join,
  days,
  granularity,
  ofSpend,
}: {
  join: RetentionJoin
  days: RetentionDays
  granularity?: Granularity
  ofSpend: boolean
}) => (
  <RowsHint
    more={
      <Trans>
        The filters and the breakdown below look at the first event. To narrow the second one, filter its own row. With
        the same event in both, the first one counts too.
      </Trans>
    }
  >
    {totalsHint(join, days, granularity)}
    {ofSpend ? (
      <>
        {sentenceGap()}
        <Trans>The event you divide by counts on the dates people start, whoever did it.</Trans>
      </>
    ) : null}
  </RowsHint>
)
