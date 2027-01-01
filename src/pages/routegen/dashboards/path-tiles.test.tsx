import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  RenderedTileSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  QueryResponseSchema,
  type UserFlowResult,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { EmptyQualifier } from '@/components/activity-map-view'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, VISITS } from '@/test/path-answers'
import { sentence } from '@/test/sentence'

const { query, list } = vi.hoisted(() => ({ query: vi.fn(), list: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }), annotationsRPCAtom: atom({ list }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const { DashboardInsightContent } = await import('./insight-tile-content')
const { SharedTileBody } = await import('./shared-tile-body')

const WEEK = { from: new Date(Date.UTC(2026, 0, 5)), to: new Date(Date.UTC(2026, 0, 12)) }

type Flow = typeof AFTER.query
const specOf = (userFlow: Flow) => create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW, userFlow })
const tileOf = (userFlow: Flow) =>
  create(DashboardTileSchema, {
    id: 't1',
    viewMode: DashboardTileViewMode.SANKEY,
    content: { case: 'insight', value: { spec: specOf(userFlow) } },
  })
const answer = (value: UserFlowResult) => create(QueryResponseSchema, { result: { case: 'userFlow', value } })

const show = (userFlow: Flow, result: UserFlowResult, emptyQualifier?: EmptyQualifier) => {
  query.mockResolvedValue(answer(result))
  return render(
    <Provider store={createStore()}>
      <DashboardInsightContent
        tile={tileOf(userFlow)}
        query={create(QueryRequestSchema, { spec: specOf(userFlow) })}
        defaultTimeRange={undefined}
        timeRangeOverride={WEEK}
        granularityOverride={Granularity.DAY}
        queryKeyPrefix="test-tile"
        emptyQualifier={emptyQualifier}
        compact
      />
    </Provider>,
  )
}
const showShared = (userFlow: Flow, outcome: MessageInitShape<typeof RenderedTileSchema>['outcome']) =>
  render(
    <Provider store={createStore()}>
      <SharedTileBody
        renderedTile={create(RenderedTileSchema, { tile: tileOf(userFlow), outcome })}
        granularity={Granularity.DAY}
        timeZone="Asia/Kolkata"
        asked={WEEK}
      />
    </Provider>,
  )

beforeEach(() => {
  query.mockReset()
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a tile of the paths of an event', () => {
  it.each([
    ['after', AFTER, 'nothing after 20%'],
    ['before', BEFORE, 'nothing before 13%'],
    ['on the way', GOT_THERE, 'more steps'],
    ['instead', DID_NOT, 'came back later'],
    ['from the start of a visit', VISITS, 'Step 1'],
  ])('draws them: %s', async (_, { query: flow, result }, drawn) => {
    show(flow, result)
    // Once in the drawing, and again in what it says without one.
    expect(await screen.findAllByText(sentence(drawn))).not.toEqual([])
    expect(query.mock.calls.map(([{ spec }]) => spec.userFlow)).toEqual([flow])
  })

  it.each([
    [GOT_THERE, '36% got there: 360 of 1,000'],
    [DID_NOT, "64% didn't get there: 640 of 1,000"],
  ])(
    'says which side of two events it shows, on a board and on a public link',
    async ({ query: flow, result }, says) => {
      const { unmount } = show(flow, result)
      expect(await screen.findByText(sentence(says))).toBeTruthy()
      unmount()

      showShared(flow, { case: 'result', value: answer(result) })
      expect(screen.getByText(sentence(says))).toBeTruthy()
    },
  )

  // The day is over there 5.5 hours before UTC's.
  it("says until when it is still counting, by the project's clock", () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z'), toFake: ['Date'] })
    showShared(DID_NOT.query, { case: 'result', value: answer(DID_NOT.result) })
    expect(screen.getByText('Still counting until Jan 2, 2027, 05:30')).toBeTruthy()
  })

  it('says that the server is too old, where it answers with visits', async () => {
    show(AFTER.query, create(UserFlowResultSchema, { nodes: AFTER.result.nodes, links: AFTER.result.links }))
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
  })

  // A filter of the board can be why nobody is left, and then it is not that nobody did it.
  it.each<[string, EmptyQualifier | undefined, string]>([
    ['the event', undefined, 'Nobody did this event in this period'],
    ["the board's filter", 'dashboard', 'No events recorded in this period under the dashboard filters'],
  ])('blames %s when it is empty', async (_, emptyQualifier, says) => {
    show(AFTER.query, create(UserFlowResultSchema, { total: 0n }), emptyQualifier)
    expect(await screen.findByText(says)).toBeTruthy()
  })
})
