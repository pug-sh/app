import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardTileViewMode, RenderedTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  FunnelResultSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { sentence } from '@/test/sentence'

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 400, height: 200 }),
}))
// A tile reads the project's zone, and so the module of all clients, which throws without an address.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

const { InsightTileView } = await import('./insight-tile-view')
const { SharedTileBody } = await import('./shared-tile-body')

const KINDS = ['product_viewed', 'payment_started', 'order_paid']
const spec = create(InsightQuerySpecSchema, {
  insightType: InsightType.FUNNEL,
  events: KINDS.map(kind => ({ event: { kind } })),
  breakdowns: [{ property: 'payment_method' }],
  breakdownStep: 2,
})
const stepsOf = (...totals: number[]) => totals.map((total, i) => ({ eventKind: KINDS[i], total }))
const PARTS = [
  { breakdown: { payment_method: 'card' }, steps: stepsOf(220, 220, 130) },
  { breakdown: { payment_method: 'cash' }, steps: stepsOf(180, 180, 150) },
]
const answer = (result: MessageInitShape<typeof FunnelResultSchema>) => create(FunnelResultSchema, result)
const BY_METHOD = answer({
  breakdownStep: 2,
  series: [...PARTS, { beforeBreakdownStep: true, steps: stepsOf(600, 0, 0) }],
})

const inStore = (node: ReactNode) => render(<Provider store={createStore()}>{node}</Provider>)
const show = (value = BY_METHOD) =>
  inStore(
    <InsightTileView
      viewMode={DashboardTileViewMode.LINE}
      spec={spec}
      result={{ case: 'funnel', value }}
      granularity={Granularity.DAY}
      compact
    />,
  )
const GOT_THERE = '400 of 1K got to payment_started. Each funnel starts there.'
const neverThere = () => screen.getByText(sentence('Never got to payment_started')).parentElement

beforeEach(({ onTestFinished }) => {
  // At 0x0, as happy-dom lays everything out, a funnel draws nothing.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  onTestFinished(() => void vi.restoreAllMocks())
})

describe('a tile of a funnel split by a later step', () => {
  it('has its parts from that step on, and last whoever never got to it', () => {
    show()
    expect(screen.getByText(sentence(GOT_THERE))).toBeTruthy()
    expect(neverThere()?.textContent).toBe('Never got to payment_startedPeople600')
    expect(screen.queryByText('product_viewed')).toBeNull()
  })

  it('says what a server too old for it lacks', () => {
    const { container } = show(answer({ series: PARTS }))
    expect(container.textContent).toBe("This server doesn't support this kind of chart yet")
  })

  // Nobody is listed from a shared page.
  it('says the same on a shared page, with nothing to press', () => {
    const renderedTile = create(RenderedTileSchema, {
      tile: { id: 't1', content: { case: 'insight', value: { spec } }, viewMode: DashboardTileViewMode.LINE },
      outcome: { case: 'result', value: { result: { case: 'funnel', value: BY_METHOD } } },
    })
    inStore(<SharedTileBody renderedTile={renderedTile} granularity={Granularity.DAY} timeZone="UTC" />)
    expect(screen.getByText(sentence(GOT_THERE))).toBeTruthy()
    expect(neverThere()?.textContent).toBe('Never got to payment_startedPeople600')
    expect(screen.queryByRole('button', { name: /payment_started/ })).toBeNull()
  })
})
