import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { navigate } from 'wouter/use-browser-location'
import { trackFeature } from '@/analytics/pug'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { PerEntry } from '@/lib/page-entry'
import { eventsAsked, peopleAsked } from '@/test/events-asked'
import { personNote, plotBox, plotOf, rangeNote, trendsOf } from '@/test/note-charts'

const { query, getFilterSchema, list, createNote } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  list: vi.fn(),
  createNote: vi.fn(),
}))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    insightsRPCAtom: atom({ query, getFilterSchema }),
    annotationsRPCAtom: atom({ list, create: createNote, compare: async () => ({}) }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  const { OrgRole } = await import('@/api/genproto/dashboard/orgs/v1/orgs_pb')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Insights = (await import('./index.page')).default

const result = (kind: string, points: [Date, number][]) =>
  create(QueryResponseSchema, {
    result: {
      case: 'trends',
      value: {
        series: [
          { eventKind: kind, points: points.map(([time, value]) => ({ time: timestampFromDate(time), value })) },
        ],
      },
    },
  })

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))

const axisDays = () => screen.queryAllByText(/^[A-Z][a-z]{2} \d{1,2}$/).map(el => el.textContent ?? '')

// Past the reveal of the page's charts, which their markers wait for.
const Revealed = ({ children }: { children: ReactNode }) => (
  <StaticChartPreviewProvider>
    <PerEntry>{children}</PerEntry>
  </StaticChartPreviewProvider>
)

const open = (entry: object, more = '', wrapper = PerEntry) => {
  const ef = encodeURIComponent(JSON.stringify([{ filters: [], ...entry }]))
  window.history.replaceState(
    null,
    '',
    `/insights?ef=${ef}&gr=${Granularity.DAY}&tf=${jan(1).getTime()}&tt=${jan(8).getTime()}${more}`,
  )
  return render(<Insights />, { wrapper })
}

beforeEach(() => {
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  list.mockResolvedValue(create(ListResponseSchema, {}))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('marks the day that isn’t over, and no day of a link to days that are', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 0, 12, 12)))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  const { container } = open({ kind: 'page_view' })
  await waitFor(() => expect(axisDays()).toContain('Jan 1'))
  expect(container.querySelector('[data-open-end]')).toBeNull()

  query.mockResolvedValue(result('page_view', [[jan(12), 5]]))
  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 7 days'))
  await waitFor(() => expect(container.querySelector('[data-open-end]')).toBeTruthy())
})

// The page keeps a result up while the next query runs. Drawn on the next query's range or granularity, it would
// gain days or hours nothing has answered yet, every one of them reading zero.
it('draws each result on the range and granularity it answers', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 2, 15, 12)))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })

  await waitFor(() => expect(axisDays()).toContain('Jan 1'))
  const shown = axisDays()

  let land: (response: unknown) => void = () => {}
  query.mockImplementation(
    () =>
      new Promise(resolve => {
        land = resolve
      }),
  )
  fireEvent.click(screen.getByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(axisDays()).toEqual(shown)

  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 30 days'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(axisDays()).toEqual(shown)

  await act(async () => land(result('page_view', [[new Date(Date.UTC(2026, 2, 10)), 5]])))
  await waitFor(() => expect(axisDays()).not.toContain('Jan 1'))
  expect(axisDays().length).toBeGreaterThan(1)
  expect(axisDays().every(day => /^(Feb|Mar) /.test(day))).toBe(true)
})

// An average of an empty day has no value, and a zero there drags the summary's avg and min down.
it('keeps an average to the days that hold data', async () => {
  query.mockResolvedValue(
    result('purchase', [
      [jan(4), 10],
      [jan(5), 20],
    ]),
  )
  open({ kind: 'purchase', aggregation: AggregationType.AVG, aggregationProperty: 'amount' })

  await waitFor(() => expect(axisDays()).toContain('Jan 4'))
  expect(axisDays()).toEqual(['Jan 4', 'Jan 5'])
})

// The server sends nothing for a day nobody came back on, so the last days have no point to go by.
it('has a retention column for each day of its range', async () => {
  const points = [
    { time: timestampFromDate(jan(1)), value: 100 },
    { time: timestampFromDate(jan(3)), value: 40 },
  ]
  const series = [{ cohorts: [{ cohort: jan(1).toISOString(), cohortSize: 10, points }] }]
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value: { series } } }))
  const { container } = open({ kind: 'page_view' })
  fireEvent.click(screen.getByText('insight'))
  fireEvent.click(screen.getByRole('button', { name: 'Retention' }))

  const shares = () => [...container.querySelectorAll('tbody [title]')].map(cell => cell.textContent)
  await waitFor(() => expect(shares()).toEqual(['100%', '0%', '40%', '0%', '0%', '0%', '0%']))
})

// Without its name, the table of one browser reads as everybody's.
it('names the splits of its result until one without them is in', async () => {
  const cohorts = [{ cohort: jan(1).toISOString(), cohortSize: 10 }]
  const series = ['Chrome', 'Safari'].map($browser => ({ breakdown: { $browser }, cohorts }))
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value: { series } } }))
  open({ kind: 'page_view' }, `&it=${InsightType.RETENTION}&bd=${encodeURIComponent('["$browser"]')}`)
  await screen.findByText('Safari')

  query.mockReturnValue(new Promise(() => {}))
  fireEvent.click(screen.getByText('$browser').parentElement?.nextElementSibling as Element)
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(screen.queryByText('$browser')).toBeNull()
  expect(screen.getAllByText(/^(Chrome|Safari)$/)).toHaveLength(2)
})

it('reads the notes of the window it charts', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  window.history.replaceState(null, '', `/insights?gr=${Granularity.DAY}&tf=${jan(2).getTime()}&tt=${jan(9).getTime()}`)
  render(<Insights />)

  await waitFor(() => expect(list).toHaveBeenCalled())
  const { startTime, endTime } = list.mock.calls[0][0]
  expect([timestampDate(startTime), timestampDate(endTime)]).toEqual([jan(2), jan(9)])
})

it('has a control for notes while it draws the charts that have them', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const hasControl = () => screen.queryByText('notes') !== null
  const pick = (chip: string, option: string) => {
    fireEvent.click(screen.getByText(chip))
    fireEvent.click(screen.getByRole('button', { name: option }))
    return hasControl()
  }
  expect(hasControl()).toBe(true)

  const views = ['Area', 'Pie', 'Bar (grouped)', 'Table', 'Bar (stacked)', 'Line']
  expect(views.map(view => pick('view', view))).toEqual([true, false, true, false, true, true])
  expect(['Retention', 'Funnel'].map(type => pick('insight', type))).toEqual([false, false])
})

it('opens a timeline of the chart window and opens its notes in the drawer', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(jan(7))
  const annotations = [
    rangeNote('Holiday sale', '2025-12-30T00:00:00Z', '2026-01-04T00:00:00Z', { category: Category.CAMPAIGN }),
    rangeNote('Ended before the chart', '2025-12-29T00:00:00Z', '2026-01-01T00:00:00Z'),
    personNote('Launch', '2026-01-05T09:00:00Z', { category: Category.RELEASE }),
    personNote('Ongoing incident', '2026-01-06T00:00:00Z', { category: Category.INCIDENT, ongoing: true }),
    personNote('Outside the chart', '2026-01-08T00:00:00Z'),
  ]
  list.mockResolvedValue(create(ListResponseSchema, { annotations }))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const notesMenu = async () => {
    fireEvent.click(screen.getByText('notes'))
    return within(await screen.findByRole('dialog', { name: 'Notes' }))
  }
  const menu = await notesMenu()
  const action = menu.getByRole('button', { name: 'Timeline' })
  act(() => action.focus())
  fireEvent.click(action)
  const panel = await screen.findByRole('region', { name: 'Notes timeline' })
  const timeline = within(panel)
  const holiday = await timeline.findByRole('button', { name: /^Holiday sale/ })
  expect(timeline.getAllByText(/^Jan \d$/).map(date => date.textContent)).toEqual(['Jan 1', 'Jan 3', 'Jan 5', 'Jan 7'])
  expect(timeline.getAllByRole('listitem')).toHaveLength(3)
  expect(timeline.getByRole('button', { name: /^Launch/ })).toBeTruthy()
  expect(timeline.getByRole('button', { name: /^Ongoing incident/ })).toBeTruthy()
  expect(holiday.querySelector<HTMLElement>('[aria-hidden] > :last-child')?.style.width).toContain('3 /')

  await waitFor(() => expect(document.activeElement).toBe(panel))
  expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'notes.timeline', featureName: 'Notes timeline' })
  const filter = (await notesMenu()).getByRole('checkbox', { name: 'Release' })
  fireEvent.click(filter)
  expect(timeline.queryByRole('button', { name: /^Holiday sale/ })).toBeNull()
  expect(timeline.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.click(filter)
  fireEvent.click(screen.getByText('notes'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notes' })).toBeNull())

  fireEvent.click(timeline.getByRole('button', { name: /^Launch/ }))
  expect(await screen.findByRole('dialog', { name: 'Launch' })).toBeTruthy()
})

it('prints the notes of its chart under it', async () => {
  list.mockResolvedValue(create(ListResponseSchema, { annotations: [personNote('Launch', '2026-01-05T09:00:00Z')] }))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const heading = await screen.findByRole('heading', { name: 'Notes' }, { timeout: 5000 })
  expect(heading.parentElement?.textContent).toContain('Launch')
})

// Not the "+", what a screen reader is told of a save, nor the list for paper.
it('shares its chart with the markers of its notes and nothing else of them', async () => {
  const annotations = [personNote('Launch', '2026-01-05T09:00:00Z')]
  list.mockResolvedValue(create(ListResponseSchema, { annotations }))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  const { container } = open({ kind: 'page_view' })
  await screen.findByRole('button', { name: /^Launch/ }, { timeout: 5000 })
  expect(screen.getByRole('button', { name: /^Add a note, / })).toBeTruthy()

  // happy-dom lays nothing out, and draws no image.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 400))
  const pictures: string[] = []
  class Picture {
    set src(url: string) {
      pictures.push(decodeURIComponent(url))
    }
  }
  vi.stubGlobal('Image', Picture)
  fireEvent.click(screen.getByRole('button', { name: 'Share' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Picture' }))

  await waitFor(() => expect(pictures.some(picture => picture.includes('<foreignObject'))).toBe(true))
  const page = new DOMParser().parseFromString(
    pictures.find(each => each.includes('<foreignObject')) ?? '',
    'text/html',
  )
  expect(page.querySelectorAll('[data-chart-notes] button')).toHaveLength(1)
  expect(page.querySelector('[data-note-marker] img')).not.toBeNull()
  expect(page.querySelector('[aria-live], ol')).toBeNull()
  expect(container.querySelectorAll('[aria-live], ol')).toHaveLength(2)
})

it('zooms in to the days dragged across its chart', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  const { container } = open({ kind: 'page_view' })
  // It takes a drag once its lines have been drawn in.
  await waitFor(() => expect(plotOf(container).style.cursor).toBe('crosshair'), { timeout: 5000 })
  query.mockClear()

  // Those stay in a group of their own, which clips them. The press isn't in it, and is to be held on to all the same.
  const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
  fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
  expect(capture.mock.contexts).toEqual([plotOf(container)])

  const { left, width } = plotBox(container)
  fireEvent.mouseDown(plotOf(container), { clientX: left })
  fireEvent.mouseMove(plotOf(container), { clientX: left + width / 2 })
  fireEvent.mouseUp(plotOf(container))
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))

  await waitFor(() => expect(query).toHaveBeenCalled())
  const { timeRange, granularity } = query.mock.calls[0][0]
  const to = new Date(jan(5).getTime() - 1)
  expect([timestampDate(timeRange.from), timestampDate(timeRange.to)]).toEqual([jan(1), to])
  expect(granularity).toBe(Granularity.DAY)
  const params = new URLSearchParams(window.location.search)
  expect([params.get('tf'), params.get('tt')]).toEqual([`${jan(1).getTime()}`, `${to.getTime()}`])
})

it('leads from a day of its chart to the events of that day', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  const { container } = open({ kind: 'page_view' })
  await waitFor(() => expect(axisDays()).toContain('Jan 3'))
  const { left, width } = plotBox(container)
  fireEvent.click(plotOf(container), { clientX: left + width / 2 })
  expect(eventsAsked(screen.getByRole('link', { name: 'See events' }))).toEqual({
    events: ['page_view'],
    filters: [],
    range: { from: jan(4), to: new Date(jan(5).getTime() - 1) },
  })
})

// It stays up while the page's next query runs, and leads to what it shows.
it('leads from all of its chart to its events and people, over the dates it was counted for', async () => {
  query.mockReset().mockReturnValue(new Promise(() => {}))
  query.mockResolvedValueOnce(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const menu = () => screen.queryByRole('button', { name: 'More actions' })
  expect(menu()).toBeNull()
  await waitFor(() => expect(menu()).not.toBeNull())
  expect(menu()?.closest('.print\\:hidden')).not.toBeNull()
  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 30 days'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))

  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  const events = await screen.findByRole<HTMLAnchorElement>('menuitem', { name: 'See events' })
  const people = screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'See people' })
  const range = { from: jan(1), to: jan(8) }
  expect(eventsAsked(events)).toEqual({ events: ['page_view'], filters: [], range })
  expect(peopleAsked(people)).toEqual({ did: [['page_view']], range })
})

// "Everyone who did step 2" is not what a funnel counts.
it('leads nowhere from a chart that follows people from event to event', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const menu = () => screen.queryByRole('button', { name: 'More actions' })
  await waitFor(() => expect(menu()).not.toBeNull())
  fireEvent.click(screen.getByText('insight'))
  fireEvent.click(screen.getByRole('button', { name: 'Funnel' }))
  expect(menu()).toBeNull()
})

// The chart stays up while the page's next query runs, and a note is about what its writer sees.
it('a note remembers the chart it was written on', async () => {
  createNote.mockResolvedValue({})
  query.mockReset().mockReturnValue(new Promise(() => {}))
  query.mockResolvedValueOnce(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })
  const add = await screen.findByRole('button', { name: /^Add a note, / }, { timeout: 5000 })
  fireEvent.click(screen.getByRole('button', { name: /bots/i }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))

  fireEvent.click(add)
  fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: 'Launch' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(createNote).toHaveBeenCalledOnce())
  const [drawn, next] = query.mock.calls.map(([{ spec }]) => spec)
  expect([drawn.includeBots, next.includeBots]).toEqual([false, true])
  expect(createNote.mock.calls[0][0].chartQuery).toEqual(drawn)
})

// The page reads its URL only as it mounts.
it("opens a note's chart in place of its own, and its own again on the way back", async () => {
  const launch = personNote('Launch', '2026-01-05T09:00:00Z', { chartQuery: trendsOf('purchase') })
  list.mockResolvedValue(create(ListResponseSchema, { annotations: [launch] }))
  query.mockReset().mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' }, '', Revealed)
  const own = window.location.href
  const asked = () =>
    query.mock.calls.map(([{ spec, timeRange }]) => [spec.events[0].event.kind, timestampDate(timeRange.from)])

  for (const opened of [1, 2]) {
    fireEvent.click(await screen.findByRole('button', { name: /^Launch/ }, { timeout: 5000 }))
    query.mockClear()
    fireEvent.click(await screen.findByRole('link', { name: 'Open chart' }))

    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(asked(), `opened ${opened} times`).toEqual([['purchase', jan(2)]])
  }

  query.mockClear()
  // What Back does, which happy-dom doesn't.
  act(() => navigate(own, { replace: true }))
  await waitFor(() => expect(query).toHaveBeenCalled())
  expect(asked()).toEqual([['page_view', jan(1)]])
})

const listed = () => list.mock.calls.map(([req]) => [timestampDate(req.startTime), timestampDate(req.endTime)])

// The page keeps a result up while the next query runs, and its notes stay with it. Read over the next query's range,
// or floored to its granularity, they would sit on buckets the chart doesn't draw yet.
it('reads the notes of the result it draws while the next query runs', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 2, 15, 12)))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  // Hours from 06:00: floored to a day, the window would start six hours before the chart's first bucket.
  const from = new Date(Date.UTC(2026, 0, 1, 6))
  const ef = encodeURIComponent(JSON.stringify([{ filters: [], kind: 'page_view' }]))
  window.history.replaceState(
    null,
    '',
    `/insights?ef=${ef}&gr=${Granularity.HOUR}&tf=${from.getTime()}&tt=${jan(8).getTime()}`,
  )
  render(<Insights />)
  await waitFor(() => expect(screen.queryByText('Loading')).toBeNull())
  expect(listed()).toEqual([[from, jan(8)]])

  let land: (response: unknown) => void = () => {}
  query.mockImplementation(
    () =>
      new Promise(resolve => {
        land = resolve
      }),
  )
  fireEvent.click(screen.getByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Day' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 30 days'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  await act(async () => {})
  expect(listed()).toEqual([[from, jan(8)]])

  await act(async () => land(result('page_view', [[new Date(Date.UTC(2026, 2, 10)), 5]])))
  const { timeRange } = query.mock.calls[2][0]
  const landed = [timestampDate(timeRange.from), timestampDate(timeRange.to)]
  await waitFor(() => expect(listed().at(-1)).toEqual(landed))
})
