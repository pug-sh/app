import { Trans } from '@lingui/react/macro'
import { ProfileListEventAggregation } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { measureOf } from './_event'

const Name = ({ children }: { children: string }) => (
  <span
    translate="no"
    title={children}
    className="inline-block max-w-40 truncate align-bottom font-mono normal-case tracking-normal"
  >
    {children}
  </span>
)

// What each person's number is, over its column and in the sort chip.
export const EventLabel = ({ entry }: { entry: EventFilterEntry }) => {
  const measure = measureOf(entry)
  if (!measure) return entry.kind ? <Name>{entry.kind}</Name> : <Trans>Any event</Trans>

  const { aggregation, property } = measure
  if (aggregation === ProfileListEventAggregation.SUM) {
    return (
      <Trans>
        Sum of <Name>{property}</Name>
      </Trans>
    )
  }
  if (aggregation === ProfileListEventAggregation.AVG) {
    return (
      <Trans>
        Average of <Name>{property}</Name>
      </Trans>
    )
  }
  if (aggregation === ProfileListEventAggregation.MIN) {
    return (
      <Trans>
        Min of <Name>{property}</Name>
      </Trans>
    )
  }
  return (
    <Trans>
      Max of <Name>{property}</Name>
    </Trans>
  )
}
