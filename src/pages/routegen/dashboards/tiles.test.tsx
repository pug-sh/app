import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  ComparePeriod,
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  TileHeaderSchema,
  VisualizationOptions_YAxisFormat,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity, type InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { createFilter } from '@/components/event-filters/filter-model'
import { includeBotsAtom } from '@/data/bots.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import { readFilterQueryParams, TIME_FROM_PARAM } from '@/hooks/use-filter-query-params'
import { fmtDateRange } from '@/lib/date-presets'
import { readGivenEvent } from '@/lib/goal-link'
import { keepFading } from '@/test/note-charts'
import { ScreenObserver, watchScreen } from '@/test/on-screen'
import { wearTheme } from '@/test/wear-theme'
import type { ShownAnswer } from './insight-tile-content'
import type { AnswerAge } from './stored-answers'

// What a tile's chart draws is tested with the chart; this one only reports the age its test sets.
const { answer, trackFeature } = vi.hoisted(() => ({
  trackFeature: vi.fn(),
  answer: {
    age: undefined as AnswerAge | undefined,
    refreshes: undefined as number | undefined,
    timeRange: undefined as TimeRange | undefined,
    granularity: undefined as Granularity | undefined,
    shown: undefined as ShownAnswer | undefined,
    editing: undefined as boolean | undefined,
    shareMeta: undefined as string | undefined,
  },
}))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))
vi.mock('@/components/share-chart-button', () => ({
  ShareChartButton: ({ meta, trigger }: { meta: string; trigger: ReactNode }) => {
    answer.shareMeta = meta
    return trigger
  },
}))
vi.mock('./insight-tile-content', async () => {
  const { useEffect } = await import('react')
  return {
    DashboardInsightContent: ({
      onAnswerAge,
      onShown,
      refreshes,
      timeRangeOverride,
      granularityOverride,
      editing,
    }: {
      onAnswerAge?: (age: AnswerAge) => void
      onShown?: (shown: ShownAnswer) => void
      refreshes?: number
      timeRangeOverride?: TimeRange
      granularityOverride?: Granularity
      editing?: boolean
    }) => {
      answer.refreshes = refreshes
      answer.timeRange = timeRangeOverride
      answer.granularity = granularityOverride
      answer.editing = editing
      useEffect(() => {
        if (answer.age) onAnswerAge?.(answer.age)
        if (answer.shown) onShown?.(answer.shown)
      }, [onAnswerAge, onShown])
      return null
    },
  }
})

const { DashboardTileBody } = await import('./tiles')

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  trackFeature.mockClear()
  answer.age = undefined
  answer.refreshes = undefined
  answer.timeRange = undefined
  answer.granularity = undefined
  answer.shown = undefined
  answer.shareMeta = undefined
  window.history.replaceState(null, '', '/')
})

const trend = (viewMode: DashboardTileViewMode, insightType = InsightType.TRENDS) =>
  create(DashboardTileSchema, {
    id: 't1',
    displayName: 'Visitors',
    viewMode,
    content: { case: 'insight', value: { spec: { insightType } } },
  })

const from = (country: string) => createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, country)

const openMenu = async (viewMode: DashboardTileViewMode, onMouseDown?: () => void) => {
  const store = createStore()
  render(
    <Provider store={store}>
      <div onMouseDown={onMouseDown}>
        <DashboardTileBody tile={trend(viewMode)} editing onPatch={() => {}} onDuplicate={() => {}} />
      </div>
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  return store
}
const items = () => screen.getAllByRole('menuitem').map(item => item.textContent)

// The one setting for every chart, which the page's toolbar has too.
it("a tile's menu hides the notes, and shows them again", async () => {
  const store = await openMenu(DashboardTileViewMode.LINE)
  expect(items()).toEqual(['Duplicate', 'Copy tile', 'Hide notes'])

  fireEvent.click(screen.getByRole('menuitem', { name: 'Hide notes' }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(store.get(activeNotesPrefsAtom).on).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Show notes' }))
  expect(store.get(activeNotesPrefsAtom).on).toBe(true)
})

it("a tile's menu goes on saying what it did while it fades out", async () => {
  await openMenu(DashboardTileViewMode.LINE)
  keepFading()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Hide notes' }))
  await waitFor(() => expect(screen.getByRole('menu').dataset).toHaveProperty('closed'))
  expect(items()).toEqual(['Duplicate', 'Copy tile', 'Hide notes'])
})

// The grid around a tile selects it on a press, and the menu is inside the tile for React, though not on the page.
it("a press in a tile's menu leaves the tile alone", async () => {
  const pressed = vi.fn()
  await openMenu(DashboardTileViewMode.LINE, pressed)
  for (const item of screen.getAllByRole('menuitem')) fireEvent.mouseDown(item)
  expect(pressed).not.toHaveBeenCalled()
})

it('the menu of a tile that draws no notes has nothing for them', async () => {
  await openMenu(DashboardTileViewMode.KPI)
  expect(items()).toEqual(['Duplicate', 'Copy tile'])
})

// As on the Overview: a heading to a screen reader and a label to the eye, so a theme's title font is for its figure.
it("a KPI's name stays in the text font, where a chart's is a title", () => {
  const nameOf = (viewMode: DashboardTileViewMode, insightType?: InsightType) => {
    const { unmount } = render(
      <Provider store={createStore()}>
        <DashboardTileBody tile={trend(viewMode, insightType)} />
      </Provider>,
    )
    const classes = [...screen.getByRole('heading', { name: 'Visitors' }).classList]
    unmount()
    return classes
  }
  expect(nameOf(DashboardTileViewMode.KPI)).toEqual(expect.arrayContaining(['font-sans', 'font-normal']))
  expect(nameOf(DashboardTileViewMode.LINE).filter(name => name.startsWith('font-'))).toEqual([])
  expect(nameOf(DashboardTileViewMode.KPI, InsightType.FUNNEL)).toEqual(nameOf(DashboardTileViewMode.LINE))
})

// A few lines of it leave the smallest tile no room for its figure.
it("keeps a KPI's description to one line, with all of it on hover, and a chart's whole", () => {
  const description = 'Total time all users spent with the app on screen during the selected date range.'
  const shown = (viewMode: DashboardTileViewMode) => {
    const { unmount } = render(
      <Provider store={createStore()}>
        <DashboardTileBody tile={create(DashboardTileSchema, { ...trend(viewMode), description })} />
      </Provider>,
    )
    const line = screen.getByText(description)
    const found = { cut: line.classList.contains('truncate'), title: line.getAttribute('title') }
    unmount()
    return found
  }
  expect(shown(DashboardTileViewMode.KPI)).toEqual({ cut: true, title: description })
  expect(shown(DashboardTileViewMode.LINE)).toEqual({ cut: false, title: null })
})

it('thins the strip of its own colour in a theme of hairlines, and in no other', () => {
  const strip = (line?: number) => {
    const store = createStore()
    if (line) wearTheme(store, { line })
    const tile = trend(DashboardTileViewMode.KPI)
    tile.header = create(TileHeaderSchema, { accentColor: 'amber' })
    const { container } = render(
      <Provider store={store}>
        <DashboardTileBody tile={tile} />
      </Provider>,
    )
    return container.querySelector<HTMLElement>('.bg-chart-3')?.style.width
  }
  expect([strip(), strip(4), strip(1.5)]).toEqual(['3px', '3px', '3px'])
  expect(strip(1.25)).toBe('2px')
  expect(strip(1)).toBe('1px')
})

it("shows an answer's age once it turns old while the board is being edited", () => {
  vi.useFakeTimers()
  answer.age = { computedAt: new Date(Date.now() - 60_000), oldAt: new Date(Date.now() + 60_000) }
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={trend(DashboardTileViewMode.LINE)}
        editing
        onPatch={() => {}}
        storedAnswers={{
          refreshes: 0,
          report: vi.fn(),
          refreshed: () => ({ range: undefined, granularity: undefined }),
        }}
      />
    </Provider>,
  )
  const shown = () => {
    const age = screen.queryByText(/^Updated/)?.closest('.truncate')
    return !!age && !age.classList.contains('hidden')
  }
  expect(shown()).toBe(false)

  act(() => vi.advanceTimersByTime(90_000))
  expect(shown()).toBe(true)
})

const signups = (viewMode: DashboardTileViewMode, more: MessageInitShape<typeof InsightQuerySpecSchema> = {}) =>
  create(DashboardTileSchema, {
    id: 't1',
    displayName: 'Visitors',
    viewMode,
    content: {
      case: 'insight',
      value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }], ...more } },
    },
  })

it('an edited tile has every action of its own in its menu, Delete last', async () => {
  const onRemove = vi.fn()
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        editing
        onPatch={() => {}}
        onDuplicate={() => {}}
        onRemove={onRemove}
      />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual(['Duplicate', 'Open in Insights', 'Copy tile', 'Hide notes', 'Delete'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
  expect(onRemove).toHaveBeenCalledWith('t1')
})

it("a viewed tile's menu opens it in Insights, runs it again, and edits it", async () => {
  const onEdit = vi.fn()
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        onEdit={onEdit}
        storedAnswers={{
          refreshes: 2,
          report: vi.fn(),
          refreshed: () => ({ range: undefined, granularity: undefined }),
        }}
      />
    </Provider>,
  )
  expect(screen.getByRole('button', { name: 'Share chart' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual([
    'Open in Insights',
    'See events',
    'See people',
    'Refresh this tile',
    'Copy tile',
    'Edit tile',
    'Hide notes',
  ])
  const link = screen.getByRole('menuitem', { name: 'Open in Insights' })
  expect(link.getAttribute('href')).toMatch(/^\/insights\?.*signup/)

  expect(answer.refreshes).toBe(2)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Refresh this tile' }))
  expect(answer.refreshes).toBe(3)

  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit tile' }))
  expect(onEdit).toHaveBeenCalledWith('t1')
})

describe("a viewed tile's links to its events and people", () => {
  const withBots = (includeBots: boolean) => signups(DashboardTileViewMode.LINE, { includeBots })
  const openView = async (
    tile: DashboardTile,
    board: Partial<ComponentProps<typeof DashboardTileBody>> = {},
    store = createStore(),
  ) => {
    render(
      <Provider store={store}>
        <DashboardTileBody tile={tile} onEdit={() => {}} {...board} />
      </Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
    await screen.findByRole('menu')
    return store
  }
  const link = (name: string) => screen.getByRole('menuitem', { name }) as HTMLAnchorElement
  const asked = (name: string) => readFilterQueryParams(new URL(link(name).href).search)

  it.each([
    ['See events', true, false, '/events'],
    ['See events', false, true, '/events'],
    ['See people', true, false, '/profiles'],
    ['See people', false, true, '/profiles'],
  ])('%s turns the bots switch from %s to %s, as the tile counts', async (name, before, counted, page) => {
    const store = await openView(withBots(counted))
    store.set(includeBotsAtom, before)
    fireEvent.click(link(name))
    expect(store.get(includeBotsAtom)).toBe(counted)
    expect(window.location.pathname).toBe(page)
  })

  it('leaves the switch alone where Events includes bots by itself', async () => {
    const crawlers = { events: [{ event: { kind: 'crawler_request' } }] }
    const store = await openView(signups(DashboardTileViewMode.LINE, crawlers))
    store.set(includeBotsAtom, true)
    fireEvent.click(link('See events'))
    expect(store.get(includeBotsAtom)).toBe(true)
    expect(window.location.pathname).toBe('/events')
  })

  it.each([
    ['Open in Insights', { featureId: 'dashboard.tile_open_insights', featureName: 'Open tile in Insights' }],
    ['See events', { featureId: 'dashboard.tile_see_events', featureName: 'See tile events' }],
    ['See people', { featureId: 'dashboard.tile_see_people', featureName: 'See tile people' }],
  ])('%s reports that it was used, and nothing of the tile', async (name, feature) => {
    await openView(withBots(false))
    fireEvent.click(link(name))
    expect(trackFeature.mock.calls).toEqual([[feature]])
  })

  // A page reads its filters off the address only as it mounts.
  it.each(['See events', 'See people'])('%s gives its entry in the history a key', async name => {
    await openView(withBots(false))
    fireEvent.click(link(name))
    expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
  })

  it('leaves the switch alone where See events opens a new tab', async () => {
    const store = await openView(withBots(false))
    store.set(includeBotsAtom, true)
    fireEvent.click(link('See events'), { metaKey: true })
    expect(store.get(includeBotsAtom)).toBe(true)
  })

  it('open the answer on screen, not the one still loading', async () => {
    const range = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-02T00:00:00Z') }
    answer.shown = { range, granularity: Granularity.HOUR, filters: [from('IN')] }
    await openView(withBots(false), { globalFilters: [from('FR')] })
    const filters = [{ property: '$country', value: 'IN' }]
    for (const name of ['Open in Insights', 'See events']) {
      expect(asked(name)).toMatchObject({ timeRange: range, propFilters: filters })
    }
    expect(asked('See people')).toMatchObject({ timeRange: range, eventFilters: [{ kind: 'signup', filters }] })
  })

  describe('open its chart in Insights as the tile draws it', () => {
    const IN_DOLLARS = { yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD, decimals: 0 }
    const GOALS = { goalLines: [{ value: 500, label: 'Target' }] }
    const styled = (viewMode: DashboardTileViewMode, more: MessageInitShape<typeof DashboardTileSchema>) => {
      const { id, content } = signups(viewMode)
      return create(DashboardTileSchema, { id, content, viewMode, ...more })
    }
    const there = () => {
      const { look, comparePrior, parseWarning } = asked('Open in Insights')
      expect(parseWarning).toBeNull()
      return { ...look, comparePrior }
    }

    it('in its view, with its options, beside the period before', async () => {
      const visualization = { ...IN_DOLLARS, ...GOALS, hideLegend: true }
      await openView(styled(DashboardTileViewMode.AREA, { visualization, compare: ComparePeriod.PRIOR }))
      const { options, ...look } = there()
      expect(look).toMatchObject({ view: 'area', comparePrior: true })
      expect(options).toMatchObject({ ...IN_DOLLARS, ...GOALS })
      // Only the small tile has no room for it.
      expect(options?.hideLegend).toBe(false)
    })

    // A tile can have been a line with a goal before it became a number.
    it('a number as a line, in its format, without what the number leaves out', async () => {
      const visualization = { ...IN_DOLLARS, ...GOALS, rollingWindow: 7 }
      await openView(styled(DashboardTileViewMode.KPI, { visualization, compare: ComparePeriod.PRIOR }))
      const { options, ...look } = there()
      expect(look).toMatchObject({ view: 'line', comparePrior: true })
      expect(options).toMatchObject(IN_DOLLARS)
      expect(options).toMatchObject({ goalLines: [], rollingWindow: 0 })
    })

    // A tile's setting outlives its line. Bars have no earlier period beside them.
    it('without the period before, where the tile has none to show', async () => {
      await openView(styled(DashboardTileViewMode.BAR_STACKED, { compare: ComparePeriod.PRIOR }))
      expect(there()).toMatchObject({ view: 'bar-stacked', comparePrior: false })
    })

    it('as a plain line where the tile is one', async () => {
      await openView(signups(DashboardTileViewMode.LINE))
      const keys = [...new URL(link('Open in Insights').href).searchParams.keys()]
      expect(keys).toEqual(['ef', 'it', 'gr', 'tf', 'tt'])
    })
  })

  it("carry the board's filters, and start where the project's day does", async () => {
    const store = createStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' }))
    const board = {
      globalTimeRange: { from: new Date('2026-05-01T10:00:00Z'), to: new Date('2026-05-04T10:00:00Z') },
      globalGranularity: Granularity.DAY,
      globalFilters: [from('IN')],
    }
    await openView(signups(DashboardTileViewMode.LINE), board, store)
    const [events, people] = ['See events', 'See people'].map(asked)
    const dayStart = new Date('2026-04-30T18:30:00Z')
    expect([events, people].map(({ timeRange }) => timeRange?.from)).toEqual([dayStart, dayStart])
    const filters = [{ property: '$country', value: 'IN' }]
    expect(events.propFilters).toMatchObject(filters)
    expect(people.eventFilters).toMatchObject([{ filters }])
  })
})

it("a tile's chart hears that its board is being edited", async () => {
  await openMenu(DashboardTileViewMode.LINE)
  expect(answer.editing).toBe(true)
})

it("says on paper that a tile the page hasn't scrolled near holds nothing yet", () => {
  watchScreen()
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  render(
    <Provider store={createStore()}>
      <DashboardTileBody tile={trend(DashboardTileViewMode.LINE)} />
    </Provider>,
  )
  const line = screen.getByText('Not loaded yet. Scroll to it, then print again.')
  expect([...line.classList]).toEqual(expect.arrayContaining(['hidden', 'print:block']))
  const chart = line.parentElement?.querySelector('.print\\:hidden')
  expect(chart?.isConnected).toBe(true)

  const [observer] = [...ScreenObserver.watching]
  observer.report(true)
  expect(line.isConnected).toBe(false)
  expect([chart?.isConnected, chart?.classList.contains('print:hidden')]).toEqual([true, false])
})

describe('Test this in the menu of a tile', () => {
  const inOrg = (role: OrgRole) => {
    const store = createStore()
    store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1' }))
    return store
  }
  const openMenuOf = async (
    more: Parameters<typeof signups>[1] = {},
    { role = OrgRole.MEMBER, ...board }: { role?: OrgRole } & Partial<ComponentProps<typeof DashboardTileBody>> = {},
  ) => {
    render(
      <Provider store={inOrg(role)}>
        <DashboardTileBody tile={signups(DashboardTileViewMode.LINE, more)} onEdit={() => {}} {...board} />
      </Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
    await screen.findByRole('menu')
  }

  it("opens the sentence of a new idea with the tile's event in it, as the board filters it", async () => {
    await openMenuOf({}, { globalFilters: [from('IN')] })
    expect(items().slice(0, 4)).toEqual(['Open in Insights', 'See events', 'See people', 'Test this'])

    const link = screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'Test this' })
    const { pathname, search, hash } = new URL(link.href)

    expect(pathname + search).toBe('/p/p1/ideas')
    expect(readGivenEvent(hash)).toMatchObject({
      kind: 'signup',
      filters: [{ property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }],
    })
    fireEvent.click(link)
    expect(trackFeature.mock.calls).toEqual([[{ featureId: 'dashboard.test_event', featureName: 'Test an event' }]])
  })

  it.each<[string, Parameters<typeof openMenuOf>]>([
    ['for a tile of several events', [{ events: [{ event: { kind: 'signup' } }, { event: { kind: 'login' } }] }]],
    ['for a viewer, who can write none', [{}, { role: OrgRole.VIEWER }]],
    ['while the board is edited', [{}, { editing: true, onDuplicate: () => {} }]],
  ])('is not there %s', async (_, args) => {
    await openMenuOf(...args)
    expect(items()).toContain('Open in Insights')
    expect(items()).not.toContain('Test this')
  })
})

// A touch screen has no hover to show them, and paper no use for them.
it("a tile's buttons show on a touch screen, and never print", () => {
  render(
    <Provider store={createStore()}>
      <DashboardTileBody tile={signups(DashboardTileViewMode.LINE)} />
    </Provider>,
  )
  const button = (name: string) => screen.getByRole('button', { name })
  for (const name of ['Tile menu', 'Share chart']) {
    expect([...button(name).classList]).toEqual(
      expect.arrayContaining(['any-pointer-coarse:opacity-100', 'print:hidden']),
    )
  }
  // Only the menu fits beside a narrow tile's title. The width is the tile's own, so the tile is the container.
  expect([...button('Share chart').classList]).toContain('any-pointer-coarse:@max-[11rem]:hidden')
  expect(button('Share chart').closest('[class*="@container"]')).toBe(button('Share chart').parentElement)
})

const loaded = { from: new Date(2026, 11, 20, 9), to: new Date(2026, 11, 21, 9), label: 'Last 24 hours' }

// The board's range was resolved when it loaded, so a tile asking again over it would never show the hours since.
it("a tile's Refresh moves the board's range to now, until the board's range changes", async () => {
  const now = { from: new Date(2026, 11, 20, 11), to: new Date(2026, 11, 21, 11), label: 'Last 24 hours' }
  const picked = { from: new Date(2026, 11, 14), to: new Date(2026, 11, 21), label: 'Last 7 days' }
  const store = createStore()
  const body = (range: TimeRange) => (
    <Provider store={store}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        globalTimeRange={range}
        storedAnswers={{ refreshes: 0, report: vi.fn(), refreshed: () => ({ range: now, granularity: undefined }) }}
      />
    </Provider>
  )
  const { rerender } = render(body(loaded))
  expect(answer.timeRange).toBe(loaded)

  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh this tile' }))
  expect(answer.timeRange).toBe(now)

  rerender(body(picked))
  expect(answer.timeRange).toBe(picked)
})

// A default saved since the board loaded can be a month, which hourly buckets can't cover.
it("a tile's Refresh takes the buckets the board's would, until the board's change", async () => {
  const month = { from: new Date(2026, 10, 21), to: new Date(2026, 11, 21), label: 'Last 30 days' }
  const store = createStore()
  const body = (granularity: Granularity) => (
    <Provider store={store}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        globalTimeRange={loaded}
        globalGranularity={granularity}
        storedAnswers={{
          refreshes: 0,
          report: vi.fn(),
          refreshed: () => ({ range: month, granularity: Granularity.DAY }),
        }}
      />
    </Provider>
  )
  const { rerender } = render(body(Granularity.HOUR))
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh this tile' }))
  expect([answer.timeRange, answer.granularity]).toEqual([month, Granularity.DAY])

  rerender(body(Granularity.MINUTE))
  expect([answer.timeRange, answer.granularity]).toEqual([loaded, Granularity.MINUTE])
})

it('names, and opens in Insights, the chart on screen while the next one loads', async () => {
  const month = { from: new Date(2026, 10, 21), to: new Date(2026, 11, 21), label: 'Last 30 days' }
  answer.shown = { range: loaded, granularity: Granularity.HOUR, filters: [] }
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={signups(DashboardTileViewMode.LINE)}
        globalTimeRange={loaded}
        globalGranularity={Granularity.HOUR}
        globalFilters={[from('FR')]}
        storedAnswers={{
          refreshes: 0,
          report: vi.fn(),
          refreshed: () => ({ range: month, granularity: Granularity.DAY }),
        }}
      />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh this tile' }))
  expect(answer.timeRange).toBe(month)

  expect(answer.shareMeta).toBe(fmtDateRange(loaded))
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  const href = (await screen.findByRole('menuitem', { name: 'Open in Insights' })).getAttribute('href') ?? ''
  expect(new URLSearchParams(href.split('?')[1]).get(TIME_FROM_PARAM)).toBe(String(loaded.from.getTime()))
})

// The address has the dates without their name, and without the limit Insights would fit one to the days so far.
it('opens a funnel over time in Insights with the limit its month has on the board', async () => {
  const tile = signups(DashboardTileViewMode.BAR_GROUPED, {
    insightType: InsightType.FUNNEL,
    includePoints: true,
    events: ['signup', 'purchase'].map(kind => ({ event: { kind } })),
  })
  const month = { from: new Date(2026, 11, 1), to: new Date(2026, 11, 5, 9), label: 'This month' }
  render(
    <Provider store={createStore()}>
      <DashboardTileBody tile={tile} globalTimeRange={month} globalGranularity={Granularity.DAY} />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  const href = (await screen.findByRole('menuitem', { name: 'Open in Insights' })).getAttribute('href') ?? ''
  const { includePoints, conversionWindow } = readFilterQueryParams(href.slice(href.indexOf('?')))
  expect([includePoints, conversionWindow?.seconds]).toEqual([true, 604_800n])
})

it("a viewer's menu has no Edit tile, and a chart Insights can't draw has no link", async () => {
  render(
    <Provider store={createStore()}>
      <DashboardTileBody
        tile={trend(DashboardTileViewMode.LINE)}
        storedAnswers={{
          refreshes: 0,
          report: vi.fn(),
          refreshed: () => ({ range: undefined, granularity: undefined }),
        }}
      />
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
  await screen.findByRole('menu')
  expect(items()).toEqual(['Refresh this tile', 'Copy tile', 'Hide notes'])
})

describe("a tile the server can't read", () => {
  const unreadable = create(DashboardTileSchema, {
    id: 't1',
    displayName: 'Orders',
    description: 'By month',
    viewMode: DashboardTileViewMode.LINE,
    content: { case: 'unreadable', value: {} },
  })
  const mount = (board: Partial<ComponentProps<typeof DashboardTileBody>>) => {
    const store = createStore()
    store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role: OrgRole.MEMBER }))
    return render(
      <Provider store={store}>
        <DashboardTileBody tile={unreadable} {...board} />
      </Provider>,
    )
  }
  const menuItems = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
    await screen.findByRole('menu')
    return items()
  }

  it('says so under its name, with nothing to share, run again or open', () => {
    mount({
      storedAnswers: {
        refreshes: 0,
        report: vi.fn(),
        refreshed: () => ({ range: undefined, granularity: undefined }),
      },
    })
    expect(screen.getByRole('heading', { name: 'Orders' })).toBeTruthy()
    expect(screen.getByText('By month')).toBeTruthy()
    expect(screen.getByText("This chart can't be shown right now. It's still saved.")).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('can be edited', async () => {
    const onEdit = vi.fn()
    mount({ onEdit })
    expect(await menuItems()).toEqual(['Edit tile'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit tile' }))
    expect(onEdit).toHaveBeenCalledWith('t1')
  })

  it('takes another name and description, and has Delete, but no copy', async () => {
    const onRemove = vi.fn()
    const { container } = mount({ editing: true, onPatch: () => {}, onDuplicate: () => {}, onRemove })
    const fields = [...container.querySelectorAll('[contenteditable="true"]')]
    expect(fields.map(field => field.textContent)).toEqual(['Orders', 'By month'])
    expect(await menuItems()).toEqual(['Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onRemove).toHaveBeenCalledWith('t1')
  })
})
