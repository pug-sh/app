import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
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
    expect(spec.retentionJoin).toBe(RetentionJoin.UNSPECIFIED)
  })

  it('starts with the first time ever where nobody signs up', () => {
    const ctx = buildTemplateContext(schemaWith(['page_view', 90], ['purchase', 5]))
    const tile = TILE_TEMPLATES.find(({ id }) => id === 'lifetime-value')?.build(ctx)
    expect(tile?.content.value).toMatchObject({
      spec: { events: [{ event: { kind: 'page_view' } }, {}], retentionJoin: RetentionJoin.FIRST_EVER },
    })
  })
})

describe('the tile of a return on ad spend', () => {
  const visits: [string, number] = ['page_view', 90]
  const payments: [string, number] = ['purchase', 5]
  const spend: [string, number] = ['ad_spend', 2]

  it('is offered to a project that sends both its payments and its spend', () => {
    for (const events of [
      [visits, payments],
      [visits, spend],
    ]) {
      expect(offered(buildTemplateContext(schemaWith(...events)))).not.toContain('return-on-spend')
    }
    const ids = offered(buildTemplateContext(schemaWith(visits, payments, spend)))
    expect(ids[ids.indexOf('lifetime-value') + 1]).toBe('return-on-spend')
  })

  it('has what people pay after the first visit a campaign brought, in a table', () => {
    const tile = TILE_TEMPLATES.find(({ id }) => id === 'return-on-spend')?.build(
      buildTemplateContext(schemaWith(visits, payments, spend)),
    )
    expect(tile).toMatchObject({ displayName: 'Return on ad spend (ROAS)', viewMode: DashboardTileViewMode.TABLE })
    const spec = tile?.content.case === 'insight' ? tile.content.value.spec : undefined
    if (!spec) throw new Error('no chart')
    expect(spec).toMatchObject({
      insightType: InsightType.RETENTION,
      retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
      retentionJoin: RetentionJoin.FIRST_EVER,
      events: [
        { event: { kind: 'page_view' } },
        { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
      ],
      breakdowns: [{ property: '$utmCampaign' }],
      retentionSpend: { event: { kind: 'ad_spend' }, amountProperty: 'amount', breakdownProperties: ['campaign'] },
    })
    expect(validator.validate(InsightQuerySpecSchema, spec).kind).toBe('valid')
  })

  it('starts with a page view also where an app sends more than the website', () => {
    const ctx = buildTemplateContext(schemaWith(['screen_view', 900], visits, payments, spend))
    const tile = TILE_TEMPLATES.find(({ id }) => id === 'return-on-spend')?.build(ctx)
    expect(tile?.content.value).toMatchObject({ spec: { events: [{ event: { kind: 'page_view' } }, {}] } })
  })

  // An app sends no campaigns, so every row but one would have no spend.
  it('starts with the main event of a project without page views, by no campaign', () => {
    const ctx = buildTemplateContext(schemaWith(['screen_view', 90], ['signup', 10], payments, spend))
    const tile = TILE_TEMPLATES.find(({ id }) => id === 'return-on-spend')?.build(ctx)
    expect(tile?.content.value).toMatchObject({
      spec: {
        events: [{ event: { kind: 'screen_view' } }, { event: { kind: 'purchase' } }],
        breakdowns: [],
        retentionSpend: { event: { kind: 'ad_spend' }, breakdownProperties: [] },
      },
    })
  })
})

// Nobody does an ad's cost, and an app can show more ads than anything else.
it('suggests no funnel through an ad', () => {
  const ctx = buildTemplateContext(
    schemaWith(['ad_impression', 900], ['ad_spend', 90], ['screen_view', 40], ['app_install', 4]),
  )
  const tile = TILE_TEMPLATES.find(({ id }) => id === 'signup-activation-funnel')?.build(ctx)
  expect(tile?.content.value).toMatchObject({
    spec: { events: [{ event: { kind: 'screen_view' } }, { event: { kind: 'app_install' } }] },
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
