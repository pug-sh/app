import type { MessageInitShape } from '@bufbuild/protobuf'
import { clone, create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import {
  DashboardTileViewMode,
  type RenderedTile,
  RenderedTileSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type SharedDashboardsServiceQueryRequest,
  type SharedDashboardsServiceQueryResponse,
  SharedDashboardsServiceQueryResponseSchema,
  type SingleChartSchema,
} from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import SharedDashboard from './shared-dashboard'

const { query } = vi.hoisted(() => ({
  query: vi.fn<(request: SharedDashboardsServiceQueryRequest) => Promise<SharedDashboardsServiceQueryResponse>>(),
}))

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

const HOUR_MS = 3_600_000
// Half past five in the afternoon in Kolkata, where the project's days begin at 18:30 UTC.
const NOW = '2026-11-14T12:00:00Z'
const istDay = (day: number, month = 10) => new Date(Date.UTC(2026, month, day - 1, 18, 30))
const dates = (from: Date, to = new Date(NOW)) => ({ from: timestampFromDate(from), to: timestampFromDate(to) })
const LAST_30_DAYS = { rollingRange: RollingRange.LAST_30_DAYS, timeRange: dates(istDay(15, 9)) }

const COUNT = {
  insightType: InsightType.TRENDS,
  events: [{ event: { kind: 'signup' }, aggregation: AggregationType.TOTAL }],
}
const HOW_OFTEN = { ...COUNT, insightType: InsightType.HOW_OFTEN }
const NEW_AND_LOST = { ...COUNT, insightType: InsightType.NEW_AND_LOST }
const RETENTION = { insightType: InsightType.RETENTION, events: [{ event: { kind: 'signup' } }] }

const drawn = (spec: MessageInitShape<typeof InsightQuerySpecSchema> = COUNT, viewMode = DashboardTileViewMode.LINE) =>
  create(RenderedTileSchema, {
    tile: { id: 'c1', displayName: 'New sign-ups', viewMode, content: { case: 'insight', value: { spec } } },
    outcome: {
      case: 'result',
      value: {
        computedAt: timestampFromDate(new Date(NOW)),
        result: {
          case: 'trends',
          value: {
            series: [
              {
                eventKind: 'signup',
                points: [11, 12].map((day, at) => ({ time: timestampFromDate(istDay(day)), value: 4 + 4 * at })),
              },
            ],
          },
        },
      },
    },
  })

const madeHoursAgo = (hours: number, tile = drawn()) => {
  if (tile.outcome.case === 'result') {
    tile.outcome.value.computedAt = timestampFromDate(new Date(Date.now() - hours * HOUR_MS))
  }
  return tile
}

// A link as its owner has set it. Its server asks nothing of a visitor that the real one doesn't.
type Link = MessageInitShape<typeof SingleChartSchema> & { granularity?: Granularity; tile?: RenderedTile }
let link: Link
const answer = ({ granularity = Granularity.DAY, tile = drawn(), ...singleChart } = link) =>
  create(SharedDashboardsServiceQueryResponseSchema, {
    dashboard: { id: 'c1', displayName: 'New sign-ups', defaultGranularity: granularity, tiles: [tile] },
    singleChart,
    reportingTimezone: 'Asia/Kolkata',
  })

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ['Date'] })
  link = { ...LAST_30_DAYS }
  query.mockImplementation(async ({ timeRange, granularity }) => {
    if ((timeRange || granularity) && !link.allowDateChanges) {
      throw refusedBecause('SHARE_DATES_FIXED', Code.FailedPrecondition)
    }
    return answer()
  })
})
afterEach(() => {
  vi.useRealTimers()
  query.mockReset()
})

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
const opened = async (settings: Link = {}) => {
  Object.assign(link, settings)
  const page = await act(async () => mount())
  await screen.findByRole('heading', { name: 'New sign-ups' })
  return page
}
const chip = (name: string) => screen.queryByText(name)?.closest('button')?.textContent
const choose = async (name: string, option: string) => {
  const asked = query.mock.calls.length
  fireEvent.click(screen.getByText(name))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${option}`) })))
  await waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(asked))
}
// What each request asked for, beside the link.
const asked = () =>
  query.mock.calls.map(([{ timeRange, granularity }]) => ({
    from: timeRange?.from && timestampDate(timeRange.from).toISOString(),
    granularity: Granularity[granularity],
  }))
const NOTHING = { from: undefined, granularity: 'UNSPECIFIED' }
const axisDays = () => screen.queryAllByText(/^[A-Z][a-z]{2} \d{1,2}$/).map(day => day.textContent)
const cells = () => screen.getAllByRole('cell').map(cell => cell.textContent)

it('shows the chart under its title and its dates, with nothing to change', async () => {
  await opened()
  expect(screen.getAllByText('New sign-ups')).toHaveLength(1)
  expect(screen.getByText('Last 30 days · Oct 15 – Nov 14')).toBeTruthy()
  expect(screen.getByText(/^Updated/)).toBeTruthy()
  expect([chip('time'), chip('granularity')]).toEqual([undefined, undefined])
  expect(asked()).toEqual([NOTHING])
})

describe('the line under the title', () => {
  it.each([
    ['dates that stay', { timeRange: dates(istDay(1, 9), new Date(istDay(29, 9).getTime() - 1)) }, 'Oct 1 – Oct 28'],
    [
      'one day once',
      { rollingRange: RollingRange.YESTERDAY, timeRange: dates(istDay(13), new Date(istDay(14).getTime() - 1)) },
      'Yesterday · Nov 13',
    ],
    [
      'hours',
      { rollingRange: RollingRange.LAST_24_HOURS, timeRange: dates(new Date('2026-11-13T12:00:00Z')) },
      'Last 24 hours · Nov 13, 17:30 – Nov 14, 17:30',
    ],
    ['a range that this app has no name for', { ...LAST_30_DAYS, rollingRange: 99 as RollingRange }, 'Oct 15 – Nov 14'],
  ])('names %s, in the project’s days', async (_, settings, line) => {
    link = {}
    await inZoneAsync('America/Los_Angeles', async () => {
      await opened(settings)
      expect(screen.getByText(line)).toBeTruthy()
    })
  })

  it('is missing where the server can’t read the dates', async () => {
    link = {}
    const { container } = await opened()
    expect(container.querySelector('h1')?.nextElementSibling).toBeNull()
  })
})

it('asks for a newer answer without naming dates or bars either', async () => {
  query.mockResolvedValueOnce(answer({ ...link, tile: madeHoursAgo(3) }))
  await opened()
  await waitFor(() => expect(asked()).toEqual([NOTHING, NOTHING]))
  expect(await screen.findByText('Updated just now')).toBeTruthy()
})

// It began a day before today's: on the 14th of October, and not the 15th.
it.each([
  ['until a newer one is there', () => answer(), 'Last 30 days · Oct 15 – Nov 14'],
  [
    'for as long as no newer one comes',
    () => {
      throw new ConnectError('down', Code.Unavailable)
    },
    'Last 30 days · Oct 14 – Nov 13',
  ],
])('names the dates of yesterday’s answer %s', async (_, next, line) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let arrive = () => {}
  query
    .mockResolvedValueOnce(answer({ ...link, tile: madeHoursAgo(20) }))
    .mockReturnValueOnce(new Promise<void>(resolve => (arrive = resolve)).then(next))
  await opened()
  expect(screen.getByText('Last 30 days · Oct 14 – Nov 13')).toBeTruthy()
  expect(screen.getByText('Updating…')).toBeTruthy()

  await act(async () => arrive())
  expect(screen.getByText(line)).toBeTruthy()
  expect(screen.queryByText('Updating…')).toBeNull()
})

it('says that a newer answer is on its way while one is', async () => {
  await opened({ allowDateChanges: true })
  query.mockImplementation(() => new Promise(() => {}))
  await choose('time', 'Last 7 days')
  expect(screen.getByText('Updating…')).toBeTruthy()
  // The dates are those of the chart on screen until then.
  expect(screen.getByText('Last 30 days · Oct 15 – Nov 14')).toBeTruthy()
})

describe('where others can change the dates', () => {
  beforeEach(() => {
    link.allowDateChanges = true
  })

  it('starts on the link’s own dates and bars, and goes back to them', async () => {
    await opened()
    expect([chip('time'), chip('granularity')]).toEqual(['timeLast 30 days', 'granularityDay'])

    await choose('time', 'Last 7 days')
    // From the start of a whole day in Kolkata.
    expect(asked().at(-1)).toEqual({ from: '2026-11-06T18:30:00.000Z', granularity: 'DAY' })
    expect(await screen.findByText('Last 7 days · Nov 7 – Nov 14')).toBeTruthy()

    await choose('time', 'Default range')
    expect(asked().at(-1)).toEqual(NOTHING)
    expect(await screen.findByText('Last 30 days · Oct 15 – Nov 14')).toBeTruthy()
  })

  it('keeps the tab from reloading by itself while it is on dates or bars that somebody picked', async () => {
    await opened()
    expect(holdsReloadBack()).toBe(false)
    await choose('time', 'Last 7 days')
    expect(holdsReloadBack()).toBe(true)
    await choose('time', 'Default range')
    expect(holdsReloadBack()).toBe(false)
    await choose('granularity', 'Week')
    expect(holdsReloadBack()).toBe(true)
  })

  it('calls dates that stay by the project’s days on the picker, too', async () => {
    link = { allowDateChanges: true, timeRange: dates(istDay(1, 9), new Date(istDay(29, 9).getTime() - 1)) }
    await inZoneAsync('America/Los_Angeles', async () => {
      await opened()
      expect(chip('time')).toBe('timeOct 1 – Oct 28')
    })
  })

  const pickDays = async (...days: string[]) => {
    fireEvent.click(screen.getByText('time'))
    for (const day of days) {
      await act(async () => fireEvent.click(screen.getByRole('button', { name: new RegExp(day) })))
    }
  }

  // Half past one in the night of the 15th in Kolkata, and noon on the 14th in Los Angeles.
  it.each([
    ['a name', () => choose('time', 'Yesterday'), [istDay(14), istDay(15)], 'Yesterday · Nov 14', 'Yesterday'],
    [
      'the calendar',
      () => pickDays('November 3rd', 'November 5th'),
      [istDay(3), istDay(6)],
      'Nov 3 – Nov 5',
      'Nov 3 – Nov 5',
    ],
  ])('takes dates picked by %s elsewhere for the project’s days', async (_, pick, [from, next], line, name) => {
    vi.setSystemTime('2026-11-14T20:00:00Z')
    await inZoneAsync('America/Los_Angeles', async () => {
      await opened()
      await pick()
      expect(await screen.findByText(line, { selector: 'p' })).toBeTruthy()
      expect(chip('time')).toBe(`time${name}`)
      expect(query.mock.lastCall?.[0].timeRange).toMatchObject(dates(from, new Date(next.getTime() - 1)))
    })
  })

  // The project's first of November begins on the last of October there.
  it.each([
    [
      'days that stay',
      { rollingRange: undefined, timeRange: dates(istDay(1), new Date(istDay(4).getTime() - 1)) },
      ['Nov 1', 'Nov 3'],
      istDay(1),
    ],
    ['days up to now', LAST_30_DAYS, ['Oct 15', 'Nov 14'], istDay(15, 9)],
  ])('keeps the first of %s when somebody elsewhere picks another last one', async (_, settings, days, from) => {
    await inZoneAsync('America/Los_Angeles', async () => {
      await opened(settings)
      fireEvent.click(screen.getByText('time'))
      const [first, last] = days.map(name => screen.getByRole('button', { name }))
      expect(first).toBeTruthy()
      fireEvent.click(last)
      await act(async () => fireEvent.click(screen.getByRole('button', { name: /November 5th/ })))
      await waitFor(() =>
        expect(query.mock.lastCall?.[0].timeRange).toMatchObject(dates(from, new Date(istDay(6).getTime() - 1))),
      )
    })
  })

  // Half past one in the night of the 15th in Kolkata, and noon on the 14th in Los Angeles.
  it('has the same days on the picker as in the line under the title', async () => {
    vi.setSystemTime('2026-11-14T20:00:00Z')
    await inZoneAsync('America/Los_Angeles', async () => {
      await opened()
      await choose('time', 'Last 7 days')
      expect(await screen.findByText('Last 7 days · Nov 8 – Nov 15')).toBeTruthy()
      fireEvent.click(screen.getByText('time'))
      for (const name of ['Nov 8', 'Nov 15']) expect(screen.getByRole('button', { name })).toBeTruthy()
    })
  })

  it('offers only bars that fit the link’s own dates', async () => {
    await opened()
    fireEvent.click(screen.getByText('granularity'))
    fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
    expect(chip('granularity')).toBe('granularityDay')
    fireEvent.click(screen.getByRole('button', { name: 'Week' }))
    await waitFor(() => expect(asked().at(-1)).toEqual({ from: undefined, granularity: 'WEEK' }))
    expect(chip('granularity')).toBe('granularityWeek')
  })

  it('keeps the rows of a retention by 24-hour days to a day each', async () => {
    await opened({ tile: drawn({ ...RETENTION, retentionRollingDays: true }) })
    fireEvent.click(screen.getByText('granularity'))
    fireEvent.click(screen.getByRole('button', { name: 'Week' }))
    expect(asked()).toEqual([NOTHING])
    expect(chip('granularity')).toBe('granularityDay')
  })

  it('has bars of a day at least for New and lost, and says why', async () => {
    await opened({ tile: drawn(NEW_AND_LOST) })
    fireEvent.click(screen.getByText('granularity'))
    fireEvent.focus(screen.getByRole('button', { name: 'Hour' }))
    expect(await screen.findByText('Too short to say who is lost', { ignore: '[hidden]' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Week' }))
    await waitFor(() => expect(asked().at(-1)).toEqual({ from: undefined, granularity: 'WEEK' }))
  })

  it('has no bars to choose for a chart without any, and starts it on a whole hour', async () => {
    vi.setSystemTime('2026-11-14T12:10:00Z')
    await opened({ tile: drawn(HOW_OFTEN) })
    expect(chip('granularity')).toBeUndefined()
    await choose('time', 'Last 24 hours')
    // 17:40 in Kolkata, whose hours begin at half past in UTC.
    expect(asked().at(-1)).toEqual({ from: '2026-11-13T11:30:00.000Z', granularity: 'DAY' })
  })

  it('has them for a funnel over time', async () => {
    const events = ['signup', 'purchase'].map(kind => ({ event: { kind } }))
    await opened({ tile: drawn({ insightType: InsightType.FUNNEL, events, includePoints: true }) })
    expect(chip('granularity')).toBe('granularityDay')
  })

  it.each([
    ['a chosen range', () => choose('time', 'Last 7 days')],
    ['chosen bars', () => choose('granularity', 'Week')],
  ])('goes back to the link’s own dates from %s once they are fixed, and says nothing', async (_, pick) => {
    await opened()
    link.allowDateChanges = false
    await pick()
    await waitFor(() => expect(asked().at(-1)).toEqual(NOTHING))
    await waitFor(() => expect(chip('time')).toBeUndefined())
    expect(chip('granularity')).toBeUndefined()
    expect(screen.getByText('Last 30 days · Oct 15 – Nov 14')).toBeTruthy()
    expect(axisDays()).not.toEqual([])
    expect(asked()).toHaveLength(3)
  })

  it('does so, too, when they get fixed while a newer answer is on its way', async () => {
    await opened()
    query.mockImplementationOnce(async () => {
      link.allowDateChanges = false
      return answer({ ...link, allowDateChanges: true, tile: madeHoursAgo(3) })
    })
    await choose('time', 'Last 7 days')
    await waitFor(() => expect(chip('time')).toBeUndefined())
    expect(screen.getByText('Last 30 days · Oct 15 – Nov 14')).toBeTruthy()
    // The link's own dates, the picked ones twice, and the link's own again.
    expect(asked().map(({ from }) => !!from)).toEqual([false, true, true, false])
  })
})

// As on Insights, which knows the dates it asked for as well.
it('draws a count over all of the link’s dates', async () => {
  await opened()
  await waitFor(() => expect(axisDays()[0]).toBe('Oct 15'))
})

// Today is one of 31 days here, a strip too narrow for the words, and there is no board around the chart to crowd.
it('says that today is still counting, and says nothing of dates that are over', async () => {
  const { unmount } = await opened()
  await screen.findByText('Dotted end is still counting')
  unmount()

  Object.assign(link, { rollingRange: RollingRange.UNSPECIFIED, timeRange: dates(istDay(1), istDay(13)) })
  const { container } = await opened()
  await waitFor(() => expect(axisDays()[0]).toBe('Nov 1'))
  expect(container.querySelector('[data-open-end]')).toBeNull()
})

// The title says what one line is, and can't say which of several is which.
it('names each line where there are several', async () => {
  const { unmount } = await opened()
  expect(screen.queryByText('signup')).toBeNull()
  unmount()

  const total = (kind: string) => ({ event: { kind }, aggregation: AggregationType.TOTAL })
  const several = drawn({
    ...COUNT,
    events: [total('signup'), total('purchase')],
    formulas: [{ expression: 'B / A', name: 'Bought' }],
  })
  if (several.outcome.case === 'result' && several.outcome.value.result.case === 'trends') {
    const { series } = several.outcome.value.result.value
    series.push({ ...series[0], eventKind: 'purchase' })
  }
  await opened({ tile: several })
  expect(['signup', 'purchase', 'Bought'].map(name => screen.queryAllByText(name).length)).toEqual([1, 1, 1])
})

// Yesterday's answer began a day before today's: on the 7th of November, and not the 8th.
it('averages a stored answer over the dates as they stood when it was made', async () => {
  const averaged = drawn(COUNT, DashboardTileViewMode.TABLE)
  Object.assign(averaged.tile!, { visualization: { rollingWindow: 7 } })
  query
    .mockResolvedValueOnce(answer({ ...link, tile: madeHoursAgo(20, averaged) }))
    .mockImplementation(() => new Promise(() => {}))
  await inZoneAsync('America/Los_Angeles', async () => {
    await opened()
    expect(cells().slice(0, 2)).toEqual(['Oct 14', '0'])
    expect(cells().slice(-2)[0]).toBe('Nov 13')
  })
})

describe('a chart that the server doesn’t draw', () => {
  const refused = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) => {
    const tile = clone(RenderedTileSchema, drawn(spec))
    tile.outcome = { case: 'errorMessage', value: "The server's own words" }
    tile.errorReason = ErrorReason.INVALID_INSIGHT_QUERY
    return tile
  }

  // A visitor can pick dates, and has no board to change.
  it.each([
    ['24-hour days', { ...RETENTION, retentionRollingDays: true }],
    ['the hours of a week', { ...COUNT, insightType: InsightType.WEEKDAY_HOUR }],
  ])('says that its dates are too long for %s', async (_, spec) => {
    await opened({
      granularity: Granularity.WEEK,
      rollingRange: undefined,
      timeRange: dates(new Date('2025-01-01T00:00:00Z')),
      tile: refused(spec),
    })
    expect(screen.getByText('Needs a time range of at most 365 days')).toBeTruthy()
  })

  it('says so of one that it can’t read', async () => {
    const tile = create(RenderedTileSchema, {
      tile: { id: 'c1', displayName: 'New sign-ups', content: { case: 'unreadable', value: {} } },
      outcome: { case: 'errorMessage', value: "The server's own words" },
    })
    await opened({ tile })
    expect(screen.getByText(/^This chart can't be shown right now/)).toBeTruthy()
  })
})

it('marks its text', async () => {
  speakTestLanguage()
  await opened({ allowDateChanges: true })
  expect(screen.getByText(new RegExp(`^${wide('Last 30 days')} · `))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['Pug'])
})
