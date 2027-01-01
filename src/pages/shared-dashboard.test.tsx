import { clone, create, type MessageInitShape } from '@bufbuild/protobuf'
import { durationMs, timestampDate, timestampFromDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  DashboardTileViewMode,
  type RenderedTile,
  RenderedTileSchema,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type SharedDashboardsServiceQueryRequest,
  type SharedDashboardsServiceQueryResponse,
  SharedDashboardsServiceQueryResponseSchema,
} from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  QueryResponseSchema,
  RetentionMeasure,
  TopKQuery_Dimension,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { RETURN_ON_SPEND, ROLLING_DAYS } from '@/test/retention-answers'
import { refusedBecause } from '@/test/rpc-errors'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import SharedDashboard from './shared-dashboard'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    sharedDashboardsRPCAtom: atom({ query }),
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({}),
  }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// Two Asia/Kolkata days as the server buckets them, at IST midnight (18:30 UTC the day before).
const istDay = (day: number) => timestampFromDate(new Date(Date.UTC(2026, 10, day - 1, 18, 30)))

const tile = create(RenderedTileSchema, {
  tile: {
    id: 'meta',
    displayName: 'Meta-attributed Traffic',
    content: {
      case: 'insight',
      value: {
        spec: {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }],
        },
      },
    },
  },
  outcome: {
    case: 'result',
    value: create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: create(TrendsResultSchema, {
          series: [
            {
              eventKind: 'page_view',
              points: [
                { time: istDay(11), value: 4 },
                { time: istDay(12), value: 8 },
              ],
            },
          ],
        }),
      },
    }),
  },
})

const response = create(SharedDashboardsServiceQueryResponseSchema, {
  dashboard: { id: 'traffic', displayName: 'Traffic', defaultGranularity: Granularity.DAY, tiles: [tile] },
  reportingTimezone: 'Asia/Kolkata',
})

const REFUSED = 'GRANULARITY_HOUR requires a time range of at most 14 days'

// Answers for a dashboard saved with this range and granularity as the server does: the saved ones stand in for
// whatever the page leaves out, and hours over more than 14 days get every tile refused.
const serveSaved = (
  defaultTimeRange: TimeRangePreset,
  savedDays: number,
  defaultGranularity: Granularity,
  reportingTimezone = 'Asia/Kolkata',
) =>
  query.mockImplementation(async ({ timeRange, granularity }: SharedDashboardsServiceQueryRequest) => {
    const days = timeRange ? (timestampMs(timeRange.to!) - timestampMs(timeRange.from!)) / 86_400_000 : savedDays
    const refused = (granularity || defaultGranularity) === Granularity.HOUR && days > 14
    const answered = refused ? { tile: tile.tile, outcome: { case: 'errorMessage' as const, value: REFUSED } } : tile
    return create(SharedDashboardsServiceQueryResponseSchema, {
      dashboard: { id: 'traffic', displayName: 'Traffic', defaultTimeRange, defaultGranularity, tiles: [answered] },
      reportingTimezone,
    })
  })

const choose = async (chip: string, option: string) => {
  const asked = query.mock.calls.length
  fireEvent.click(await screen.findByText(chip))
  await act(async () => fireEvent.click(screen.getByText(option)))
  await waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(asked))
}

// Two days after the tile's data, so a picked range covers it.
const onNov14 = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 10, 14, 12)))
}

afterEach(() => {
  vi.useRealTimers()
  query.mockReset()
})

// The tile's own axis: a picked range puts its days on the picker's chip too.
const tileDays = () =>
  within(screen.getByText('Meta-attributed Traffic').closest('.group') as HTMLElement)
    .queryAllByText(/^[A-Z][a-z]{2} \d{1,2}$/)
    .map(day => day.textContent)

const mount = () =>
  render(
    <Provider store={createStore()}>
      <Router hook={memoryLocation({ path: '/shared/share-1' }).hook}>
        <Route path="/shared/:shareId">
          <SharedDashboard />
        </Route>
      </Router>
    </Provider>,
  )

// The first commit alone: an effect sends the request, and render() would have run it.
it('never says a link is no longer available before its answer', () => {
  const html = renderToString(
    <Router ssrPath="/shared/share-1">
      <Route path="/shared/:shareId">
        <SharedDashboard />
      </Route>
    </Router>,
  )
  expect(html).not.toContain("This page isn't available")
  expect(html).toContain('Loading dashboard')
})

// Someone may post the link where a crawler finds it.
it.each([
  ['loading', () => query.mockImplementation(() => new Promise(() => {}))],
  ['answered', () => query.mockResolvedValue(response)],
  ['no longer shared', () => query.mockRejectedValue(new ConnectError('gone', Code.NotFound))],
  ['locked', () => query.mockRejectedValue(refusedBecause('SHARE_PASSWORD_REQUIRED', Code.PermissionDenied))],
  ['failed', () => query.mockRejectedValue(new ConnectError('down', Code.Unavailable))],
])('asks search engines to leave the page out while it is %s, and no page after it', async (_, answer) => {
  const robots = () => document.querySelector<HTMLMetaElement>('head > meta[name="robots"]')?.content
  answer()
  const { unmount } = await act(async () => mount())
  expect(robots()).toBe('noindex')
  unmount()
  expect(robots()).toBeUndefined()
})

// A public viewer has no project to read the zone from. Stepped in UTC, the grid slots a zero at UTC
// midnight between these IST days, so the floor reads 0, not 4, and the labels land a day early.
it("steps and labels a shared dashboard's days in the zone its response names", async () => {
  query.mockResolvedValue(response)
  // Not the project's zone, so a tile reading the viewer's own zone can't pass for the project's.
  await inZoneAsync('America/Los_Angeles', async () => {
    const { container } = await act(async () => mount())
    await waitFor(() => expect(container.textContent).toContain('Nov 12'))
    expect(container.textContent).toContain('floor4')
  })
  expect(query).toHaveBeenCalledTimes(1)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ shareId: 'share-1' }), expect.anything())
})

// The picker's presets start at the viewer's midnight, mid-day in IST for a Los Angeles viewer, and the
// server takes a picked range as sent: unfloored, the first IST day comes back partial and dips.
it.each([
  ['day', Granularity.DAY],
  ['hour', Granularity.HOUR],
])("floors a month picked on a dashboard saved by the %s to the start of the share's day", async (_, saved) => {
  serveSaved(TimeRangePreset.LAST_7_DAYS, 7, saved)
  await inZoneAsync('America/Los_Angeles', async () => {
    await act(async () => mount())
    await choose('time', 'Last 30 days')
  })
  const from = timestampDate(query.mock.lastCall?.[0].timeRange.from)
  const istClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
  expect(istClock.format(from)).toBe('00:00')
})

// The days stay up while a new granularity loads. Stepped by the pick, they'd read as hours before any hour arrives.
it('draws a result at the granularity it answers', async () => {
  query.mockResolvedValue(response)
  const { container } = await act(async () => mount())
  await waitFor(() => expect(container.textContent).toContain('Nov 12'))
  const days = tileDays()

  query.mockImplementation(() => new Promise(() => {}))
  fireEvent.click(screen.getByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(tileDays()).toEqual(days)
})

// A count's quiet days are real zeros, so a picked range draws the days its data doesn't reach.
it('fills a count out to the range the viewer picked', async () => {
  onNov14()
  query.mockResolvedValue(response)
  const { container } = await act(async () => mount())
  await waitFor(() => expect(container.textContent).toContain('Nov 12'))
  expect(tileDays()).toHaveLength(2)

  fireEvent.click(await screen.findByText('time'))
  fireEvent.click(screen.getByText('Last 7 days'))
  await waitFor(() => expect(tileDays().length).toBeGreaterThan(2))
})

const overLastWeek = (rendered: RenderedTile) =>
  create(SharedDashboardsServiceQueryResponseSchema, {
    dashboard: {
      id: 'traffic',
      displayName: 'Traffic',
      defaultTimeRange: TimeRangePreset.LAST_7_DAYS,
      defaultGranularity: Granularity.DAY,
      tiles: [rendered],
    },
    reportingTimezone: 'Asia/Kolkata',
  })

const averagedResponse = () => {
  const averaged = clone(RenderedTileSchema, tile)
  if (averaged.tile) {
    averaged.tile.viewMode = DashboardTileViewMode.TABLE
    averaged.tile.visualization = create(VisualizationOptionsSchema, { rollingWindow: 7 })
  }
  return overLastWeek(averaged)
}
const cells = () => screen.getAllByRole('cell').map(cell => cell.textContent)

// The chart starts at its first day with data, but the empty days before it count in an average.
it("averages over the saved range's empty days, on a link opened at it", async () => {
  onNov14()
  query.mockResolvedValue(averagedResponse())
  await act(async () => mount())
  await waitFor(() => expect(cells()).toEqual(['Nov 11', '1.00', 'Nov 12', '2.40']))
})

// Yesterday's answer starts a day before today's would, on 7 November and not the 8th.
it('averages a stored answer over the saved range as it stood when the answer was made', async () => {
  onNov14()
  const stored = averagedResponse()
  const outcome = stored.dashboard?.tiles[0]?.outcome
  if (outcome?.case === 'result') {
    outcome.value.computedAt = timestampFromDate(new Date(Date.now() - 20 * 3_600_000))
  }
  query.mockResolvedValueOnce(stored).mockImplementation(() => new Promise(() => {}))
  await act(async () => mount())
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(cells()).toEqual(['Nov 11', '0.80', 'Nov 12', '2.00']))
})

// Its data ends on the 12th. An answer from that afternoon had less than the day, one from the 14th had all of it.
it.each([
  ['that wasn’t over when a stored answer was made', '2026-11-12T12:00:00Z', 'Incomplete'],
  ['only then', '2026-11-14T12:00:00Z', undefined],
])('marks the day %s', async (_, madeAt, says) => {
  onNov14()
  const stored = clone(RenderedTileSchema, tile)
  if (stored.outcome.case === 'result') stored.outcome.value.computedAt = timestampFromDate(new Date(madeAt))
  query.mockResolvedValueOnce(overLastWeek(stored)).mockImplementation(() => new Promise(() => {}))
  const { container } = await act(async () => mount())
  await waitFor(() => expect(tileDays()).toHaveLength(2))
  expect(container.querySelector('[data-open-end]')?.textContent).toBe(says)
})

// It was made on the evening of the 13th, so whether anyone came back that day isn't known yet, and the 14th is past it.
it('has a retention column for each day up to when a stored answer was made', async () => {
  onNov14()
  const cohort = timestampDate(istDay(11)).toISOString()
  const series = [{ cohorts: [{ cohort, cohortSize: 10, points: [{ time: istDay(11), value: 100 }] }] }]
  const spec = { insightType: InsightType.RETENTION, events: [{ event: { kind: 'page_view' } }] }
  const stored = create(RenderedTileSchema, {
    tile: { id: 'back', displayName: 'Coming back', content: { case: 'insight', value: { spec } } },
    outcome: {
      case: 'result',
      value: {
        result: { case: 'retention', value: { series } },
        computedAt: timestampFromDate(new Date(Date.now() - 20 * 3_600_000)),
      },
    },
  })
  query.mockResolvedValueOnce(overLastWeek(stored)).mockImplementation(() => new Promise(() => {}))
  await act(async () => mount())
  // After the cohort, which its first cell names.
  await waitFor(() => expect(cells().slice(1)).toEqual(['10', '100%', '0%', '–']))
})

// The server takes the saved granularity over any range, so a month of a dashboard saved by the hour had every tile
// refused.
it('draws a range too long for the saved granularity at one that fits it', async () => {
  onNov14()
  serveSaved(TimeRangePreset.LAST_7_DAYS, 7, Granularity.HOUR)
  const { container } = await act(async () => mount())
  await choose('time', 'Last 30 days')
  await waitFor(() => expect(tileDays().length).toBeGreaterThan(2))
  expect(container.textContent).not.toContain(REFUSED)
})

it('keeps the saved granularity for a range that fits it, and goes back to it with the default range', async () => {
  onNov14()
  serveSaved(TimeRangePreset.LAST_7_DAYS, 7, Granularity.HOUR)
  await act(async () => mount())
  const drawnAt = () => query.mock.lastCall?.[0].granularity || Granularity.HOUR
  await choose('time', 'Last 7 days')
  expect(drawnAt()).toBe(Granularity.HOUR)
  await choose('time', 'Last 30 days')
  await choose('time', 'Default range')
  expect(drawnAt()).toBe(Granularity.HOUR)
})

// The address has the link and nothing else.
it('keeps the tab from reloading by itself while it is on dates or a granularity of its reader', async () => {
  serveSaved(TimeRangePreset.LAST_7_DAYS, 7, Granularity.DAY)
  await act(async () => mount())
  expect(holdsReloadBack()).toBe(false)
  await choose('time', 'Last 30 days')
  expect(holdsReloadBack()).toBe(true)
  await choose('time', 'Default range')
  expect(holdsReloadBack()).toBe(false)
  await choose('granularity', 'Hour')
  expect(holdsReloadBack()).toBe(true)
})

const granularityChip = () => screen.getByText('granularity').closest('button')?.textContent

// Every option used to be on offer until a range was picked, and an hour over a saved month had every tile refused.
it('offers no granularity the saved range is too long for', async () => {
  serveSaved(TimeRangePreset.LAST_30_DAYS, 30, Granularity.DAY)
  await act(async () => mount())
  fireEvent.click(await screen.findByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
  expect(granularityChip()).toContain('Select granularity')
})

// The server counts today as one of the saved days, so these fit their caps. The app's own ranges add today and don't.
it.each([
  [TimeRangePreset.LAST_14_DAYS, 14, 'Hour', Granularity.HOUR],
  [TimeRangePreset.LAST_365_DAYS, 365, 'Day', Granularity.DAY],
])('offers a granularity that just fits the saved range (%#)', async (range, days, option, granularity) => {
  serveSaved(range, days, Granularity.WEEK)
  await act(async () => mount())
  await choose('granularity', option)
  expect(query.mock.lastCall?.[0].granularity).toBe(granularity)
})

it("doesn't carry hours picked for a week back to a saved month", async () => {
  onNov14()
  serveSaved(TimeRangePreset.LAST_30_DAYS, 30, Granularity.DAY)
  await act(async () => mount())
  await choose('time', 'Last 7 days')
  await choose('granularity', 'Hour')
  await choose('time', 'Default range')
  expect(query.mock.lastCall?.[0].granularity).toBe(Granularity.DAY)
  expect(granularityChip()).toContain('Day')
  // One request a step: hours fit the picked week, whatever the saved range allows.
  expect(query).toHaveBeenCalledTimes(4)
})

// An author can save hours and then a month, and their own page draws days. This page learns of it from the answer,
// with every tile refused.
it("opens a dashboard whose saved granularity doesn't fit its range at one that does", async () => {
  serveSaved(TimeRangePreset.LAST_30_DAYS, 30, Granularity.HOUR)
  const answer = query.getMockImplementation()!
  let release = () => {}
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  query.mockImplementation(async (asked: SharedDashboardsServiceQueryRequest) => {
    if (query.mock.calls.length > 1) await held
    return answer(asked)
  })

  const { container } = await act(async () => mount())
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(container.textContent).not.toContain(REFUSED)

  await act(async () => release())
  await waitFor(() => expect(tileDays()).toEqual(['Nov 11', 'Nov 12']))
})

// Only the API can save minutes. A saved day is the last 24 hours on the server too, so it isn't cut short as longer
// ranges are. At 1 in the morning, the share's day so far would be short enough for minutes.
it('opens a day saved by the minute by the hour', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T19:30:00Z'))
  serveSaved(TimeRangePreset.LAST_24_HOURS, 1, Granularity.MINUTE)
  await act(async () => mount())
  await waitFor(() => expect(query.mock.lastCall?.[0].granularity).toBe(Granularity.HOUR))
})

// The saved days are the project's, not the visitor's. The clocks went back in Los Angeles on 1 November, so late on
// the 14th its last 14 days run past 14 times 24 hours, and hours don't fit them.
it.each([
  ['Asia/Kolkata', 'America/Los_Angeles', 13.5, Granularity.UNSPECIFIED, 'Hour'],
  ['America/Los_Angeles', 'Asia/Kolkata', 14.02, Granularity.DAY, 'Select granularity'],
])('counts 2 saved weeks in the days of %s, seen from %s', async (project, visitor, days, asked, chip) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-15T07:30:00Z'))
  serveSaved(TimeRangePreset.LAST_14_DAYS, days, Granularity.HOUR, project)
  await inZoneAsync(visitor, async () => {
    const { container } = await act(async () => mount())
    fireEvent.click(await screen.findByText('granularity'))
    expect(query.mock.lastCall?.[0].granularity).toBe(asked)
    expect(container.textContent).not.toContain(REFUSED)
    fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
    expect(granularityChip()).toContain(chip)
  })
})

// Only the server's "not found" says the link is no good. A dashboard saved by the hour over a month asks twice, and
// either request can fail.
it.each([
  ['first', Code.NotFound, "This page isn't available"],
  ['second', Code.NotFound, "This page isn't available"],
  ['first', Code.Unavailable, "Couldn't load this page"],
  ['second', Code.Unavailable, "Couldn't load this page"],
])('when the %s request fails with code %i, says "%s"', async (request, code, message) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  serveSaved(TimeRangePreset.LAST_30_DAYS, 30, Granularity.HOUR)
  if (request === 'second') query.mockImplementationOnce(query.getMockImplementation()!)
  query.mockRejectedValueOnce(new ConnectError('down', code))
  await act(async () => mount())
  expect(await screen.findByText(message)).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(request === 'second' ? 2 : 1)
})

it('takes any stored answer, and asks again while one is old', async () => {
  onNov14()
  query.mockImplementation(async ({ maxAge }: SharedDashboardsServiceQueryRequest) => {
    const answered = clone(SharedDashboardsServiceQueryResponseSchema, response)
    const outcome = answered.dashboard?.tiles[0]?.outcome
    const hoursAgo = maxAge && durationMs(maxAge) === 86_400_000 ? 3 : 0
    if (outcome?.case === 'result') {
      outcome.value.computedAt = timestampFromDate(new Date(Date.now() - hoursAgo * 3_600_000))
    }
    return answered
  })
  await act(async () => mount())
  const maxAges = () => query.mock.calls.map(([{ maxAge }]) => maxAge && durationMs(maxAge))
  await waitFor(() => expect(maxAges()).toEqual([86_400_000, 3_600_000]))
  await waitFor(() => expect(screen.getAllByText('Updated just now').length).toBeGreaterThan(0))
})

// The server fails a tile inside an answer for the whole dashboard, so that alone can't fall back to the old one.
it("keeps a tile's old answer up, with its age in view, when running it again fails", async () => {
  onNov14()
  query.mockImplementation(async ({ maxAge }: SharedDashboardsServiceQueryRequest) => {
    const answered = clone(SharedDashboardsServiceQueryResponseSchema, response)
    const rendered = answered.dashboard?.tiles[0]
    if (rendered?.outcome.case !== 'result') return answered
    if (maxAge && durationMs(maxAge) === 86_400_000) {
      rendered.outcome.value.computedAt = timestampFromDate(new Date(Date.now() - 3 * 3_600_000))
    } else {
      rendered.outcome = { case: 'errorMessage', value: 'query failed' }
      rendered.errorReason = ErrorReason.QUERY_TOO_SLOW
    }
    return answered
  })
  const { container } = await act(async () => mount())
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(container.textContent).not.toMatch(/query failed|took too long/)
  const shell = screen.getByText('Meta-attributed Traffic').closest('.group') as HTMLElement
  expect(within(shell).getByText('Updated 3h ago').closest('.hidden')).toBeNull()
  expect(within(shell).queryByText('Updating…')).toBeNull()
})

it.each([
  ["in the app's words", ErrorReason.QUERY_TOO_SLOW, /^This query took too long\./],
  ["in the server's, when an older one gives no reason", ErrorReason.UNSPECIFIED, 'This query ran past 45 seconds.'],
])('says why a tile failed %s', async (_, errorReason, message) => {
  const failed = clone(SharedDashboardsServiceQueryResponseSchema, response)
  Object.assign(failed.dashboard!.tiles[0], {
    outcome: { case: 'errorMessage', value: 'This query ran past 45 seconds.' },
    errorReason,
  })
  query.mockResolvedValue(failed)

  await act(async () => mount())

  expect(await screen.findByText(message)).toBeTruthy()
})

// Whoever reads it can't pick another event, which the usual words for this reason ask for.
it('says that a chart counts an event that was deleted', async () => {
  const failed = clone(SharedDashboardsServiceQueryResponseSchema, response)
  Object.assign(failed.dashboard!.tiles[0], {
    outcome: { case: 'errorMessage', value: 'A saved event in this chart was deleted.' },
    errorReason: ErrorReason.SAVED_EVENT_DELETED,
  })
  query.mockResolvedValue(failed)
  const { container } = await act(async () => mount())
  expect(await screen.findByText('This chart counts an event that was deleted.')).toBeTruthy()
  expect(container.textContent).not.toContain('Pick another')
})

// Asked again while old, each answer is made at its own age: the first 3 hours ago, the next one now.
const serveOldThen = (next: (answered: SharedDashboardsServiceQueryResponse) => void) =>
  query.mockImplementation(async ({ maxAge }: SharedDashboardsServiceQueryRequest) => {
    const answered = clone(SharedDashboardsServiceQueryResponseSchema, response)
    const rendered = answered.dashboard?.tiles[0]
    if (rendered?.outcome.case !== 'result') return answered
    if (maxAge && durationMs(maxAge) === 86_400_000) {
      rendered.outcome.value.computedAt = timestampFromDate(new Date(Date.now() - 3 * 3_600_000))
      return answered
    }
    rendered.outcome.value.computedAt = timestampFromDate(new Date())
    next(answered)
    return answered
  })

it('says a link unshared while an old answer is up is no longer available', async () => {
  onNov14()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  serveOldThen(() => {
    throw new ConnectError('gone', Code.NotFound)
  })
  await act(async () => mount())
  expect(await screen.findByText("This page isn't available")).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(2)
})

// The old answer is to another question, or in other days, and the tile's own error is the one to show.
it.each([
  [
    'a tile edited since',
    (answered: SharedDashboardsServiceQueryResponse) => {
      const { tile } = answered.dashboard!.tiles[0]
      if (tile?.content.case === 'insight') tile.content.value.spec!.events[0].event!.kind = 'signup'
    },
  ],
  [
    'a project whose zone moved since',
    (answered: SharedDashboardsServiceQueryResponse) => {
      answered.reportingTimezone = 'UTC'
    },
  ],
  [
    'a dashboard whose saved range changed since',
    (answered: SharedDashboardsServiceQueryResponse) => {
      answered.dashboard!.defaultTimeRange = TimeRangePreset.LAST_30_DAYS
    },
  ],
])("doesn't keep an old answer for %s", async (_, edit) => {
  onNov14()
  serveOldThen(answered => {
    edit(answered)
    answered.dashboard!.tiles[0].outcome = { case: 'errorMessage', value: 'query failed' }
  })
  const { container } = await act(async () => mount())
  await waitFor(() => expect(container.textContent).toContain('query failed'))
})

it('keeps an old answer over a picked range, whatever happened to the saved one', async () => {
  onNov14()
  serveOldThen(answered => {
    answered.dashboard!.defaultTimeRange = TimeRangePreset.LAST_30_DAYS
    answered.dashboard!.tiles[0].outcome = { case: 'errorMessage', value: 'query failed' }
  })
  const { container } = await act(async () => mount())
  await waitFor(() => expect(container.textContent).toContain('query failed'))
  await choose('time', 'Last 7 days')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(4))
  await waitFor(() => expect(container.textContent).not.toContain('query failed'))
})

// Bucketed in the project's new zone, a newer answer drawn in the old one slots a zero between its days.
it('draws a newer answer in the zone it names, which a project can change in between', async () => {
  onNov14()
  const utc = clone(SharedDashboardsServiceQueryResponseSchema, response)
  utc.reportingTimezone = 'UTC'
  query.mockImplementation(async ({ maxAge }: SharedDashboardsServiceQueryRequest) => {
    const old = maxAge && durationMs(maxAge) === 86_400_000
    const answered = clone(SharedDashboardsServiceQueryResponseSchema, old ? utc : response)
    const outcome = answered.dashboard?.tiles[0]?.outcome
    if (outcome?.case === 'result') {
      outcome.value.computedAt = timestampFromDate(new Date(Date.now() - (old ? 3 : 0) * 3_600_000))
    }
    return answered
  })
  const { container } = await act(async () => mount())
  await waitFor(() => expect(screen.getAllByText('Updated just now').length).toBeGreaterThan(0))
  await waitFor(() => expect(container.textContent).toContain('Nov 12'))
  expect(container.textContent).toContain('floor4')
})

it("says that a tile the server can't read is still saved, and draws the others", async () => {
  const unreadable = create(RenderedTileSchema, {
    tile: { id: 'orders', displayName: 'Orders', content: { case: 'unreadable', value: {} } },
    outcome: { case: 'errorMessage', value: "The server's own words" },
    errorReason: ErrorReason.INVALID_INSIGHT_QUERY,
  })
  const board = clone(SharedDashboardsServiceQueryResponseSchema, response)
  board.dashboard?.tiles.unshift(unreadable)
  query.mockResolvedValue(board)
  const { container } = await act(async () => mount())
  await waitFor(() => expect(container.textContent).toContain('Nov 12'))
  expect(screen.getByText("This chart can't be shown right now. It's still saved.")).toBeTruthy()
  expect(container.textContent).not.toContain("The server's own words")
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
})

describe('a tile without an answer', () => {
  const openWith = (spec: MessageInitShape<typeof InsightQuerySpecSchema>, errorReason: ErrorReason) => {
    const refused = create(RenderedTileSchema, {
      tile: { id: 'refused', displayName: 'Refused', content: { case: 'insight', value: { spec } } },
      outcome: { case: 'errorMessage', value: "The server's own words" },
      errorReason,
    })
    const board = clone(SharedDashboardsServiceQueryResponseSchema, response)
    board.dashboard?.tiles.unshift(refused)
    query.mockResolvedValue(board)
    mount()
  }
  const people = { insightType: InsightType.TOP_K, topK: { dimension: TopKQuery_Dimension.USER } }
  const LISTS_PEOPLE = "This chart lists people, so it isn't shown here."

  it('says in our own words that a list of people is left out', async () => {
    openWith(people, ErrorReason.PERMISSION_DENIED)
    expect(await screen.findByText(LISTS_PEOPLE)).toBeTruthy()
    expect(screen.queryByText("The server's own words")).toBeNull()
  })

  it.each([
    ['a list of people that failed', people, ErrorReason.QUERY_TOO_SLOW, /^This query took too long/],
    [
      'another chart it may not show',
      { insightType: InsightType.TOP_K, topK: { dimension: TopKQuery_Dimension.EVENT_KIND } },
      ErrorReason.PERMISSION_DENIED,
      "The server's own words",
    ],
  ])("doesn't say so of %s", async (_, spec, reason, words) => {
    openWith(spec, reason)
    expect(await screen.findByText(words)).toBeTruthy()
    expect(screen.queryByText(LISTS_PEOPLE)).toBeNull()
  })

  // Nothing here can ask for one tile again.
  it('has no Retry', async () => {
    openWith({ insightType: InsightType.TRENDS }, ErrorReason.QUERY_TOO_SLOW)
    expect(await screen.findByText(/^This query took too long/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})

it('draws the table of a retention that adds up, with nothing to press but its groups', async () => {
  const everyone = { personCount: 100n, values: [1, 2.5], maturePersonCounts: [100n, 100n] }
  const cohorts = [{ cohort: '2026-11-11T00:00:00+05:30', cohortSize: 100, values: [1, 2.5] }]
  const groups = ['free', 'pro'].map(plan => ({ breakdown: { plan }, overall: everyone, cohorts }))
  const spend = create(RenderedTileSchema, {
    tile: {
      id: 'spend',
      displayName: 'Spend',
      viewMode: DashboardTileViewMode.TABLE,
      content: {
        case: 'insight',
        value: {
          spec: {
            insightType: InsightType.RETENTION,
            retentionMeasure: RetentionMeasure.PER_PERSON,
            events: [
              { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
              { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
            ],
            breakdowns: [{ property: 'plan' }],
          },
        },
      },
    },
    outcome: {
      case: 'result',
      value: {
        result: {
          case: 'retention',
          value: { overall: everyone, series: groups, currencyCodes: ['EUR', 'USD'], skippedEventCount: 3n },
        },
      },
    },
  })
  const answered = clone(SharedDashboardsServiceQueryResponseSchema, response)
  if (answered.dashboard) answered.dashboard.tiles = [spend]
  query.mockResolvedValue(answered)
  mount()

  const table = await screen.findByRole('table')
  expect(
    within(table)
      .getAllByRole('button')
      .map(({ textContent }) => textContent),
  ).toEqual(['free', 'pro'])
  fireEvent.click(within(table).getByRole('button', { name: 'free' }))
  // The day in the zone the response names.
  expect(within(table).getByText(/Nov 11/)).toBeTruthy()

  const tileOf = within(table.closest('.group') as HTMLElement)
  expect(tileOf.getByText('Amounts in EUR and USD are added up without converting them.')).toBeTruthy()
  expect(tileOf.getByText(/^3 events aren't counted/)).toBeTruthy()
  expect(tileOf.queryByRole('button', { name: /^Only/ })).toBeNull()
})

it('says that a sum can read too low, but not where to put that right, which nobody can here', async () => {
  const { spec, answer: value } = RETURN_ON_SPEND
  const filters = [{ property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }]
  const rendered = create(RenderedTileSchema, {
    tile: {
      id: 'return',
      displayName: 'Return',
      content: { case: 'insight', value: { spec: { ...spec, filterGroups: [{ filters }] } } },
    },
    outcome: { case: 'result', value: { result: { case: 'retention', value } } },
  })
  const answered = clone(SharedDashboardsServiceQueryResponseSchema, response)
  if (answered.dashboard) answered.dashboard.tiles = [rendered]
  query.mockResolvedValue(answered)
  mount()

  expect(await screen.findByText(sentence(/can read too low\.$/))).toBeTruthy()
  expect(screen.queryByText(/^Filter that event in its own row/)).toBeNull()
})

describe('a tile of 24-hour days', () => {
  const NEEDS_DAYS =
    "24-hour days need a board by day. Set the board's granularity to Day, or use day ranges in this tile."
  const { spec, answer: value } = ROLLING_DAYS
  const refused = {
    outcome: { case: 'errorMessage', value: 'invalid query parameters: retention_rolling_days needs GRANULARITY_DAY' },
    errorReason: ErrorReason.INVALID_INSIGHT_QUERY,
  } as const
  const answered = {
    outcome: { case: 'result', value: { result: { case: 'retention', value } } },
  } as const
  const openOn = (defaultGranularity: Granularity, outcome: typeof refused | typeof answered) => {
    const content = { case: 'insight', value: { spec } } as const
    const rendered = create(RenderedTileSchema, { tile: { id: 'back', displayName: 'Back', content }, ...outcome })
    query.mockResolvedValue(
      create(SharedDashboardsServiceQueryResponseSchema, {
        dashboard: { id: 'traffic', displayName: 'Traffic', defaultGranularity, tiles: [rendered] },
        reportingTimezone: 'UTC',
      }),
    )
    mount()
  }

  it('says what to change where the server refuses it on its board, and not what the server was asked', async () => {
    openOn(Granularity.WEEK, refused)
    expect(await screen.findByText(NEEDS_DAYS)).toBeTruthy()
    expect(screen.queryByText(/GRANULARITY_DAY/)).toBeNull()
  })

  it('says nothing of the kind of one that failed for another reason, or was answered', async () => {
    openOn(Granularity.DAY, refused)
    expect(await screen.findByText(/^invalid query parameters/)).toBeTruthy()
    expect(screen.queryByText(NEEDS_DAYS)).toBeNull()
    cleanup()

    openOn(Granularity.WEEK, answered)
    expect(await screen.findByRole('table', { name: 'Came back' })).toBeTruthy()
    expect(screen.queryByText(NEEDS_DAYS)).toBeNull()
  })
})

// Nobody can ask for a project's saved events here.
it('names a saved event as the answer does', async () => {
  const signUps = clone(RenderedTileSchema, tile)
  signUps.tile!.viewMode = DashboardTileViewMode.TABLE
  if (signUps.tile?.content.case === 'insight') signUps.tile.content.value.spec!.events[0].event!.kind = SIGNED_UP_KIND
  if (signUps.outcome.case === 'result' && signUps.outcome.value.result.case === 'trends') {
    signUps.outcome.value.eventNames = { [SIGNED_UP_KIND]: 'Signed up' }
    signUps.outcome.value.result.value.series[0].eventKind = SIGNED_UP_KIND
  }
  const dashboard = { id: 'traffic', displayName: 'Traffic', defaultGranularity: Granularity.DAY, tiles: [signUps] }
  query.mockResolvedValue(create(SharedDashboardsServiceQueryResponseSchema, { dashboard }))
  mount()
  expect(await screen.findByRole('columnheader', { name: 'Signed up' })).toBeTruthy()
  expect(document.body.textContent).not.toContain('@')
})

describe('in another language', () => {
  beforeEach(() => {
    speakTestLanguage()
  })

  it('marks its text', async () => {
    const dashboard = { id: 'traffic', displayName: 'Traffic', description: 'Every visit', tiles: [] }
    query.mockResolvedValue(create(SharedDashboardsServiceQueryResponseSchema, { dashboard }))
    mount()
    expect(await screen.findByText(wide('No tiles yet'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Pug'])
  })

  it.each([
    [Code.NotFound, "This page isn't available"],
    [Code.Unavailable, "Couldn't load this page"],
  ])('marks its own text for a link that shows nothing, code %i', async (code, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    query.mockRejectedValue(new ConnectError('no', code))
    mount()
    expect(await screen.findByText(wide(title))).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Pug'])
  })
})
