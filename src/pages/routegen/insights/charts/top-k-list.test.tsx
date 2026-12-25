import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TopKQuery_Dimension,
  TopKResultSchema,
  TopKRowSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ValueFormat } from '../value-format'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { TopKList } = await import('./top-k-list')
const { activeProjectAtom } = await import('@/data/workspace.atoms')
const { InsightTileView } = await import('../../dashboards/insight-tile-view')

const row = (dimensionValue: string) => create(TopKRowSchema, { dimensionValue, value: 10 })
const label = (value: string) => screen.getByTitle(value).textContent

describe('TopKList', () => {
  it('says how much of the total its rows cover, and each its own share', () => {
    render(
      <TopKList
        rows={[
          create(TopKRowSchema, { dimensionValue: 'IN', value: 50 }),
          create(TopKRowSchema, { value: 10, isOthers: true }),
        ]}
        dimension={TopKQuery_Dimension.PROPERTY}
        property="$country"
        metric={AggregationType.TOTAL}
      />,
    )
    expect(screen.getByText('Top 1 · 83.3% of total · 16.7% in (others)')).toBeTruthy()
    expect(screen.getAllByText(/^[\d.]+%$/).map(share => share.textContent)).toEqual(['83.3%', '16.7%'])
  })

  it('names the values of a coded property', () => {
    render(
      <TopKList
        rows={[row('IN')]}
        dimension={TopKQuery_Dimension.PROPERTY}
        property="$country"
        metric={AggregationType.TOTAL}
      />,
    )
    expect(label('IN')).toBe('India')
  })

  it.each([
    ['$referrerDomain', '(no referrer)'],
    ['$utmSource', '(not set)'],
  ])('names the empty bucket of a %s ranking %s, and the overflow (others)', (property, empty) => {
    render(
      <TopKList
        rows={[row('google'), row(''), create(TopKRowSchema, { value: 2, isOthers: true })]}
        dimension={TopKQuery_Dimension.PROPERTY}
        property={property}
        metric={AggregationType.TOTAL}
      />,
    )
    expect(screen.getByText(empty)).toBeTruthy()
    expect(screen.getByText('(others)')).toBeTruthy()
  })

  it.each([
    ['$country', 'US'],
    ['$locale', 'de'],
  ])('leaves event kinds alone when a %s ranking left its property behind', (property, kind) => {
    render(
      <TopKList
        rows={[row(kind)]}
        dimension={TopKQuery_Dimension.EVENT_KIND}
        property={property}
        metric={AggregationType.TOTAL}
      />,
    )
    expect(label(kind)).toBe(kind)
  })

  const revenue = [
    create(TopKRowSchema, { dimensionValue: 'sock', value: 1312.4 }),
    create(TopKRowSchema, { dimensionValue: 'ball', value: 920.15 }),
    create(TopKRowSchema, { dimensionValue: 'mat', value: 912 }),
    create(TopKRowSchema, { value: 20_512.33, isOthers: true }),
  ]
  const renderRevenue = (valueFormat?: ValueFormat) =>
    render(
      <TopKList
        rows={revenue}
        dimension={TopKQuery_Dimension.PROPERTY}
        property="productName"
        metric={AggregationType.SUM}
        valueFormat={valueFormat}
      />,
    )
  const values = () =>
    ['1,312.4', '920.15', '912', '20,512.33'].map(
      exact => screen.getByTitle(title => title === exact || title.startsWith(`${exact}.`)).textContent,
    )

  // The catch-all outweighed every product, so each product's bar was a sliver.
  it('sizes the bars against the top ranked value, not the catch-all', () => {
    const { container } = renderRevenue()
    const widths = [...container.querySelectorAll<HTMLElement>('[aria-hidden].absolute')].map(bar => bar.style.width)
    expect(widths[0]).toBe('100%')
    expect(widths[3]).toBe('100%')
  })

  it('prints a value column at one precision', () => {
    renderRevenue()
    expect(values()).toEqual(['1,312.40', '920.15', '912.00', '20,512.33'])
  })

  it('prints a value column in the tile format', () => {
    renderRevenue({ kind: VisualizationOptions_YAxisFormat.CURRENCY_USD })
    expect(values()).toEqual(['$1,312.40', '$920.15', '$912.00', '$20,512.33'])
  })

  const renderUserRow = (store = createStore()) => {
    render(
      <Provider store={store}>
        <TopKList
          rows={[row('cookieless-9f21c0de')]}
          dimension={TopKQuery_Dimension.USER}
          metric={AggregationType.TOTAL}
        />
      </Provider>,
    )
    return screen.getByText('cookieless-9f21c0de').closest('a')
  }

  it('links a user row with no profile by its raw id', () => {
    const store = createStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1' }))
    expect(renderUserRow(store)?.getAttribute('href')).toBe('/p/p1/profiles/cookieless-9f21c0de')
  })

  it('leaves a user row unlinked outside a project, as on a shared dashboard', () => {
    expect(renderUserRow()).toBeNull()
  })

  it('gets the property from a dashboard tile spec', () => {
    render(
      <Provider store={createStore()}>
        <InsightTileView
          spec={create(InsightQuerySpecSchema, {
            insightType: InsightType.TOP_K,
            topK: { dimension: TopKQuery_Dimension.PROPERTY, property: '$country', metric: AggregationType.TOTAL },
          })}
          result={{ case: 'topK', value: create(TopKResultSchema, { rows: [row('IN')] }) }}
          granularity={Granularity.DAY}
        />
      </Provider>,
    )
    expect(label('IN')).toBe('India')
  })
})
