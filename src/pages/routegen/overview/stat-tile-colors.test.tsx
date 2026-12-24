import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DataPointSchema,
  Granularity,
  InsightType,
  type QueryRequest,
  SessionMetric,
  SessionMetricStatsSchema,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { wearTheme } from '@/test/wear-theme'
import type { StyleSpec } from '@/theme/style'
import { buildTrafficStatQuery, type TrafficStatId } from './traffic-queries'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

const { TrafficStatStrip } = await import('./traffic-stat-strip')
const { TrafficChartTile } = await import('./traffic-chart-tile')
const { OverviewSkeleton } = await import('./overview-skeleton')

const RANGE = { from: new Date(Date.UTC(2026, 6, 1)), to: new Date(Date.UTC(2026, 6, 4)) }
const NAV = { kind: 'page_view', name: 'page_view' } as const
const VISITORS = buildTrafficStatQuery('page_view', 'users', InsightType.TRENDS)
const LABELS = ['Visitors', 'Sessions', 'Pageviews', 'Pages / session', 'Bounce rate', 'Visit duration']

const points = [4, 9, 6].map((value, i) =>
  create(DataPointSchema, { time: timestampFromDate(new Date(Date.UTC(2026, 6, 1 + i))), value }),
)
const METRICS = [
  SessionMetric.SESSIONS,
  SessionMetric.AVG_EVENTS_PER_SESSION,
  SessionMetric.BOUNCE_RATE,
  SessionMetric.AVG_DURATION,
]
const answer = async (request: QueryRequest) => {
  switch (request.spec?.insightType) {
    case InsightType.SESSION_STATS: {
      const metrics = METRICS.map(metric =>
        create(SessionMetricStatsSchema, { metric, total: 12, comparisonTotal: 10, points }),
      )
      return { result: { case: 'sessionStats', value: { metrics } } }
    }
    case InsightType.TRENDS:
      return { result: { case: 'trends', value: { series: [create(TrendSeriesSchema, { points })] } } }
    default:
      return { result: { case: 'segmentation', value: { total: 12 } } }
  }
}
beforeEach(() => {
  query.mockReset().mockImplementation(answer)
})

const wearing = (style: StyleSpec | undefined, children: ReactNode) => {
  const store = createStore()
  const theme = style && wearTheme(store, style)
  render(<Provider store={store}>{children}</Provider>)
  return theme
}
const strip = (selectedStat: TrafficStatId = 'users') => (
  <TrafficStatStrip
    nav={NAV}
    selectedStat={selectedStat}
    onSelectStat={() => {}}
    range={RANGE}
    granularity={Granularity.DAY}
    filters={[]}
    compareTo="prior"
  />
)
const tile = (label: string) => screen.getByText(label).parentElement as HTMLElement
// The small chart, which is all a tile hides from a screen reader once its figure is in.
const small = (label: string) => tile(label).querySelector<HTMLElement>(':scope > div[aria-hidden]') as HTMLElement
const drawn = () => waitFor(() => expect(document.querySelectorAll('button svg path')).not.toHaveLength(0))
const settled = async () => {
  await drawn()
  await waitFor(() => expect(LABELS.every(label => small(label).querySelector('svg path'))).toBe(true))
}
const widths = (label: string) =>
  [...small(label).querySelectorAll('path')].map(path => path.getAttribute('stroke-width')).filter(Boolean)
const fillOf = (label: string) => small(label).querySelector('linearGradient stop')?.getAttribute('stop-opacity')
const VIVID_TILES = ['#1067f8', '#ff7a1f', '#9468ff', '#17b1f7', '#f7a814', '#1067f8']

describe('the stat tiles', () => {
  it('draws every tile as it was in a theme that leaves them alone', async () => {
    wearing({ page: 'full' }, strip())
    await settled()
    for (const label of LABELS) {
      expect(tile(label).getAttribute('style'), label).toBeNull()
      expect(small(label).getAttribute('style'), label).toBeNull()
      expect(widths(label), label).toContain('1.5')
      expect(fillOf(label), label).toBe('0.22')
    }
    expect(small('Visitors').className).toContain('text-chart-1')
    expect(small('Sessions').className).toContain('text-muted-foreground/35')
  })

  it('draws each small chart in a colour of its own, as heavy as the theme’s lines', async () => {
    wearing({ stats: 'lines', line: 3 }, strip('sessions'))
    await settled()
    expect(LABELS.map(label => small(label).style.color)).toEqual(VIVID_TILES)
    expect(LABELS.flatMap(widths)).toContain('2.25')
    // The picked one keeps the outline that says so, in its own colour.
    expect(LABELS.map(label => tile(label).style.borderColor)).toEqual(['', '#ff7a1f80', '', '', '', ''])
  })

  it.each(['lines', 'filled'] as const)('fills them as faintly as the theme’s big chart, with %s', async stats => {
    wearing({ stats, line: 1.5, area: 0.16 }, strip())
    await settled()
    for (const label of LABELS) {
      expect(widths(label), label).toContain('1.125')
      expect(fillOf(label), label).toBe('0.16')
    }
  })

  it('fills them for their colour in a theme that leaves the fill alone', async () => {
    wearing({ stats: 'lines' }, strip())
    await settled()
    expect(LABELS.map(fillOf)).toEqual(LABELS.map(() => '0.5'))
  })

  it('fills each tile, and the picked one solid, with everything on it in one ink', async () => {
    const theme = wearing({ stats: 'filled' }, strip('sessions'))
    await settled()
    const fills = theme?.style.stats.map(stat => stat.fill) ?? []
    const ground = (label: string) => tile(label).style.getPropertyValue('--background')
    expect(ground('Visitors')).toBe(fills[0]?.ground)
    expect(ground('Visit duration')).toBe(fills[0]?.ground)
    expect(ground('Pageviews')).toBe(fills[2]?.ground)
    expect(tile('Pageviews').style.getPropertyValue('--muted-foreground')).toBe(fills[2]?.label)
    expect(small('Pageviews').style.color).toBe('#9468ff')

    const picked = tile('Sessions').style
    expect(ground('Sessions')).toBe('#ca4800')
    expect(picked.getPropertyValue('--foreground')).toBe('#ffffff')
    expect(picked.getPropertyValue('--muted-foreground')).toBe('#ffffff')
    expect(small('Sessions').style.color).toBe('#ffffff')
  })

  // Green or red on a colour is unreadable, so the change sits on the card's own.
  it('puts the change on a card of its own on a filled tile, and nowhere else', async () => {
    const badges = () => screen.getAllByText('20.0%').map(badge => badge.className.includes('bg-card'))
    wearing({ stats: 'filled' }, strip())
    await waitFor(() => expect(badges()).toEqual([true, true, true, true]))
  })

  it('keeps the change on its own tint where tiles aren’t filled', async () => {
    wearing({ stats: 'lines' }, strip())
    const badges = await screen.findAllByText('20.0%')
    expect(badges.map(badge => badge.className.includes('bg-card'))).toEqual([false, false, false, false])
  })

  it('keeps its fill while it waits, and when it fails', async () => {
    query.mockRejectedValue(new Error('no'))
    const theme = wearing({ stats: 'filled' }, strip('users'))
    const [first, second] = theme?.style.stats.map(stat => stat.fill?.ground) ?? []
    const ground = () => tile('Sessions').style.getPropertyValue('--background')
    expect(ground()).toBe(second)
    await waitFor(() => expect(screen.getAllByText('Failed to load').length).toBeGreaterThan(0))
    expect(ground()).toBe(second)
    // White ink would leave Retry unreadable once it's hovered, so a failed tile is never the solid one.
    expect(tile('Visitors').style.getPropertyValue('--foreground')).toBe('')
    expect(tile('Visitors').style.getPropertyValue('--background')).toBe(first)
  })

  it('is filled the same before the schema is in', () => {
    const theme = wearing(
      { stats: 'filled' },
      <OverviewSkeleton mode="traffic" stat="sessions" granularity={Granularity.DAY} />,
    )
    const grounds = [...document.querySelectorAll<HTMLElement>('[style*="--background"]')].map(box =>
      box.style.getPropertyValue('--background'),
    )
    const fills = theme?.style.stats.map(stat => stat.fill) ?? []
    expect(grounds).toEqual([0, 1, 2, 3, 4, 0].map(i => (i === 1 ? fills[1]?.picked.ground : fills[i]?.ground)))
  })
})

describe('the chart under them', () => {
  const chart = (tileIndex: number) => (
    <TrafficChartTile
      tileIndex={tileIndex}
      statLabel="Visitors"
      navName="page_view"
      query={VISITORS}
      range={RANGE}
      granularity={Granularity.DAY}
      queryKeyPrefix="test"
      compareTo="off"
    />
  )
  const strokes = async () => {
    await waitFor(() => expect(document.querySelector('path[stroke^="#"]')).not.toBeNull())
    return new Set([...document.querySelectorAll('path[stroke^="#"]')].map(path => path.getAttribute('stroke')))
  }

  it('takes the picked tile’s colour', async () => {
    wearing({ stats: 'lines' }, chart(1))
    expect([...(await strokes())]).toEqual(['#ff7a1f'])
  })

  it('stays the first chart colour where tiles are plain', async () => {
    wearing({ page: 'full' }, chart(1))
    expect([...(await strokes())]).toEqual(['#1067f8'])
  })
})
