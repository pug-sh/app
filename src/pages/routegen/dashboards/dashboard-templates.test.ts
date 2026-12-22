import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { dashboardTemplatesFor } from './dashboard-templates'
import { buildTemplateContext } from './templates'

const offered = (...events: string[]) => {
  const schema = create(GetFilterSchemaResponseSchema, { events: events.map(name => ({ name, count: 10n })) })
  return dashboardTemplatesFor(buildTemplateContext(schema)).map(({ template, tiles }) => ({
    id: template.id,
    tiles: tiles.map(tile => tile.displayName),
    widths: tiles.map(tile => tile.position?.w),
  }))
}

describe('dashboard templates', () => {
  it('offer nothing to a project with no events', () => {
    expect(offered()).toEqual([])
    expect(dashboardTemplatesFor(buildTemplateContext(null))).toEqual([])
  })

  it('leave out the funnel and the revenue a project has no events for, and fill the last row', () => {
    const [overview, ...rest] = offered('page_view')
    expect(rest).toEqual([])
    expect(overview).toMatchObject({ id: 'product-overview', widths: [36, 36, 72] })
    expect(overview?.tiles.join()).not.toMatch(/funnel|revenue/i)
  })

  it('hold both once the events are there', () => {
    const [overview] = offered('page_view', 'signup', 'purchase')
    expect(overview?.tiles).toHaveLength(5)
    expect(overview?.tiles.join()).toMatch(/funnel.*retention.*revenue/i)
  })

  it('offer a site read only by crawlers the crawler one alone', () => {
    expect(offered('crawler_request')).toMatchObject([{ id: 'ai-crawlers', widths: [36, 36] }])
  })
})
