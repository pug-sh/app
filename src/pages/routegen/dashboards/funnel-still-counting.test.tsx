import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardTileViewMode, RenderedTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type FunnelResult,
  FunnelResultSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { byTry } from '@/test/tries'

// A tile reads the project's zone, and so the module of all clients, which throws without an address.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

const { InsightTileView } = await import('./insight-tile-view')
const { SharedTileBody } = await import('./shared-tile-body')

const UNTIL = timestampFromDate(new Date('2027-01-06T23:59:59.999Z'))
const SAYS = 'Still counting until Jan 6, 2027'

const steps = [
  { eventKind: 'signup', total: 300 },
  { eventKind: 'purchase', total: 90 },
]
const answer = (more: MessageInitShape<typeof FunnelResultSchema> = {}) =>
  create(FunnelResultSchema, { series: [{ steps }], ...more })
const specOf = (more: MessageInitShape<typeof InsightQuerySpecSchema> = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    events: steps.map(({ eventKind }) => ({ event: { kind: eventKind } })),
    ...more,
  })
const inStore = (node: ReactNode) => render(<Provider store={createStore()}>{node}</Provider>).container
const show = (value: FunnelResult, spec = specOf(), viewMode = DashboardTileViewMode.LINE) =>
  inStore(
    <InsightTileView
      viewMode={viewMode}
      spec={spec}
      result={{ case: 'funnel', value }}
      granularity={Granularity.DAY}
      compact
    />,
  )

describe('a funnel whose dates have just ended', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z'), toFake: ['Date'] })
    // The funnel is drawn once it has a size.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each<[string, string, () => HTMLElement]>([
    ['its steps', 'signup', () => show(answer({ finalTime: UNTIL }))],
    [
      'its breakdown',
      'Germany',
      () =>
        show(
          answer({
            finalTime: UNTIL,
            series: ['Germany', 'India'].map(name => ({ breakdown: { $country: name }, steps })),
          }),
          specOf({ breakdowns: [{ property: '$country' }] }),
        ),
    ],
    [
      'the line about what it counts',
      'Each person counts once per attempt_id',
      () => {
        const byOrder = byTry({ signup: 300, purchase: 90 }, [
          [300, 0],
          [90, 0],
        ])
        byOrder.finalTime = UNTIL
        return show(byOrder, specOf({ sameProperties: ['attempt_id'] }))
      },
    ],
  ])('says over %s until when somebody can still finish', (_, name, draw) => {
    const text = draw().textContent
    expect(text).toContain(SAYS)
    expect(text).toContain(name)
  })

  it('says the same on a shared page', () => {
    const renderedTile = create(RenderedTileSchema, {
      tile: { id: 't1', content: { case: 'insight', value: { spec: specOf() } }, viewMode: DashboardTileViewMode.LINE },
      outcome: { case: 'result', value: { result: { case: 'funnel', value: answer({ finalTime: UNTIL }) } } },
    })
    const container = inStore(
      <SharedTileBody renderedTile={renderedTile} granularity={Granularity.DAY} timeZone="Asia/Kolkata" />,
    )
    // The day is over there 5.5 hours before UTC's.
    expect(container.textContent).toContain('Still counting until Jan 7, 2027, 05:30')
  })

  it('says it no longer once that time is over, on a page nobody touches', () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z') })
    const container = show(answer({ finalTime: timestampFromDate(new Date('2026-12-31T12:05:00Z')) }))
    expect(container.textContent).toContain('Still counting until 12:05')
    act(() => vi.advanceTimersByTime(6 * 60_000))
    expect(container.textContent).not.toContain('Still counting')
    expect(container.textContent).toContain('signup')
  })

  it.each<[string, FunnelResult]>([
    ['whose counts are final', answer()],
    [
      'that has become final since it was counted',
      answer({ finalTime: timestampFromDate(new Date('2026-12-31T11:59:00Z')) }),
    ],
    [
      'that nobody started',
      answer({ finalTime: UNTIL, series: [{ steps: steps.map(step => ({ ...step, total: 0 })) }] }),
    ],
  ])('says nothing over one %s', (_, value) => {
    expect(show(value).textContent).not.toContain('Still counting')
  })
})
