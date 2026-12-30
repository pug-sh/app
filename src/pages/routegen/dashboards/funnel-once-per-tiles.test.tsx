import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardTileViewMode, RenderedTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type FunnelResult,
  FunnelResultSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { sentence } from '@/test/sentence'
import { byTry } from '@/test/tries'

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

const spec = create(InsightQuerySpecSchema, {
  insightType: InsightType.FUNNEL,
  events: ['level_started', 'boss_reached', 'level_completed'].map(kind => ({ event: { kind } })),
  sameProperties: ['attempt_id'],
})
const inStore = (node: ReactNode) => render(<Provider store={createStore()}>{node}</Provider>)
const show = (answer: FunnelResult, more: { alone?: boolean; answersTileSpec?: boolean } = {}) =>
  inStore(
    <InsightTileView
      viewMode={DashboardTileViewMode.LINE}
      spec={spec}
      result={{ case: 'funnel', value: answer }}
      granularity={Granularity.DAY}
      compact
      {...more}
    />,
  )

const TRIES = { level_started: 780, boss_reached: 421, level_completed: 120 }
const SOME = byTry(TRIES, [
  [780, 0],
  [421, 0],
  [203, 83],
])
const NO_START = byTry({}, [
  [780, 780],
  [421, 0],
  [203, 0],
])
const reads = (text: string) => screen.getByText(sentence(text))
const EACH = 'Each person counts once per attempt_id.'

describe('a tile of a funnel that counts once per property', () => {
  it.each<[string, FunnelResult, string]>([
    [
      'what it counts',
      byTry(TRIES, [
        [780, 0],
        [421, 0],
        [120, 0],
      ]),
      '',
    ],
    ['how many events lack it', SOME, " 40% of level_completed events don't have it."],
    [
      'that a step never has it',
      byTry({ ...TRIES, level_completed: 0 }, [
        [780, 0],
        [421, 0],
        [203, 203],
      ]),
      ' No level_completed event has it.',
    ],
    [
      'that nobody has the same one',
      byTry({ level_started: 780, boss_reached: 0, level_completed: 0 }, [
        [780, 0],
        [421, 0],
        [203, 0],
      ]),
      ' Nobody gets to step 2 with the same attempt_id.',
    ],
  ])('says %s in few words, and has no link', (_, answer, more) => {
    show(answer)
    expect(reads(EACH + more)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  // A link to one chart opens a page that has the room.
  it('says all of it where it has a page to itself', () => {
    show(SOME, { alone: true })
    expect(reads(`${EACH} 40% of level_completed events don't have it and are left out.`)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  // A long one would leave a small tile no room for its chart.
  it.each<[string, { alone?: boolean }, boolean]>([
    ['cuts a name to one line', {}, true],
    ['shows all of a name where it has a page to itself', { alone: true }, false],
  ])('%s', (_, more, isCut) => {
    show(SOME, more)
    for (const text of ['attempt_id', 'level_completed']) {
      const name = screen.getByText(text, { selector: 'p span' })
      expect([name.classList.contains('truncate'), name.title]).toEqual([isCut, isCut ? text : ''])
    }
  })

  it('says in text alone that the first step never has it', () => {
    const { container } = show(NO_START)
    expect(reads('No level_started event has attempt_id in this period')).toBeTruthy()
    expect(container.querySelector('svg')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('waits for the next answer where this one is for other settings', () => {
    const { container } = show(NO_START, { answersTileSpec: false })
    expect(container.textContent).toBe('Loading')
  })

  it('says what a server too old for it lacks', () => {
    const steps = Object.entries(TRIES).map(([eventKind, total]) => ({ eventKind, total }))
    const { container } = show(create(FunnelResultSchema, { series: [{ steps }] }))
    expect(container.textContent).toBe("This server doesn't support this kind of chart yet")
  })

  it('says the same on a shared page', () => {
    const renderedTile = create(RenderedTileSchema, {
      tile: { id: 't1', content: { case: 'insight', value: { spec } }, viewMode: DashboardTileViewMode.LINE },
      outcome: { case: 'result', value: { result: { case: 'funnel', value: SOME } } },
    })
    inStore(<SharedTileBody renderedTile={renderedTile} granularity={Granularity.DAY} timeZone="UTC" />)
    expect(reads(`${EACH} 40% of level_completed events don't have it.`)).toBeTruthy()
  })
})
