import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import { buildTemplateContext, TILE_TEMPLATES } from './templates'

const schemaWith = (...events: [string, number][]) =>
  create(GetFilterSchemaResponseSchema, { events: events.map(([name, count]) => ({ name, count: BigInt(count) })) })

const offered = (ctx: ReturnType<typeof buildTemplateContext>) =>
  TILE_TEMPLATES.filter(template => template.isAvailable?.(ctx) ?? true).map(template => template.id)

describe('the lifetime value tile', () => {
  it('is offered next to Revenue, and like it only to a project with payments', () => {
    expect(offered(buildTemplateContext(schemaWith(['signup', 10], ['order_paid', 5])))).not.toContain('lifetime-value')
    const ids = offered(buildTemplateContext(schemaWith(['signup', 10], ['purchase', 5])))
    expect(ids[ids.indexOf('revenue') + 1]).toBe('lifetime-value')
  })

  it('has what people spend after they sign up, in a table', () => {
    const ctx = buildTemplateContext(schemaWith(['page_view', 90], ['signup', 10], ['purchase', 5]))
    const tile = TILE_TEMPLATES.find(({ id }) => id === 'lifetime-value')?.build(ctx)
    expect(tile).toMatchObject({ displayName: 'Lifetime value (LTV)', viewMode: DashboardTileViewMode.TABLE })
    const spec = tile?.content.case === 'insight' ? tile.content.value.spec : undefined
    if (!spec) throw new Error('no chart')
    expect(spec).toMatchObject({
      insightType: InsightType.RETENTION,
      retentionMeasure: RetentionMeasure.PER_PERSON,
      events: [
        { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
        { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
      ],
    })
    expect(validator.validate(InsightQuerySpecSchema, spec).kind).toBe('valid')
  })
})

describe('crawler tile templates', () => {
  it('are offered only to a project that reports crawler requests', () => {
    const withoutRequests = offered(buildTemplateContext(schemaWith(['page_view', 10])))
    expect(withoutRequests).not.toContain('crawler-requests')
    expect(withoutRequests).not.toContain('top-crawlers')

    const ctx = buildTemplateContext(schemaWith(['page_view', 10], ['crawler_request', 5]))
    expect(offered(ctx)).toEqual(expect.arrayContaining(['crawler-requests', 'top-crawlers']))
  })

  // With bots excluded, a tile on crawler requests reads nothing.
  it('build tiles that include bots', () => {
    const ctx = buildTemplateContext(schemaWith(['crawler_request', 5]))
    for (const id of ['crawler-requests', 'top-crawlers']) {
      const content = TILE_TEMPLATES.find(template => template.id === id)?.build(ctx).content
      expect(content?.case === 'insight' && content.value.spec?.includeBots).toBe(true)
    }
  })

  it('count no request that failed its IP check', () => {
    const ctx = buildTemplateContext(schemaWith(['crawler_request', 5]))
    for (const id of ['crawler-requests', 'top-crawlers']) {
      const content = TILE_TEMPLATES.find(template => template.id === id)?.build(ctx).content
      const spec = content?.case === 'insight' ? content.value.spec : undefined
      expect((spec?.topK?.scope ?? spec?.events[0]?.event)?.filters).toMatchObject([
        { property: '$crawler_verified', operator: FilterOperator.NOT_EQUALS, value: 'failed' },
      ])
    }
  })

  // The funnel scaffold falls back to the busiest events, which would seed a people funnel with a bot-only event.
  it('keep crawler requests out of the busiest events', () => {
    expect(buildTemplateContext(schemaWith(['crawler_request', 900], ['signup', 4])).topEventKinds).toEqual(['signup'])
  })
})
