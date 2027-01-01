import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { ArrowRight, Filter, X } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ProfileFunnelSummary } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { WhyNoProfile } from '@/components/cookieless-note'
import { OptionChip } from '@/components/option-chip'
import { SentName } from '@/components/sent-name'
import { Skeleton } from '@/components/ui/skeleton'
import { useEventNamer, useSavedEvents } from '@/hooks/use-saved-events'
import { filterLabel } from '@/lib/chart-query-label'
import { type CountedPeople, type FunnelPeople, type FunnelSide, type PeopleCounts, stepsOf } from '@/lib/funnel-people'
import { formatChoice, formatCount, formatWholeSpan, nameComma } from '@/lib/intl'
import { emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { hasSavedEvent, type NameOf } from '@/lib/saved-events'
import { cn } from '@/lib/utils'

// A list can be about one step of a funnel, in the place of an event: who completed it, or who got no further than the
// step before.

const namesOf = ({ events }: InsightQuerySpec, nameOf: NameOf) =>
  events.map(({ event }) => (event?.kind ? nameOf(event.kind) : t`Any event`))

// The property whose values a funnel counts each once, if it doesn't count people.
export const triedBy = ({ sameProperties }: InsightQuerySpec) => sameProperties.at(0)

const joined = (labels: string[], operator: LogicalOperator) =>
  operator === LogicalOperator.OR ? formatChoice(labels) : labels.join(nameComma())

// What narrows the whole chart: "country India, plan pro".
export const filtersLabel = ({ filterGroups, filterGroupsOperator }: InsightQuerySpec) => {
  const groups = filterGroups.filter(({ filters }) => filters.length > 0)
  return joined(
    groups.map(({ filters, operator }) => joined(filters.map(filterLabel), operator)),
    filterGroupsOperator,
  )
}

// One part of a split: "payment_method UPI".
const partLabel = (part: Record<string, string>) =>
  Object.entries(part)
    .map(([property, value]) => {
      const label = value ? propertyValueLabel(property, value) : emptyValueLabel(property)
      return `${property.replace(/^\$/, '')} ${label}`
    })
    .join(nameComma())

/** What else is said of a chart, each after a comma. */
export const Details = ({ of }: { of: ReactNode[] }) =>
  of.filter(Boolean).map((detail, index) => (
    <Fragment key={index}>
      {nameComma()}
      {detail}
    </Fragment>
  ))

const WayThere = ({ spec, step, part, names }: FunnelPeople & { names: string[] }) => {
  const limit = spec.conversionWindow && formatWholeSpan(Number(spec.conversionWindow.seconds))
  const property = triedBy(spec)
  const filters = filtersLabel(spec)
  const details = [
    limit && <Trans>within {limit}</Trans>,
    property && (
      <Trans>
        once per <SentName>{property}</SentName>
      </Trans>
    ),
    part && <span translate="no">{partLabel(part)}</span>,
    filters && <span translate="no">{filters}</span>,
  ]

  return (
    <div className="px-1 text-xs text-muted-foreground">
      <ol className="inline">
        {names.map((name, index) => (
          <li key={index} className="inline">
            {index > 0 && <ArrowRight aria-hidden className="mx-1.5 inline size-3" />}
            <span className={cn(index + 1 === step && 'text-foreground')}>
              <SentName>{name}</SentName>
            </span>
            {spec.events[index].event?.filters.map((filter, at) => (
              <span key={at} translate="no">
                {nameComma()}
                {filterLabel(filter)}
              </span>
            ))}
          </li>
        ))}
      </ol>
      <Details of={details} />
    </div>
  )
}

const sideLabel = (side: FunnelSide) => {
  if (side === 'completed') return t({ message: 'Completed', context: "the name of a funnel's step follows" })
  return side === 'before' ? t`Dropped off before` : t`Never got to`
}

/** The chart over the list of its people: whom of it the list has, its dates, and what it is about. */
export const ChartEntry = ({
  children,
  removeLabel,
  onRemove,
}: {
  children: ReactNode
  removeLabel: string
  onRemove: () => void
}) => (
  <div className="flex items-center gap-2">
    <div className="inline-flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1">
      {children}
    </div>
    <button
      type="button"
      aria-label={removeLabel}
      onClick={onRemove}
      className="self-center rounded p-1 text-faint transition-colors hover:bg-muted/50 hover:text-foreground"
    >
      <X className="size-3" />
    </button>
  </div>
)

/** A funnel over its list, with the way through it. */
export const FunnelEntry = ({
  people,
  dates,
  onStep,
  onRemove,
}: {
  people: FunnelPeople
  dates: ReactNode
  onStep: (step: number) => void
  onRemove: () => void
}) => {
  const hasSaved = hasSavedEvent(people.spec)
  const { events: saved, failed } = useSavedEvents(hasSaved)
  const nameOf = useEventNamer()
  const names = namesOf(people.spec, nameOf)
  // Its chip is the name of a step.
  if (hasSaved && !saved && !failed) return <Skeleton className="h-9.5 w-full max-w-lg" />

  return (
    <ChartEntry removeLabel={t`Remove funnel`} onRemove={onRemove}>
      <OptionChip
        label={sideLabel(people.side)}
        icon={Filter}
        options={stepsOf(people).map(step => ({ label: `${step}. ${names[step - 1]}`, value: step }))}
        value={people.step}
        onChange={onStep}
        translate="no"
      />
      {dates}
      <WayThere {...people} names={names} />
    </ChartEntry>
  )
}

/** How many of a chart's people have a profile to list. */
export const listableOf = (counts: PeopleCounts) => {
  const { personCount, cookielessPersonCount, crawlerPersonCount, deletedPersonCount } = counts
  return Number(personCount - cookielessPersonCount - crawlerPersonCount - deletedPersonCount)
}

// How many tries the funnel counted, where the list has the people behind them.
const TriesLine = ({ people, count, persons }: { people: FunnelPeople; count: number; persons: number }) => {
  const nameOf = useEventNamer()
  const tries = formatCount(count)
  const property = <SentName>{triedBy(people.spec) ?? ''}</SentName>
  const step = <SentName>{namesOf(people.spec, nameOf)[people.step - 1]}</SentName>
  if (people.side === 'completed') {
    return (
      <Trans>
        {tries} {property} completed {step}, from <Plural value={persons} one="# person" other="# people" />.
      </Trans>
    )
  }
  if (people.side === 'before') {
    return (
      <Trans>
        {tries} {property} dropped off before {step}, from <Plural value={persons} one="# person" other="# people" />.
      </Trans>
    )
  }
  return (
    <Trans>
      {tries} {property} never got to {step}, from <Plural value={persons} one="# person" other="# people" />.
    </Trans>
  )
}

/** Why a list has fewer people than its chart counts, a line for each reason there is. */
export const PeopleNotes = ({
  counted: { funnel, counts },
  className,
}: {
  counted: CountedPeople
  className?: string
}) => {
  const persons = Number(counts.personCount)
  const [cookieless, crawlers] = [Number(counts.cookielessPersonCount), Number(counts.crawlerPersonCount)]
  const deleted = Number(counts.deletedPersonCount)
  const total = formatCount(persons)
  const lines = [
    funnel && funnel.count !== persons && <TriesLine people={funnel} count={funnel.count} persons={persons} />,
    cookieless > 0 && (
      <>
        {plural(cookieless, {
          one: `# of the ${total} hasn't accepted tracking, so they can't be listed.`,
          other: `# of the ${total} haven't accepted tracking, so they can't be listed.`,
        })}
        <WhyNoProfile />
      </>
    ),
    crawlers > 0 &&
      plural(crawlers, {
        one: `# of the ${total} is an AI crawler, which is never listed.`,
        other: `# of the ${total} are AI crawlers, which are never listed.`,
      }),
    deleted > 0 &&
      plural(deleted, {
        one: `# of the ${total} has been deleted since.`,
        other: `# of the ${total} have been deleted since.`,
      }),
  ].filter(Boolean)
  if (lines.length === 0) return null

  return (
    // Keyed by the counts, since a page translator keeps the numbers of the ones before.
    <div
      key={[funnel?.count, persons, cookieless, crawlers, deleted].join()}
      className={cn('space-y-1 text-xs text-muted-foreground', className)}
    >
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  )
}

/** The tries that put somebody in the list: the one begun first, and how many more there are. */
export const Tries = ({ summary: { count, values } }: { summary: ProfileFunnelSummary }) => {
  const others = Number(count) - 1
  const named = values.join(nameComma())
  const more = Number(count) - values.length
  const all = more > 0 ? t({ message: `${named} and ${more} more`, context: 'values of a property' }) : named
  return (
    <span translate="no" title={all} className="flex gap-1.5 whitespace-nowrap font-mono text-xs">
      <span className="max-w-40 truncate">{values.at(0)}</span>
      {others > 0 && <span className="text-muted-foreground">+{formatCount(others)}</span>}
    </span>
  )
}
