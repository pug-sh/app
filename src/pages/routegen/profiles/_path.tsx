import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Filter } from 'lucide-react'
import type { ReactNode } from 'react'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { UserFlowNode_Role } from '@/api/genproto/shared/insights/v1/insights_pb'
import { filterLabel } from '@/lib/chart-query-label'
import { formatWholeSpan, nameComma } from '@/lib/intl'
import type { PathNode, PathPeople } from '@/lib/path-people'
import { propertyValueLabel } from '@/lib/property-values'
import { columnName } from '../insights/charts/path-marks'
import {
  eventName,
  isPicked,
  nodeLabel,
  parseUserFlowConfig,
  pathTitle,
  type UserFlowConfig,
  userFlowNodeProperty,
} from '../insights/user-flow'
import { ChartEntry, Details, filtersLabel } from './_funnel'

// A list can be about one place in a user flow, in the place of an event: a step, what follows it, or that nothing
// does.

const { UNSPECIFIED, PICKED } = UserFlowNode_Role

// "page_view (url /prices)", since a flow can have two events of the same kind.
const eventLabel = (event?: EventFilter) => {
  if (!event) return undefined
  const name = eventName(event.kind)
  const filters = event.filters.map(filterLabel).join(nameComma())
  return filters ? `${name} (${filters})` : name
}

// How far the step is from the event, in the words of the chart's columns.
const placeLabel = ({ depth, role }: PathNode, { form, steps }: UserFlowConfig) =>
  role === PICKED ? t`Event` : columnName({ form }, depth, steps - 1)

const stepsLabel = ({ spec, node, next, ended }: PathPeople, config: UserFlowConfig) => {
  const property = userFlowNodeProperty(config)
  const nameOf = (step: PathNode) => {
    const name = nodeLabel(step, { nodeProperty: property, before: spec.userFlow?.before })
    return property && step.role === UNSPECIFIED ? `${property.replace(/^\$/, '')} ${name}` : name
  }
  const name = nameOf(node)
  if (next) return `${name} → ${nameOf(next)}`
  if (!ended) return name
  return config.form === 'before' ? t`${name}, nothing before it` : t`${name}, nothing after it`
}

/** A user flow over its list, with the place in it that the list is about. */
export const PathEntry = ({
  people,
  dates,
  onRemove,
}: {
  people: PathPeople
  dates: ReactNode
  onRemove: () => void
}) => {
  const { spec, node } = people
  const { userFlow } = spec
  const config = parseUserFlowConfig(userFlow)
  const { within, scope, leaveOut } = config
  const limit = within && formatWholeSpan(Number(within.seconds))
  const event = isPicked(scope) && eventLabel(userFlow?.scope)
  const names = leaveOut.map(name => propertyValueLabel(userFlowNodeProperty(config), name)).join(nameComma())
  const filters = filtersLabel(spec)
  const details = [
    limit ? <Trans>within {limit}</Trans> : <Trans>in the same visit</Trans>,
    event && (
      <Trans>
        only <span translate="no">{event}</span>
      </Trans>
    ),
    names && (
      <Trans>
        without <span translate="no">{names}</span>
      </Trans>
    ),
    filters && <span translate="no">{filters}</span>,
  ]

  return (
    <ChartEntry removeLabel={t`Remove user flow`} onRemove={onRemove}>
      <span className="inline-flex min-h-7 overflow-hidden rounded-md border border-border text-xs">
        <span className="flex shrink-0 items-center gap-1 bg-muted/50 px-2 text-muted-foreground">
          <Filter className="size-3" />
          <span className="inline-block first-letter:uppercase">{placeLabel(node, config)}</span>
        </span>
        <span translate="no" className="flex items-center px-2 py-1 wrap-anywhere">
          {stepsLabel(people, config)}
        </span>
      </span>
      {dates}
      <div className="px-1 text-xs text-muted-foreground">
        <span translate="no">{pathTitle(config, eventLabel(userFlow?.after), eventLabel(userFlow?.before))}</span>
        <Details of={details} />
      </div>
    </ChartEntry>
  )
}
