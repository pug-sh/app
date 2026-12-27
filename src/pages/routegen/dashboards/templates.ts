import { create, type MessageInitShape } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import type { LucideIcon } from 'lucide-react'
import {
  BarChart3,
  Bot,
  DollarSign,
  FileText,
  HandCoins,
  Hash,
  LineChart,
  ListOrdered,
  Megaphone,
  Repeat,
  Trophy,
} from 'lucide-react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  ComparePeriod,
  type DashboardTileInput,
  DashboardTileInputSchema,
  DashboardTileViewMode,
  GridPositionSchema,
  InsightTileContentSchema,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  BreakdownSchema,
  EventQuerySchema,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  TopKQuery_Dimension,
  TopKQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  CRAWLER_CATEGORY_PROPERTY,
  CRAWLER_NAME_PROPERTY,
  CRAWLER_REQUEST_EVENT,
  crawlerRequestScope,
} from '@/lib/crawlers'
import { type Bindings, composeFunnelSteps, pickBindings } from '../overview/tile-bindings'
import { BREAKDOWN_RESPONSE_LIMIT } from './constants'

export type TileTemplateId =
  | 'kpi-big-number'
  | 'daily-active-users'
  | 'signup-activation-funnel'
  | 'day-7-retention'
  | 'top-events'
  | 'revenue'
  | 'lifetime-value'
  | 'return-on-spend'
  | 'crawler-requests'
  | 'top-crawlers'
  | 'text-note'
  | 'custom-chart'

export type TileTemplateGroup = 'suggested' | 'blank'

// Resolved project context handed to each template's build(). Lets the suggested
// templates seed real, project-specific events the same way the overview page
// auto-derives its tiles, instead of opening an empty tile the user must fill in.
export type TemplateContext = {
  // Well-known event bindings (primary / signin-like / conversion-like), or null
  // when the project has no events yet, in which case suggested templates fall
  // back to an empty spec.
  bindings: Bindings | null
  // Event kinds sorted by volume (desc): the funnel template's fallback steps.
  topEventKinds: string[]
  hasCrawlerRequests: boolean
}

export const EMPTY_TEMPLATE_CONTEXT: TemplateContext = { bindings: null, topEventKinds: [], hasCrawlerRequests: false }

// Crawler requests are bot-only, so a people tile seeded with one counts nothing. An ad's cost has nobody behind it
// either, and an app can show more ads than anything else.
const NO_STEPS: ReadonlySet<string> = new Set([CRAWLER_REQUEST_EVENT, 'ad_spend', 'ad_impression'])

// Derive a TemplateContext from the project's filter schema. Reuses pickBindings
// (shared with the overview page) so both surfaces resolve the same canonical
// events from the same conventions.
export const buildTemplateContext = (schema: GetFilterSchemaResponse | null): TemplateContext => {
  if (!schema || schema.events.length === 0) return EMPTY_TEMPLATE_CONTEXT
  const topEventKinds = [...schema.events]
    .sort((a, b) => Number(b.count - a.count))
    .map(event => event.name)
    .filter(kind => !NO_STEPS.has(kind))
  return {
    bindings: pickBindings(schema.events),
    topEventKinds,
    hasCrawlerRequests: schema.events.some(event => event.name === CRAWLER_REQUEST_EVENT),
  }
}

export type TileTemplate = {
  id: TileTemplateId
  group: TileTemplateGroup
  // The picker's. A tile is saved under a name of its own, in the language it was added in.
  displayName: MessageDescriptor
  description: MessageDescriptor
  icon: LucideIcon
  // Optional gate: a template is only offered in the picker when this returns
  // true (or is absent). Used to hide tiles that are meaningless for the project
  // (e.g. Revenue only appears when a monetization event exists).
  isAvailable?: (ctx: TemplateContext) => boolean
  build: (ctx: TemplateContext) => DashboardTileInput
}

const positionFor = (w: number, h: number) => create(GridPositionSchema, { x: 0, y: 0, w, h })

type SeedEvent = { kind: string; aggregation?: AggregationType; aggregationProperty?: string }

const insightContent = (
  insightType: InsightType,
  events: SeedEvent[] = [],
  options: MessageInitShape<typeof InsightQuerySpecSchema> = {},
) => ({
  case: 'insight' as const,
  value: create(InsightTileContentSchema, {
    spec: create(InsightQuerySpecSchema, {
      ...options,
      insightType,
      events: events.map(({ kind, aggregation, aggregationProperty }) =>
        create(EventQuerySchema, {
          event: create(EventFilterSchema, { kind }),
          aggregation: aggregation ?? AggregationType.TOTAL,
          aggregationProperty: aggregationProperty ?? '',
        }),
      ),
    }),
  }),
})

const paidAfter = (start: string | undefined, bindings: Bindings | null): SeedEvent[] => [
  { kind: start ?? '' },
  { kind: bindings?.revenueLike ?? '', aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
]

// Registry keyed by id so adding a new TileTemplateId forces a matching entry
// at compile time (TS errors on missing keys).
export const TILE_TEMPLATES_BY_ID: Record<TileTemplateId, TileTemplate> = {
  'kpi-big-number': {
    id: 'kpi-big-number',
    group: 'blank',
    displayName: msg`Big number (KPI)`,
    description: msg`Single metric with delta vs prior and a sparkline.`,
    icon: Hash,
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Big number`,
        content: insightContent(InsightType.TRENDS),
        viewMode: DashboardTileViewMode.KPI,
        compare: ComparePeriod.PRIOR,
        position: positionFor(18, 9),
      }),
  },
  'daily-active-users': {
    id: 'daily-active-users',
    group: 'suggested',
    displayName: msg`Daily active users`,
    description: msg`Trend line of unique users by day.`,
    icon: LineChart,
    // Unique users of the project's most-active event: the same metric the overview
    // page surfaces as its "active users" tile.
    build: ({ bindings }) =>
      create(DashboardTileInputSchema, {
        displayName: t`Daily active users`,
        content: insightContent(
          InsightType.TRENDS,
          bindings ? [{ kind: bindings.primary, aggregation: AggregationType.UNIQUE_USERS }] : [],
        ),
        viewMode: DashboardTileViewMode.LINE,
        position: positionFor(36, 18),
      }),
  },
  'signup-activation-funnel': {
    id: 'signup-activation-funnel',
    group: 'suggested',
    displayName: msg`Signup → activation funnel`,
    description: msg`Conversion through ordered steps.`,
    icon: BarChart3,
    // Prefer the convention-based shape (signin → primary → conversion); for apps
    // whose events don't match those conventions, fall back to the top events by
    // volume so the funnel still opens with an editable multi-step scaffold.
    build: ({ bindings, topEventKinds }) => {
      const conventional = bindings ? composeFunnelSteps(bindings) : []
      const steps = conventional.length >= 2 ? conventional : topEventKinds.slice(0, 3)
      return create(DashboardTileInputSchema, {
        displayName: t`Funnel`,
        content: insightContent(
          InsightType.FUNNEL,
          steps.map(kind => ({ kind })),
        ),
        viewMode: DashboardTileViewMode.LINE,
        position: positionFor(36, 18),
      })
    },
  },
  'day-7-retention': {
    id: 'day-7-retention',
    group: 'suggested',
    displayName: msg`Day-7 retention`,
    description: msg`Cohort retention curve.`,
    icon: Repeat,
    // Retention of the most-active event; user can add a distinct return event.
    build: ({ bindings }) =>
      create(DashboardTileInputSchema, {
        displayName: t`Retention`,
        content: insightContent(InsightType.RETENTION, bindings ? [{ kind: bindings.primary }] : []),
        viewMode: DashboardTileViewMode.LINE,
        position: positionFor(36, 18),
      }),
  },
  'top-events': {
    id: 'top-events',
    group: 'suggested',
    displayName: msg`Top events`,
    description: msg`Ranked event volume.`,
    icon: Trophy,
    // The highest-volume events as a ranked total-count table.
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Top events`,
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.TOP_K,
              topK: create(TopKQuerySchema, {
                dimension: TopKQuery_Dimension.EVENT_KIND,
                metric: AggregationType.TOTAL,
                limit: 10,
              }),
            }),
          }),
        },
        viewMode: DashboardTileViewMode.TABLE,
        position: positionFor(36, 18),
      }),
  },
  revenue: {
    id: 'revenue',
    group: 'suggested',
    displayName: msg`Revenue`,
    description: msg`Sum of amount over time.`,
    icon: DollarSign,
    // Only meaningful when the project has a monetization event. Hidden otherwise
    // so non-revenue apps aren't offered a tile that can't be configured.
    isAvailable: ({ bindings }) => !!bindings?.revenueLike,
    // Sum of the `amount` property on the project's revenue event: the shared
    // convention across all well-known monetization events.
    build: ({ bindings }) =>
      create(DashboardTileInputSchema, {
        displayName: t`Revenue`,
        content: insightContent(
          InsightType.TRENDS,
          bindings?.revenueLike
            ? [{ kind: bindings.revenueLike, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }]
            : [],
        ),
        viewMode: DashboardTileViewMode.LINE,
        position: positionFor(36, 18),
      }),
  },
  'lifetime-value': {
    id: 'lifetime-value',
    group: 'suggested',
    displayName: msg`Lifetime value (LTV)`,
    description: msg`What people spend from their first day on.`,
    icon: HandCoins,
    isAvailable: ({ bindings }) => !!bindings?.revenueLike,
    build: ({ bindings }) =>
      create(DashboardTileInputSchema, {
        displayName: t`Lifetime value (LTV)`,
        content: insightContent(InsightType.RETENTION, paidAfter(bindings?.signupLike ?? bindings?.primary, bindings), {
          retentionMeasure: RetentionMeasure.PER_PERSON,
          // Where nobody signs up they start with the project's main event, which they do again and again.
          retentionJoin: bindings?.signupLike ? undefined : RetentionJoin.FIRST_EVER,
        }),
        viewMode: DashboardTileViewMode.TABLE,
        position: positionFor(36, 18),
      }),
  },
  'return-on-spend': {
    id: 'return-on-spend',
    group: 'suggested',
    displayName: msg`Return on ad spend (ROAS)`,
    description: msg`What people spend, against what the ads cost.`,
    icon: Megaphone,
    isAvailable: ({ bindings }) => !!bindings?.revenueLike && !!bindings.spendLike,
    build: ({ bindings }) => {
      // A visit carries the campaign that brought somebody, and a sign-up mostly doesn't. An app has no visits.
      const visit = bindings?.visitLike
      return create(DashboardTileInputSchema, {
        displayName: t`Return on ad spend (ROAS)`,
        content: insightContent(InsightType.RETENTION, paidAfter(visit ?? bindings?.primary, bindings), {
          retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
          // A later visit can carry a campaign that didn't bring them.
          retentionJoin: RetentionJoin.FIRST_EVER,
          breakdowns: visit ? [{ property: '$utmCampaign' }] : [],
          breakdownLimit: visit ? BREAKDOWN_RESPONSE_LIMIT : 0,
          retentionSpend: {
            event: { kind: bindings?.spendLike ?? '' },
            amountProperty: 'amount',
            breakdownProperties: visit ? ['campaign'] : [],
          },
        }),
        viewMode: DashboardTileViewMode.TABLE,
        position: positionFor(36, 18),
      })
    },
  },
  'crawler-requests': {
    id: 'crawler-requests',
    group: 'suggested',
    displayName: msg`Crawler requests`,
    description: msg`Requests from AI and search crawlers, by category.`,
    icon: Bot,
    isAvailable: ({ hasCrawlerRequests }) => hasCrawlerRequests,
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Crawler requests`,
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.TRENDS,
              events: [
                create(EventQuerySchema, {
                  event: crawlerRequestScope(),
                  aggregation: AggregationType.TOTAL,
                }),
              ],
              breakdowns: [create(BreakdownSchema, { property: CRAWLER_CATEGORY_PROPERTY })],
              breakdownLimit: BREAKDOWN_RESPONSE_LIMIT,
              includeBots: true,
            }),
          }),
        },
        viewMode: DashboardTileViewMode.BAR_STACKED,
        position: positionFor(36, 18),
      }),
  },
  'top-crawlers': {
    id: 'top-crawlers',
    group: 'suggested',
    displayName: msg`Top crawlers`,
    description: msg`The crawlers reading your site most.`,
    icon: Bot,
    isAvailable: ({ hasCrawlerRequests }) => hasCrawlerRequests,
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Top crawlers`,
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.TOP_K,
              topK: create(TopKQuerySchema, {
                dimension: TopKQuery_Dimension.PROPERTY,
                property: CRAWLER_NAME_PROPERTY,
                scope: crawlerRequestScope(),
                metric: AggregationType.TOTAL,
                limit: 10,
              }),
              includeBots: true,
            }),
          }),
        },
        viewMode: DashboardTileViewMode.TABLE,
        position: positionFor(36, 18),
      }),
  },
  'text-note': {
    id: 'text-note',
    group: 'blank',
    displayName: msg`Text note`,
    description: msg`Markdown for context or links.`,
    icon: FileText,
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Note`,
        content: {
          case: 'markdown',
          value: create(MarkdownTileContentSchema, {
            body: `# ${t`Note`}\n\n${t`Write a short note here.`}`,
          }),
        },
        position: positionFor(24, 13),
      }),
  },
  'custom-chart': {
    id: 'custom-chart',
    group: 'blank',
    displayName: msg`Custom chart`,
    description: msg`Empty insight to configure from scratch.`,
    icon: ListOrdered,
    build: () =>
      create(DashboardTileInputSchema, {
        displayName: t`Untitled chart`,
        content: insightContent(InsightType.TRENDS),
        viewMode: DashboardTileViewMode.LINE,
        position: positionFor(36, 18),
      }),
  },
}

const TEMPLATE_ORDER: readonly TileTemplateId[] = [
  'kpi-big-number',
  'daily-active-users',
  'signup-activation-funnel',
  'day-7-retention',
  'top-events',
  'revenue',
  'lifetime-value',
  'return-on-spend',
  'crawler-requests',
  'top-crawlers',
  'text-note',
  'custom-chart',
]

export const TILE_TEMPLATES: readonly TileTemplate[] = TEMPLATE_ORDER.map(id => TILE_TEMPLATES_BY_ID[id])

// Section order + labels for the picker. Each group renders as a flat,
// single-level list (no nested menus, per the light/minimal aesthetic). Labels
// are keyed by TileTemplateGroup so a new group must declare a label (and thus
// can't silently fail to render).
const TEMPLATE_GROUP_LABELS: Record<TileTemplateGroup, MessageDescriptor> = {
  suggested: msg`Suggested metrics`,
  blank: msg`Build your own`,
}

const TEMPLATE_GROUP_ORDER: readonly TileTemplateGroup[] = ['suggested', 'blank']

export const TEMPLATE_GROUPS: readonly { label: MessageDescriptor; group: TileTemplateGroup }[] =
  TEMPLATE_GROUP_ORDER.map(group => ({ label: TEMPLATE_GROUP_LABELS[group], group }))
