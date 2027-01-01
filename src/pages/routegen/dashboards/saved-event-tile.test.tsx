import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema as NotesListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { DashboardTileSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { refreshTimeRange } from '@/lib/date-presets'
import { eventsAsked } from '@/test/events-asked'
import { showEverything } from '@/test/on-screen'
import { runClock } from '@/test/run-clock'
import {
  OLD_TRIAL,
  OLD_TRIAL_KIND,
  READ_BY_AI,
  READ_BY_AI_KIND,
  SIGNED_UP,
  SIGNED_UP_KIND,
  TRACKED,
  TRACKED_KIND,
} from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { usualOn } from '@/test/trend-answers'

const { query, getFilterSchema, listNotes } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  listNotes: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    insightsRPCAtom: atom({ query, getFilterSchema }),
    annotationsRPCAtom: atom({ list: listNotes }),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// Its picture is drawn on a canvas, which happy-dom has none of.
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => null }))

const { DashboardTileBody } = await import('./tiles')

const NOW = new Date('2026-12-31T12:00:30Z')
const YESTERDAY = new Date('2026-12-30T00:00:00Z')
// Before the end of the tiles' period, so an answer can have whatever came in by then.
const AN_HOUR_AGO = new Date('2026-12-31T11:00:00Z')

// What the two count that have nothing at first.
const YET_TO_COME = new Map([
  [TRACKED_KIND, TRACKED.events],
  [READ_BY_AI_KIND, READ_BY_AI.events],
])

// What has come in by now.
let comeIn: string[]
// When each of them last did, unless that was an hour ago.
let lastSeen: Record<string, Date>
// Those that were in before the tile's period, and have nothing in it that the tile counts.
let earlier: string[]

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const trendOf = (...kinds: string[]): Spec => ({
  insightType: InsightType.TRENDS,
  events: kinds.map(kind => ({ event: { kind } })),
})
const board = async (specs: Spec[], viewMode = DashboardTileViewMode.TABLE) => {
  const range = refreshTimeRange({ from: NOW, to: NOW, label: 'Last 7 days' })
  const store = createStore()
  let refreshes = 0
  const drawn = () => (
    <Provider store={store}>
      {specs.map((spec, i) => {
        const id = `t${i}`
        const content = { case: 'insight', value: { spec } } as const
        return (
          <DashboardTileBody
            key={id}
            tile={create(DashboardTileSchema, { id, viewMode, content })}
            globalTimeRange={range}
            globalGranularity={Granularity.DAY}
            storedAnswers={{ refreshes, report: () => {}, refreshed: () => ({ range, granularity: Granularity.DAY }) }}
          />
        )
      })}
    </Provider>
  )
  const { rerender } = render(drawn())
  await runClock(5)
  return async () => {
    refreshes++
    rerender(drawn())
    await runClock(5)
  }
}
const heads = () => [...document.querySelectorAll('th')].map(({ textContent }) => textContent?.trim())

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  showEverything()
  clearSchemaCache()
  savedEventsRPC.list
    .mockReset()
    .mockResolvedValue(create(ListResponseSchema, { savedEvents: [READ_BY_AI, SIGNED_UP, TRACKED, OLD_TRIAL] }))
  listNotes.mockReset().mockResolvedValue(create(NotesListResponseSchema))
  comeIn = ['page_view', 'account_created', 'purchase']
  lastSeen = {}
  earlier = []
  getFilterSchema.mockReset().mockImplementation(async () =>
    create(GetFilterSchemaResponseSchema, {
      events: comeIn.map(name => ({
        name,
        count: 5n,
        lastSeenAt: timestampFromDate(lastSeen[name] ?? AN_HOUR_AGO),
      })),
    }),
  )
  query.mockReset().mockImplementation(async ({ spec, timeRange }: QueryRequest) => {
    const kinds = (spec?.events ?? []).map(({ event }) => event?.kind ?? '')
    const isToCome = (kind: string) => YET_TO_COME.get(kind)?.every(event => !comeIn.includes(event.kind))
    const hasNone = (kind: string) => earlier.includes(kind) || isToCome(kind)
    const series = kinds.flatMap((eventKind, eventIndex) => {
      if (hasNone(eventKind)) return []
      return [{ eventIndex, eventKind, points: [{ time: timestampFromDate(YESTERDAY), value: 3 }], total: 3 }]
    })
    const eventNames = { [SIGNED_UP_KIND]: 'Registered' }
    const wasIn = spec?.includeUsualRange && kinds.some(kind => earlier.includes(kind))
    const points = wasIn ? usualOn(timestampDate(timeRange!.from!), timestampDate(timeRange!.to!)) : []
    return create(QueryResponseSchema, {
      eventNames,
      result: { case: 'trends', value: { series, usualRange: { points } } },
    })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a tile of a saved event', () => {
  it('has the name that the project has for it, and asks once for all of a board', async () => {
    await board([trendOf(SIGNED_UP_KIND), trendOf(SIGNED_UP_KIND, 'purchase')])
    expect(heads().filter(head => head === 'Signed up')).toHaveLength(2)
    expect(document.body.textContent).not.toContain('@')
    expect(savedEventsRPC.list).toHaveBeenCalledTimes(1)
  })

  it('has that of its answer where the project cannot be asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    savedEventsRPC.list.mockRejectedValue(new Error('down'))
    await board([trendOf(SIGNED_UP_KIND)])
    expect(heads()).toContain('Registered')
  })

  it('is asked about by no other tile', async () => {
    await board([trendOf('purchase')])
    expect(heads()).toContain('purchase')
    expect(savedEventsRPC.list).not.toHaveBeenCalled()
  })
})

describe('the menu of a tile of a saved event', () => {
  it('leads to the events that it counts, and to no list of people', async () => {
    await board([trendOf(SIGNED_UP_KIND)])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tile menu' })))
    await runClock(1)
    const link = screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'See events' })
    expect(eventsAsked(link).events).toEqual(['page_view', 'account_created'])
    expect(screen.getByRole('menuitem', { name: 'Open in Insights' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'See people' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Test this' })).toBeNull()
  })
})

describe('a tile of a deleted one', () => {
  it('names it and draws nothing, without asking for numbers once that is known', async () => {
    const refresh = await board([trendOf(OLD_TRIAL_KIND)])
    expect(screen.getByText('“Trial started” was deleted')).toBeTruthy()
    expect(screen.getByText('Pick another event for this chart')).toBeTruthy()
    expect(heads()).toEqual([])

    query.mockClear()
    await refresh()
    expect(query).not.toHaveBeenCalled()
  })

  it('names it in place of a number too', async () => {
    await board([trendOf(OLD_TRIAL_KIND)], DashboardTileViewMode.KPI)
    expect(screen.getByText('“Trial started” was deleted')).toBeTruthy()
    expect(screen.queryByText('3')).toBeNull()
  })
})

describe('a tile of one of which nothing has come in', () => {
  const NOT_YET = sentence("“Tracked an order” hasn't happened yet")

  it('says so, and fills by itself once one of its events is in', async () => {
    await board([trendOf(TRACKED_KIND)])
    expect(screen.getByText(NOT_YET)).toBeTruthy()
    expect(query).toHaveBeenCalledTimes(1)

    comeIn.push('parcel_opened')
    await runClock(180)
    expect(query).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NOT_YET)).toBeNull()
    expect(heads()).toContain('Tracked an order')
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  // A board's period ends with the last full minute, so until the next one it would still lack the event.
  it('fills once the minute is over in which one came in, be it one that it counts by a filter', async () => {
    await board([trendOf(READ_BY_AI_KIND)])
    await runClock(100)
    comeIn.push('crawler_request')
    lastSeen = { crawler_request: new Date('2026-12-31T12:02:10Z') }
    await runClock(20)
    expect(query).toHaveBeenCalledTimes(1)

    await runClock(30)
    expect(query).toHaveBeenCalledTimes(2)
    expect(heads()).toContain('Read by an assistant')
  })

  it('says so below a number', async () => {
    await board([trendOf(TRACKED_KIND)], DashboardTileViewMode.KPI)
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.getByText(NOT_YET)).toBeTruthy()
  })
})

describe('a tile of one that was in before', () => {
  const usual = (kind: string): Spec => ({ ...trendOf(kind), includeUsualRange: true })

  // What the tile is filtered by leaves nothing of it, and would again.
  it('is not asked for again while one of its events has been on the list all along', async () => {
    earlier = [TRACKED_KIND]
    comeIn.push('order_tracked')
    await board([usual(TRACKED_KIND)])
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['', TRACKED_KIND, 'order_tracked'],
    // Whether it passes the filter only the answer can say.
    [', and counts it by a filter', READ_BY_AI_KIND, 'crawler_request'],
  ])('is asked for again once one of them is on the list, which had none%s', async (_, kind, event) => {
    earlier = [kind]
    await board([usual(kind)])
    await runClock(300)
    expect(query).toHaveBeenCalledTimes(1)

    comeIn.push(event)
    await runClock(400)
    expect(query).toHaveBeenCalledTimes(2)
    await runClock(600)
    expect(query).toHaveBeenCalledTimes(2)
  })
})
