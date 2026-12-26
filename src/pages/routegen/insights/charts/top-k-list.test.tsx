import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TopKQuery_Dimension,
  TopKResultSchema,
  type TopKRow,
  TopKRowSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { eventsAsked, peopleAsked } from '@/test/events-asked'
import { speak } from '@/test/speak'
import { speakTestLanguage, wide } from '@/test/test-language'
import type { ValueFormat } from '../value-format'

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { PartLinksProvider } = await import('./part-links')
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

  it('leaves its values room for Chinese units, which are wider than a digit', () => {
    speak('zh')
    render(
      <TopKList
        rows={[create(TopKRowSchema, { dimensionValue: '/', value: 147 })]}
        dimension={TopKQuery_Dimension.PROPERTY}
        property="$pathname"
        metric={AggregationType.AVG}
        valueFormat={{ kind: VisualizationOptions_YAxisFormat.DURATION_SECONDS }}
      />,
    )
    expect(screen.getByText('2分27秒').style.minWidth).toBe('7ch')
  })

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

describe("a row's events and people", () => {
  const { PROPERTY, EVENT_KIND, USER } = TopKQuery_Dimension
  const MAY = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-31T23:59:59.999Z') }
  const others = create(TopKRowSchema, { value: 2, isOthers: true, dimensionValue: '$others' })

  // Purchases by something, or every event. `answer` puts another answer in place of the rows.
  const renderRanking = (rows: TopKRow[], dimension = PROPERTY, property = '$os', kind = 'purchase', linked = true) => {
    const topK = { dimension, property, metric: AggregationType.TOTAL, scope: { kind } }
    const spec = create(InsightQuerySpecSchema, { insightType: InsightType.TOP_K, topK })
    const store = createStore()
    const ranking = (rows: TopKRow[], range = MAY) => (
      <Provider store={store}>
        <PartLinksProvider spec={linked ? spec : undefined} range={range}>
          <TopKList rows={rows} dimension={dimension} property={property} metric={topK.metric} />
        </PartLinksProvider>
      </Provider>
    )
    const { rerender } = render(ranking(rows))
    return { answer: (rows: TopKRow[], range: typeof MAY) => rerender(ranking(rows, range)) }
  }
  const rowOf = (name: RegExp) => screen.getByRole('button', { name })
  const link = (name = 'See events') => screen.getByRole<HTMLAnchorElement>('menuitem', { name })
  const who = () => peopleAsked(link('See people'))

  beforeEach(() => {
    vi.mocked(trackFeature).mockClear()
    window.getSelection()?.removeAllRanges()
  })

  it.each<[string, () => void, RegExp, { events: string[]; filters: unknown[][] }]>([
    ['value', () => renderRanking([row('iOS')]), /iOS/, { events: ['purchase'], filters: [['$os', 'iOS']] }],
    [
      'missing value',
      () => renderRanking([row('')]),
      /not set/,
      { events: ['purchase'], filters: [['$os', FilterOperator.IS_NOT_SET]] },
    ],
    [
      'property of its own',
      () => renderRanking([row('pro')], PROPERTY, 'plan', ''),
      /pro/,
      { events: [], filters: [['plan', 'pro']] },
    ],
    ['event', () => renderRanking([row('signup')], EVENT_KIND, '', ''), /signup/, { events: ['signup'], filters: [] }],
  ])('are those of its %s, over the time of the chart', (_name, renderIt, name, asked) => {
    renderIt()
    fireEvent.click(rowOf(name))
    expect(screen.getByRole('menu', { name })).toBeTruthy()
    expect(eventsAsked(link())).toEqual({ ...asked, range: MAY })
    const [kind = ''] = asked.events
    expect(who()).toEqual({ did: [[kind, ...asked.filters]], range: MAY })
  })

  it.each([
    ['Enter', 'keyDown'],
    [' ', 'keyUp'],
  ] as const)('open on the first link with the key "%s", and Escape goes back to the row', async (key, moment) => {
    renderRanking([row('iOS'), row('Android')])
    const android = rowOf(/Android/)
    android.focus()
    // Space scrolls the page otherwise.
    expect(fireEvent.keyDown(android, { key })).toBe(false)
    if (moment === 'keyUp') {
      expect(screen.queryByRole('menu')).toBeNull()
      fireEvent.keyUp(android, { key })
    }
    expect(screen.getByRole('menu', { name: 'Android' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(link()))
    fireEvent.keyDown(link(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(document.activeElement).toBe(android)
  })

  it('open on none of the links under a pointer', async () => {
    renderRanking([row('iOS')])
    fireEvent.click(rowOf(/iOS/), { detail: 1 })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menu')))
  })

  it.each<[string, () => void]>([
    ['for what is outside the top ones', () => renderRanking([others])],
    ['for a person, whose name leads to them', () => renderRanking([row('u1')], USER, '')],
    [
      'where there is no page to open, as on a shared dashboard',
      () => {
        renderRanking([row('iOS')], PROPERTY, '$os', 'purchase', false)
      },
    ],
  ])('are missing %s', (_name, renderIt) => {
    renderIt()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('stay closed after a click that selected some of the text', () => {
    renderRanking([row('iOS')])
    window.getSelection()?.selectAllChildren(rowOf(/iOS/))
    fireEvent.click(rowOf(/iOS/))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('have their row lit for as long as the menu is open', () => {
    renderRanking([row('iOS'), row('Android')])
    const [ios, android] = [rowOf(/iOS/), rowOf(/Android/)]
    fireEvent.mouseEnter(ios)
    fireEvent.click(ios)
    fireEvent.mouseEnter(android)
    expect([ios, android].map(each => each.className.includes('opacity-45'))).toEqual([false, true])
  })

  it('stay those the menu was opened for when another answer comes in, and so does the row that is lit', () => {
    const { answer } = renderRanking([row('iOS'), row('Android')])
    fireEvent.click(rowOf(/iOS/))
    const asked = () => [eventsAsked(link()), who()]
    const before = asked()
    const JUNE = { from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-06-30T23:59:59.999Z') }
    const rows = () =>
      screen
        .getAllByRole('button', { hidden: true })
        .map(each => [each.getAttribute('aria-expanded'), each.className.includes('opacity-45')])

    answer([row('Android'), row('iOS')], JUNE)
    expect(asked()).toEqual(before)
    expect(rows()).toEqual([
      ['false', true],
      ['true', false],
    ])

    answer([row('Android')], JUNE)
    expect(asked()).toEqual(before)
    expect(rows()).toEqual([['false', false]])
  })

  it.each([
    ['chart.see_events', 'See events'],
    ['chart.see_people', 'See people'],
  ])('count their use as %s, and tell nothing of the row', (featureId, featureName) => {
    renderRanking([row('iOS')])
    fireEvent.click(rowOf(/iOS/))
    fireEvent.click(link(featureName))
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[{ featureId, featureName }, { openedFrom: 'row' }]])
    window.history.replaceState(null, '', '/')
  })

  it('have their text marked', () => {
    speakTestLanguage()
    renderRanking([row('iOS')])
    fireEvent.click(rowOf(/iOS/))
    const texts = screen.getAllByRole('menuitem').map(({ textContent }) => textContent)
    expect(texts).toEqual(['See events', 'See people'].map(wide))
  })
})
