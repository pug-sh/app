import { create } from '@bufbuild/protobuf'
import { Trans } from '@lingui/react/macro'
import {
  AggregationType,
  type Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import ProjectLink from '@/components/project-link'
import { SentName } from '@/components/sent-name'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { chartHref } from '@/lib/insights-link'
import { formatList } from '@/lib/intl'
import { chartEntry } from '@/lib/page-entry'
import { hasSavedEvent, type NameOf } from '@/lib/saved-events'
import { lacking, type SchemaOf } from './breakdown-step'

/** The people that a funnel's last step counted in each part, as a trend: that needs no step after it. */
export const lastStepTrend = (funnel: InsightQuerySpec) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: funnel.events.at(-1)?.event, aggregation: AggregationType.UNIQUE_USERS }],
    filterGroups: funnel.filterGroups,
    filterGroupsOperator: funnel.filterGroupsOperator,
    breakdowns: funnel.breakdowns,
    breakdownLimit: funnel.breakdownLimit,
    includeCookieless: funnel.includeCookieless,
    includeBots: funnel.includeBots,
  })

/** In place of a funnel split by its last step: why it has nothing to show, and where the answer is. */
export const LastStepSplit = ({
  spec,
  schemaOf,
  nameOf,
  range,
  granularity,
  exactStart,
}: {
  spec: InsightQuerySpec
  schemaOf: SchemaOf
  nameOf: NameOf
  range: TimeRange | undefined
  granularity: Granularity
  exactStart: boolean
}) => {
  const kinds = spec.events.map(({ event }) => event?.kind ?? '')
  const event = nameOf(kinds.at(-1) ?? '')
  const properties = spec.breakdowns.map(({ property }) => property)
  const lacks = kinds.map(kind => lacking(schemaOf(kind), properties))
  // Where every step is known, no other has all of these: the funnel would go by that one.
  const has = lacks.includes(undefined) ? [] : properties.filter(property => !lacks.at(-1)?.includes(property))
  const [onlyThere, splitBy] = [formatList(has), formatList(properties)]
  // None for tries: each is a person and a value, and a trend counts one or the other.
  const countsPeople = spec.sameProperties.length === 0
  const { events: saved } = useSavedEvents(hasSavedEvent(spec))
  const href = range && countsPeople && chartHref(lastStepTrend(spec), range, granularity, { exactStart, saved })

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-3 py-16 text-center text-sm text-muted-foreground">
      {/* Keyed by the sentence, since a page translator keeps the words of the one before. */}
      <p key={onlyThere}>
        {has.length > 0 ? (
          <Trans>
            Only <SentName>{event}</SentName> has <SentName>{onlyThere}</SentName>, and it is the last step. Nothing
            comes after it, so there is no rate to compare.
          </Trans>
        ) : (
          <Trans>
            <SentName>{event}</SentName> is the last step. Nothing comes after it, so there is no rate to compare.
          </Trans>
        )}
      </p>
      {href && (
        <ProjectLink href={href} state={chartEntry()} className="text-link underline-offset-4 hover:underline">
          <Trans>
            See <SentName>{event}</SentName> by <SentName>{splitBy}</SentName> in Trends
          </Trans>
        </ProjectLink>
      )}
    </div>
  )
}
