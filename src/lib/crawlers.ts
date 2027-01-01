import { clone, create, type JsonObject, type MessageInitShape } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { type InsightQuerySpec, InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { countedBy, findSaved, type Saved } from './saved-events'
import { structGet } from './struct'

// Requests a site's server reports through @pug-sh/crawlers. Ingest tags every one as a bot, under a
// reserved `crawler-<agent>` id with one session per agent per UTC day.
export const CRAWLER_REQUEST_EVENT = 'crawler_request'

const CRAWLER_ID_PREFIX = 'crawler-'

export const isCrawlerId = (distinctId: string) => distinctId.startsWith(CRAWLER_ID_PREFIX)

// A crawler request's agent name (GPTBot); other bot-tagged events hold their detection reason (asn:<n>).
export const CRAWLER_NAME_PROPERTY = '$bot_reason'
export const CRAWLER_COMPANY_PROPERTY = '$crawler_company'
export const CRAWLER_CATEGORY_PROPERTY = '$crawler_category'
export const CRAWLER_VERIFIED_PROPERTY = '$crawler_verified'
export const STATUS_CODE_PROPERTY = '$status_code'

// A failed IP check means the name can't be trusted, so the request counts as no crawler.
export const crawlerRequestScope = (filters: MessageInitShape<typeof PropertyFilterSchema>[] = []) =>
  create(EventFilterSchema, {
    kind: CRAWLER_REQUEST_EVENT,
    filters: [
      {
        property: CRAWLER_VERIFIED_PROPERTY,
        source: PropertySource.AUTO,
        operator: FilterOperator.NOT_EQUALS,
        value: 'failed',
      },
      ...filters,
    ],
  })

// Search engines and SEO tools from the crawler-user-agents list carry no company.
export const crawlerOf = (auto: JsonObject | undefined) => ({
  name: structGet(auto, CRAWLER_NAME_PROPERTY) || t`Crawler`,
  company: structGet(auto, CRAWLER_COMPANY_PROPERTY) || undefined,
  category: structGet(auto, CRAWLER_CATEGORY_PROPERTY) || undefined,
  verified: structGet(auto, CRAWLER_VERIFIED_PROPERTY) || undefined,
})

export type CrawlerIdentity = ReturnType<typeof crawlerOf>

const BOT_PROPERTY = '$bot'
// What it is for people.
const NO_BOT = 'false'

// Only bot-tagged rows carry this kind and these properties, so a query on them needs bots included. The flag itself says
// something of every row, but a chart by it is about bots too.
const isBotOnlyProperty = (property?: string) =>
  !!property && (property === BOT_PROPERTY || property === CRAWLER_NAME_PROPERTY || property.startsWith('$crawler_'))

// A negation also matches every row without the property, which is mostly people.
const NEGATIONS: ReadonlySet<FilterOperator | undefined> = new Set([
  FilterOperator.NOT_EQUALS,
  FilterOperator.NOT_CONTAINS,
  FilterOperator.NOT_IN,
  FilterOperator.IS_NOT_SET,
])

type Filter = { property?: string; operator?: FilterOperator; value?: string; values?: readonly string[] }

// Whether rows of people can pass a filter on one of these properties. The server's preview of a saved event goes by the
// same rule.
const passesPeople = ({ property, operator, value = '', values = [] }: Filter) => {
  if (property !== BOT_PROPERTY) return NEGATIONS.has(operator)
  switch (operator) {
    case FilterOperator.EQUALS:
      return value === NO_BOT
    case FilterOperator.NOT_EQUALS:
      return value !== NO_BOT
    case FilterOperator.CONTAINS:
      return NO_BOT.includes(value)
    case FilterOperator.NOT_CONTAINS:
      return !NO_BOT.includes(value)
    case FilterOperator.IN:
      return values.includes(NO_BOT)
    case FilterOperator.NOT_IN:
      return !values.includes(NO_BOT)
    default:
      return operator === FilterOperator.IS_SET
  }
}

export const readsBotOnlyData = (
  kinds: readonly (string | undefined)[],
  filters: readonly Filter[],
  dimensions: readonly (string | undefined)[] = [],
) =>
  kinds.includes(CRAWLER_REQUEST_EVENT) ||
  dimensions.some(isBotOnlyProperty) ||
  filters.some(filter => isBotOnlyProperty(filter.property) && !passesPeople(filter))

/** The same for a chart. Of a saved event it goes by what that counts, once `saved` has it. */
export const specReadsBotOnlyData = (spec: MessageInitShape<typeof InsightQuerySpecSchema>, saved?: Saved) => {
  const events = (spec.events ?? []).map(entry => entry.event)
  const scopes = [
    ...events,
    ...events.flatMap(event => findSaved(event?.kind ?? '', saved)?.events ?? []),
    spec.topK?.scope,
    spec.map?.scope,
    spec.userFlow?.scope,
    spec.userFlow?.after,
    spec.userFlow?.before,
    spec.session?.scope,
    spec.retentionSpend?.event,
  ]
  return readsBotOnlyData(
    scopes.map(scope => scope?.kind),
    [
      ...scopes.flatMap(scope => scope?.filters ?? []),
      ...(spec.filterGroups ?? []).flatMap(group => group.filters ?? []),
    ],
    [
      ...(spec.breakdowns ?? []).map(breakdown => breakdown.property),
      ...(spec.sameProperties ?? []),
      spec.topK?.property,
      spec.userFlow?.nodeProperty,
    ],
  )
}

/** A query with the bots that it needs: without them it doesn't find what it asks for. */
export const withNeededBots = (spec: InsightQuerySpec, saved: Saved) => {
  if (spec.includeBots || !specReadsBotOnlyData(spec, saved)) return spec
  const next = clone(InsightQuerySpecSchema, spec)
  next.includeBots = true
  return next
}

/**
 * Whether nobody but bots gets through a funnel. A saved event that counts something of theirs needs them, and still has
 * people in it by the rest of what it counts.
 */
export const onlyBotsFinish = (funnel: InsightQuerySpec, saved: Saved) =>
  specReadsBotOnlyData(funnel) ||
  funnel.events.some(({ event }) => {
    const counted = event ? countedBy(event, saved) : []
    return counted.length > 0 && counted.every(({ kind, filters }) => readsBotOnlyData([kind], filters))
  })
