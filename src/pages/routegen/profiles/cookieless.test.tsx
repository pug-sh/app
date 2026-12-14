import { clone, create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, type RenderResult, render, screen, waitFor } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { readTimeGranularityQueryParams, writePropFiltersParam } from '@/hooks/use-filter-query-params'
import { autoGranularity, resolveTileGranularity } from '@/lib/granularity'
import { resolveNavEvent } from '../overview/traffic-queries'
import { readTrafficStat } from '../overview/url-state'

const { list, getFilterSchema, query } = vi.hoisted(() => ({
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  query: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema, query }) }
})

// The real timezone atom reads the real activeProjectAtom, not the one mocked here, so it needs its
// own mock. UTC+5:45: no other zone's midnight falls on Kathmandu's, so a count window aligned in the
// browser's zone, whatever the machine's, can't match Overview's by accident.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('Asia/Kathmandu'),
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

const Profiles = (await import('./index.page')).default
const { TrafficStatTile } = await import('../overview/traffic-stat-tile')
const { TrafficStatStrip } = await import('../overview/traffic-stat-strip')

const DOCS = 'https://docs.pug.sh/sdks/web/#cookieless-mode'
const GENERIC = "Profiles appear here once visitors who've accepted tracking send events."
const countLine = (n: string, noun = 'visits') =>
  `${n} ${noun} in the last 30 days, all from visitors who haven't accepted tracking, so none of them have a profile.`

const page = (profiles: string[], nextPageToken: string) =>
  (async function* () {
    yield { profiles: profiles.map(id => create(ProfileSchema, { id })), nextPageToken }
  })()

const schemaWith = (...names: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 10n })) })

// Every request gets one, TRENDS included: a stat tile then simply draws no sparkline.
const sessions = (total: number) => ({ result: { case: 'segmentation', value: { total } } })

// An answer the test releases, so it decides when the answer lands.
const held = <T,>() => {
  let release!: (value: T) => void
  const promise = new Promise<T>(resolve => {
    release = resolve
  })
  return { promise, release }
}

// The page's answers land in microtasks, so it mounts inside an async act rather than RTL's sync one.
const mount = async (ui: ReactElement) => {
  let view!: RenderResult
  await act(async () => {
    view = render(ui)
  })
  return view
}

// Every subtree inserted, and every text replaced, while it runs. A state shown for one commit and
// replaced inside the same act never reaches a screen query; its insertion is recorded here.
const recordInserted = () => {
  const inserted: string[] = []
  const take = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === 'characterData') inserted.push(record.oldValue ?? '')
      for (const node of record.addedNodes) inserted.push(node.textContent ?? '')
    }
  }
  const observer = new MutationObserver(take)
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true })
  return () => {
    take(observer.takeRecords())
    observer.disconnect()
    return inserted
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  list.mockReset()
  query.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(schemaWith('page_view'))
  window.history.replaceState(null, '', '/profiles')
  getDefaultStore().set(includeBotsAtom, false)
})

describe('an empty profiles page', () => {
  beforeEach(() => {
    list.mockImplementation(() => page([], ''))
    query.mockResolvedValue(sessions(2140))
  })

  it("counts the visits from visitors who haven't accepted tracking, and links to their traffic and the docs", async () => {
    await mount(<Profiles />)
    expect(await screen.findByText(countLine('2,140'))).toBeTruthy()
    expect(screen.getByText('No profiles yet')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'How consent works' }).getAttribute('href')).toBe(DOCS)
    expect(screen.getByRole('link', { name: 'See their traffic in Overview' }).getAttribute('href')).toMatch(
      /^\/p\/p1\/overview\?/,
    )
  })

  it('reads one visit in the singular', async () => {
    query.mockResolvedValue(sessions(1))
    await mount(<Profiles />)
    expect(await screen.findByText(countLine('1', 'visit'))).toBeTruthy()
  })

  // The link has to open Overview on a window whose Sessions tile shows this very number, so the test
  // follows it: Overview's own readers parse the link, and its own tile asks for that window.
  // Mutation: pass align = false to useTrafficQuery.
  it('links to Overview on a window whose Sessions tile sends the same request', async () => {
    getFilterSchema.mockResolvedValue(schemaWith('screen_view'))
    const view = await mount(<Profiles />)
    const link = await screen.findByRole('link', { name: 'See their traffic in Overview' })
    const search = new URL(link.getAttribute('href') ?? '', 'http://localhost').search
    const { timeRange, granularity } = readTimeGranularityQueryParams(search)
    const nav = resolveNavEvent(schemaWith('screen_view').events)
    if (!timeRange || !nav) throw new Error('the link carries no window')
    expect(readTrafficStat(search)).toBe('sessions')
    expect(query).toHaveBeenCalledOnce()
    const fromProfiles: QueryRequest = query.mock.calls[0][0]
    view.unmount()
    query.mockClear()

    // Overview's chain for a link without `g` (overview/index.page.tsx, then traffic-analytics-mode.tsx).
    const tileGranularity =
      resolveTileGranularity(granularity ?? Granularity.UNSPECIFIED, timeRange) ?? autoGranularity(timeRange)
    await mount(
      <TrafficStatTile
        statId="sessions"
        nav={nav}
        selected={false}
        onSelect={() => {}}
        range={timeRange}
        granularity={tileGranularity}
        filters={[]}
        compareTo="prior"
      />,
    )
    // The tile also asks for the prior window and a trend; its headline is the segmentation over this window.
    const fromOverview = await waitFor(() => {
      const found = query.mock.calls
        .map(([req]) => req as QueryRequest)
        .find(
          req =>
            req.spec?.insightType === InsightType.SEGMENTATION &&
            req.timeRange?.to?.seconds === fromProfiles.timeRange?.to?.seconds,
        )
      if (!found) throw new Error('the tile has not asked for its headline yet')
      return found
    })
    expect(fromOverview).toEqual(fromProfiles)
  })

  // On a server that knows SESSION_STATS, Overview draws the tile from the stat strip's one request instead, whose
  // total for Sessions is the count a SEGMENTATION of Sessions alone gives: so that request must match this page's
  // in everything else. Mutation: build the strip's window without alignRangeStart.
  it('links to Overview on a window whose stat strip asks for the same count', async () => {
    getFilterSchema.mockResolvedValue(schemaWith('screen_view'))
    const view = await mount(<Profiles />)
    const link = await screen.findByRole('link', { name: 'See their traffic in Overview' })
    const search = new URL(link.getAttribute('href') ?? '', 'http://localhost').search
    const { timeRange, granularity } = readTimeGranularityQueryParams(search)
    const nav = resolveNavEvent(schemaWith('screen_view').events)
    if (!timeRange || !nav) throw new Error('the link carries no window')
    expect(query).toHaveBeenCalledOnce()
    const fromProfiles: QueryRequest = query.mock.calls[0][0]
    view.unmount()
    query.mockClear()

    const tileGranularity =
      resolveTileGranularity(granularity ?? Granularity.UNSPECIFIED, timeRange) ?? autoGranularity(timeRange)
    await mount(
      <TrafficStatStrip
        nav={nav}
        selectedStat="sessions"
        onSelectStat={() => {}}
        range={timeRange}
        granularity={tileGranularity}
        filters={[]}
        compareTo="prior"
      />,
    )
    const stats = await waitFor(() => {
      const found = query.mock.calls
        .map(([req]) => req as QueryRequest)
        .find(req => req.spec?.insightType === InsightType.SESSION_STATS)
      if (!found) throw new Error('the strip has not asked yet')
      return found
    })
    // Read as the question it answers for Sessions: no comparison, and the one metric in place of the list.
    const sessionsAlone = clone(QueryRequestSchema, stats)
    sessionsAlone.comparisonTimeRange = undefined
    const spec = sessionsAlone.spec
    if (!spec?.session) throw new Error('the strip asked about no sessions')
    spec.insightType = InsightType.SEGMENTATION
    spec.session.metric = SessionMetric.SESSIONS
    spec.session.metrics = []
    expect(sessionsAlone).toEqual(fromProfiles)
  })

  // Mutation 1: read settled as `!loading` alone. Mutation 2: draw the generic state while `schema` is null.
  it('holds the spinner until the schema and the count land, and never shows the generic line', async () => {
    const schema = held<GetFilterSchemaResponse>()
    const count = held<ReturnType<typeof sessions>>()
    getFilterSchema.mockImplementation(() => schema.promise)
    query.mockImplementation(() => count.promise)
    const stop = recordInserted()
    await mount(<Profiles />)
    await screen.findByText(/^Updated/) // the list has answered; the schema hasn't
    expect(query).not.toHaveBeenCalled()
    await act(async () => schema.release(schemaWith('page_view')))
    await waitFor(() => expect(query).toHaveBeenCalledOnce())
    await act(async () => count.release(sessions(2140)))
    await screen.findByText(countLine('2,140'))
    const inserted = stop()
    expect(inserted.some(text => text.includes(countLine('2,140')))).toBe(true) // the recorder sees inserts
    expect(inserted.some(text => text.includes(GENERIC))).toBe(false)
  })

  // Mutation: keep the empty state mounted through a refresh (the page's first arm becomes
  // `loading && profiles.length === 0 && !lastUpdated`).
  it('asks for the count again on refresh', async () => {
    query.mockResolvedValueOnce(sessions(5)).mockResolvedValueOnce(sessions(7))
    await mount(<Profiles />)
    await screen.findByText(countLine('5'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh profiles' }))
    expect(await screen.findByText(countLine('7'))).toBeTruthy()
    expect(query).toHaveBeenCalledTimes(2)
  })

  // A project opened before its first page view arrived. The count needs the schema's navigation event,
  // so Refresh has to read the schema again, and hold the spinner while it does rather than redraw the
  // generic line from the old one. Mutation 1: handleRefresh calls fetchProfilesPage() alone. Mutation 2:
  // the schema effect no longer clears the schema before reading it again.
  it('reads the event schema again on refresh, so a project whose first page view came since gets its count', async () => {
    getFilterSchema.mockResolvedValueOnce(schemaWith('signup'))
    const schemaAgain = held<GetFilterSchemaResponse>()
    getFilterSchema.mockImplementationOnce(() => schemaAgain.promise)
    await mount(<Profiles />)
    await screen.findByText(GENERIC)
    expect(query).not.toHaveBeenCalled()

    const stop = recordInserted()
    const refresh = screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh profiles' })
    fireEvent.click(refresh)
    expect(refresh.disabled).toBe(true)
    await waitFor(() => expect(refresh.disabled).toBe(false)) // the list has answered; the schema hasn't
    await act(async () => schemaAgain.release(schemaWith('page_view')))
    expect(await screen.findByText(countLine('2,140'))).toBeTruthy()
    const inserted = stop()
    expect(inserted.some(text => text.includes(countLine('2,140')))).toBe(true) // the recorder sees inserts
    expect(inserted.some(text => text.includes(GENERIC))).toBe(false)
  })

  // Mutation: the Retry under "Failed to load profiles" calls fetchProfilesPage() alone.
  it('reads the event schema again on Retry, after it failed to load with the list', async () => {
    list.mockImplementationOnce(() => {
      throw new ConnectError('down', Code.Unavailable)
    })
    getFilterSchema.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await mount(<Profiles />)
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(countLine('2,140'))).toBeTruthy()
  })

  // Mutation: filtered={propFilters.length > 0 || includeBots}
  it('still counts with bots included, since the toggle is not a filter', async () => {
    getDefaultStore().set(includeBotsAtom, true)
    await mount(<Profiles />)
    expect(await screen.findByText(countLine('2,140'))).toBeTruthy()
  })

  it('says no profile matches the filters, and asks for no count', async () => {
    writePropFiltersParam([
      {
        property: '$country',
        source: PropertySource.AUTO,
        operator: FilterOperator.EQUALS,
        kind: 'single',
        value: 'IN',
      },
    ])
    await mount(<Profiles />)
    expect(await screen.findByText('No profiles match these filters')).toBeTruthy()
    expect(screen.queryByText('No profiles yet')).toBeNull()
    expect(query).not.toHaveBeenCalled()
  })
})

describe('the generic empty state', () => {
  beforeEach(() => {
    list.mockImplementation(() => page([], ''))
  })

  const expectGeneric = async () => {
    expect(await screen.findByText(GENERIC)).toBeTruthy()
    expect(screen.getByText('No profiles yet')).toBeTruthy()
  }

  it('shows when no visit landed in the window', async () => {
    query.mockResolvedValue(sessions(0))
    await mount(<Profiles />)
    await expectGeneric()
    expect(query).toHaveBeenCalledOnce()
  })

  it('shows, without asking, when the project sends no navigation event', async () => {
    getFilterSchema.mockResolvedValue(schemaWith('signup'))
    await mount(<Profiles />)
    await expectGeneric()
    expect(query).not.toHaveBeenCalled()
  })

  it('shows, without a toast, when the count fails', async () => {
    const toastError = vi.spyOn(toast, 'error')
    query.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount(<Profiles />)
    await expectGeneric()
    expect(query).toHaveBeenCalledOnce()
    expect(toastError).not.toHaveBeenCalled()
  })

  // Mutation: test `!schema` before `schemaFailed`.
  it('shows, without asking, when the event schema fails to load', async () => {
    getFilterSchema.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount(<Profiles />)
    await expectGeneric()
    expect(query).not.toHaveBeenCalled()
  })
})

describe('a page with profiles', () => {
  // A number here would mostly count people who did accept: under the SDK's consent-first setup, each
  // one's visit before clicking Accept is cookieless too. So the note has none, and asks for none.
  it("notes that visitors who haven't accepted tracking get no profile, and asks for no count", async () => {
    list.mockImplementation(() => page(['anon-a'], ''))
    await mount(<Profiles />)
    expect(await screen.findByText("Visitors who haven't accepted tracking don't get a profile.")).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Why?' }).getAttribute('href')).toBe(DOCS)
    expect(query).not.toHaveBeenCalled()
  })
})
