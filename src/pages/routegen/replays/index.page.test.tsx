import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  GetRecordingStatusResponseSchema,
  ListRecordingsResponseSchema,
  type RecordingSummarySchema,
  UnavailableReason,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { ActivityEventSchema, GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { ListResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { GetResponseSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { jwtFor } from '@/test/jwt'
import { showEverything } from '@/test/on-screen'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const rpc = vi.hoisted(() => ({
  listRecordings: vi.fn(),
  getRecordingStatus: vi.fn(),
  getEventExplorer: vi.fn(),
  get: vi.fn(),
  getByExternalId: vi.fn(),
  list: vi.fn(),
  getPropertyValues: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const rpcAtom = atom(rpc)
  return {
    recordingsRPCAtom: rpcAtom,
    activityRPCAtom: rpcAtom,
    profilesRPCAtom: rpcAtom,
    goalsRPCAtom: rpcAtom,
    insightsRPCAtom: rpcAtom,
  }
})

const Replays = (await import('./index.page')).default
const { watchedAtom } = await import('./watched.atoms')

const start = Date.UTC(2026, 8, 1, 10)
const replay = (sessionId: string, more: MessageInitShape<typeof RecordingSummarySchema> = {}) => ({
  sessionId,
  distinctId: 'ana@example.com',
  startTime: timestampFromMs(start),
  endTime: timestampFromMs(start + 95_000),
  pageCount: 3,
  firstPageUrl: `https://shop.example/${sessionId}?sort=price`,
  ...more,
})
const answer = (recordings: ReturnType<typeof replay>[], nextPageToken = '') =>
  create(ListRecordingsResponseSchema, { recordings, nextPageToken })

let store: ReturnType<typeof createStore>
const page = () => (
  <Provider store={store}>
    <Replays />
  </Provider>
)
const setProject = (enabled: boolean) =>
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', recording: { enabled } }))
const setStatus = (status: MessageInitShape<typeof GetRecordingStatusResponseSchema>) =>
  rpc.getRecordingStatus.mockResolvedValue(create(GetRecordingStatusResponseSchema, status))
const open = async (search = '') => {
  window.history.replaceState(null, '', `/p/p1/replays${search}`)
  let view!: ReturnType<typeof render>
  await act(async () => void (view = render(page())))
  return view
}
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const linkTo = (path: string) => screen.getByText(path).closest('a')!.getAttribute('href')
const asked = () => rpc.listRecordings.mock.lastCall![0]
// What the visitor did, by when, in ms from the start.
const did = (...happened: [kind: string, at: number, autoProperties?: Record<string, string>][]) =>
  rpc.getEventExplorer.mockImplementation(async ({ events: wanted }: { events?: { kind: string }[] }) =>
    create(GetEventExplorerResponseSchema, {
      events: happened
        .filter(([kind]) => !wanted || wanted.some(each => each.kind === kind))
        .map(([kind, at, autoProperties]) => {
          const occurTime = timestampFromMs(start + at)
          const passive = autoProperties?.$passive === 'true'
          return create(ActivityEventSchema, { eventId: `${kind} ${at}`, kind, occurTime, autoProperties, passive })
        }),
    }),
  )

beforeEach(() => {
  showEverything()
  store = createStore()
  setProject(true)
  rpc.listRecordings.mockReset().mockResolvedValue(answer([]))
  rpc.getRecordingStatus.mockReset()
  setStatus({ available: true })
  rpc.getEventExplorer.mockReset()
  did()
  rpc.get.mockReset().mockResolvedValue(create(GetResponseSchema, {}))
  rpc.getByExternalId.mockReset().mockResolvedValue({})
  rpc.list.mockReset().mockResolvedValue(create(ListResponseSchema, {}))
  rpc.getPropertyValues.mockReset().mockResolvedValue({ values: [] })
})

describe('the list of replays', () => {
  it('leads from a visit to its replay and to its person', async () => {
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1', { rageClickCount: 4 })]))
    await open()
    expect(linkTo('/s1?sort=price')).toBe('/p/p1/replays/s1')
    expect(linkTo('ana@example.com')).toBe('/p/p1/profiles/ana%40example.com')
    for (const text of ['1m 35s', '3 pages', '4 rage clicks']) expect(screen.getByText(text)).toBeTruthy()
    expect(rpc.getRecordingStatus).not.toHaveBeenCalled()
  })

  // Anyone can send a recording, so its address is only ever text.
  it('never links to the address a recording gives', async () => {
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1', { firstPageUrl: 'javascript:alert(1)' })]))
    await open()
    expect(screen.getByText('javascript:alert(1)')).toBeTruthy()
    for (const link of document.querySelectorAll('a')) expect(link.getAttribute('href')).toMatch(/^\//)
  })

  it('puts the visits of a day under it', async () => {
    const dayBefore = { startTime: timestampFromMs(start - 86_400_000), endTime: timestampFromMs(start - 86_000_000) }
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1'), replay('s2'), replay('s3', dayBefore)]))
    const { container } = await open()
    const days = [...container.querySelectorAll('section')].map(day => day.querySelectorAll('li').length)
    expect(days).toEqual([2, 1])
    expect(screen.getByText('Tuesday, September 1')).toBeTruthy()
    expect(screen.getByText('Monday, August 31')).toBeTruthy()
  })

  it('appends the next page, and starts over when the server refuses it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.listRecordings
      .mockResolvedValueOnce(answer([replay('s1')], 'T1'))
      .mockResolvedValueOnce(answer([replay('s2')], 'T2'))
    await open()
    await press('Load more replays')
    expect(asked().pageToken).toBe('T1')
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
    expect(screen.getByText('/s2?sort=price')).toBeTruthy()

    rpc.listRecordings.mockRejectedValueOnce(refusedBecause('INVALID_PAGE_TOKEN'))
    await press('Load more replays')
    await press('Retry')
    expect(asked().pageToken).toBe('')
  })

  it('asks again for the page that failed, and keeps the rows before it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1')], 'T1')).mockRejectedValueOnce(new Error('down'))
    await open()
    await press('Load more replays')
    await press('Retry')
    expect(asked().pageToken).toBe('T1')
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
  })

  it.each([
    ['they fail to load', () => rpc.listRecordings.mockRejectedValueOnce(new Error('down'))],
    ["it can't tell why", () => rpc.getRecordingStatus.mockRejectedValueOnce(new Error('down'))],
  ])("doesn't say there are none when %s, and asks again", async (_, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fail()
    await open()
    expect(screen.queryByText(/No replays yet/)).toBeNull()
    await press('Retry')
    expect(screen.getByText(/No replays yet/)).toBeTruthy()
  })

  it.each([
    [{ reason: UnavailableReason.NO_STORAGE }, true, '', 'Replays need file storage, and this server has none.'],
    [{ reason: UnavailableReason.ORG_NOT_ENABLED }, true, '', "Replays aren't turned on for this organization."],
    [{ available: true }, false, '', 'Replays are off for this project.'],
    [{ available: true }, true, '', "No replays yet. A visit shows up here a few minutes after it's recorded."],
    [{ available: true }, false, '?rage=1', 'No replays match these filters'],
  ])('says why there are none: %o, on %s, at "%s"', async (status, enabled, search, words) => {
    setStatus(status)
    setProject(enabled)
    await open(search)
    expect(screen.getByText(words)).toBeTruthy()
  })

  it('says that the only ones are of bots, and shows them', async () => {
    setStatus({ available: true, projectFlaggedRecordingCount: 2 })
    await open()
    expect(screen.getByText('No replays of real visitors yet.')).toBeTruthy()
    expect(asked().filter.includeBots).toBe(false)
    await press('Include bots')
    expect(asked().filter.includeBots).toBe(true)
    expect(screen.queryByText('No replays of real visitors yet.')).toBeNull()
  })

  it("doesn't say there are none before it has asked", () => {
    expect(renderToString(page())).not.toContain('No replays yet')
  })

  it("doesn't say there are none before it knows why", async () => {
    let land = (_: unknown) => {}
    rpc.getRecordingStatus.mockReturnValue(new Promise(resolve => (land = resolve)))
    await open()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText(/No replays yet/)).toBeNull()
    await act(async () => land(create(GetRecordingStatusResponseSchema, { reason: UnavailableReason.NO_STORAGE })))
    expect(screen.getByText(/this server has none/)).toBeTruthy()
  })

  it('has all its text marked', async () => {
    speakTestLanguage()
    did(['page_view', 0, { $browser: 'Chrome', $os: 'macOS', $country: 'IN' }], ['rage_click', 4000])
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1', { rageClickCount: 1, deadClickCount: 2 })], 'T1'))
    await open('?min=60&page=/s1&user=ana')
    expect(screen.getByText(wide('Load more replays'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})

describe('what a row says of a visit', () => {
  const visitor = { id: 'p-ana', externalId: 'ana@example.com', properties: { name: 'Ana Souza' } }
  const made = { $browser: 'Chrome', $os: 'Android', $city: 'Pune', $country: 'IN', $referrerDomain: 'search.example' }

  beforeEach(() => void rpc.listRecordings.mockImplementation(async () => answer([replay('s1')])))

  it('is who it was, where they were and how they came', async () => {
    rpc.get.mockResolvedValue(create(GetResponseSchema, { profile: visitor }))
    // A server sent the first one, and they weren't where it is.
    did(['plan_renewed', -500, { $passive: 'true', $city: 'Dublin' }], ['page_view', 0, made])
    const { container } = await open()
    expect(linkTo('Ana Souza')).toBe('/p/p1/profiles/ana%40example.com')
    for (const text of ['ana@example.com', 'Pune', 'Chrome · Android']) expect(screen.getByText(text)).toBeTruthy()
    expect(container.querySelector('[data-slot=skeleton]')).toBeNull()
  })

  it('waits until it is near the screen', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    const { container } = await open()
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
    expect(container.querySelector('li [data-slot=skeleton]')).toBeTruthy()
    expect(rpc.get).not.toHaveBeenCalled()
    expect(rpc.getEventExplorer).not.toHaveBeenCalled()
  })

  it('goes without what fails to load, until the list is refreshed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    did(['page_view', 0, made])
    rpc.get.mockRejectedValueOnce(new Error('down')).mockResolvedValue(create(GetResponseSchema, { profile: visitor }))
    rpc.getEventExplorer.mockRejectedValueOnce(new Error('down'))
    const { container } = await open()
    expect(linkTo('ana@example.com')).toBe('/p/p1/profiles/ana%40example.com')
    expect(screen.queryByText('Pune')).toBeNull()
    expect(container.querySelector('[data-slot=skeleton]')).toBeNull()
    await press('Refresh replays')
    expect(await screen.findByText('Ana Souza')).toBeTruthy()
    expect(await screen.findByText('Pune')).toBeTruthy()
  })

  it('names the goals it reached', async () => {
    const goals = ['Order', 'Sign up'].map((displayName, i) => ({
      id: `g${i}`,
      etag: '1',
      displayName,
      event: { kind: ['purchase', 'signup'][i] },
    }))
    rpc.list.mockResolvedValue(create(ListResponseSchema, { goals }))
    did(['page_view', 0], ['purchase', 60_000])
    await open()
    expect(await screen.findByText('Order')).toBeTruthy()
    expect(screen.queryByText('Sign up')).toBeNull()
  })

  it('leads to the moment that is pointed at, and to a mark near it', async () => {
    did(['page_view', 0], ['purchase', 60_000])
    const { container } = await open()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20))
    const strip = container.querySelector('li [aria-hidden][data-slot=tooltip-trigger]')!
    const pointedAt = (clientX: number) => {
      fireEvent.pointerMove(strip, { clientX })
      return linkTo('/s1?sort=price')
    }
    expect(pointedAt(20)).toBe('/p/p1/replays/s1?t=19')
    expect(pointedAt(60)).toBe('/p/p1/replays/s1?t=60')
    // React takes a pointer's leaving from what it goes over to.
    fireEvent.pointerOut(strip, { relatedTarget: document.body })
    expect(linkTo('/s1?sort=price')).toBe('/p/p1/replays/s1')
  })

  it('is how far it was watched', async () => {
    store.set(jwtAtom, jwtFor('c1'))
    store.set(watchedAtom, 's1', 19_000)
    const { container } = await open()
    await waitFor(() => expect(container.querySelector<HTMLElement>('li .bg-primary')?.style.width).toBe('20%'))
  })
})

describe('its filters', () => {
  it('are those of the address', async () => {
    await open('?rage=1&min=60&page=/pricing&user=ana&tf=1000&tt=2000')
    expect(asked().filter).toEqual({
      timeRange: { from: timestampFromMs(1000), to: timestampFromMs(2000) },
      rageClicked: true,
      deadClicked: false,
      minDuration: { seconds: 60n },
      pageContains: '/pricing',
      distinctId: 'ana',
      includeBots: false,
    })
  })

  it('go into the address and the question, and leave both', async () => {
    await open('?utm=kept')
    await press('Dead clicks')
    expect(window.location.search).toBe('?utm=kept&dead=1')
    expect(asked().filter).toMatchObject({ rageClicked: false, deadClicked: true })
    await press('Clear filters')
    expect(window.location.search).toBe('?utm=kept')
    expect(asked().filter.deadClicked).toBe(false)
  })

  it('come from a menu that offers those not set yet, and go with their chip', async () => {
    await open('?user=ana')
    await press('Filter')
    expect(screen.queryByRole('button', { name: 'User ID' })).toBeNull()
    await press('Duration')
    await press('≥ 2 minutes')
    expect(asked().filter).toMatchObject({ minDuration: { seconds: 120n }, distinctId: 'ana' })
    await act(async () => void fireEvent.click(screen.getAllByRole('button', { name: 'Remove filter' })[0]))
    expect(asked().filter).toMatchObject({ minDuration: undefined, distinctId: 'ana' })
  })

  it('keep the rows up until the answer to them is in', async () => {
    rpc.listRecordings.mockResolvedValueOnce(answer([replay('s1')]))
    await open()
    expect(screen.getByText('1 replay').className).not.toContain('invisible')
    let land = (_: unknown) => {}
    rpc.listRecordings.mockReturnValueOnce(new Promise(resolve => (land = resolve)))
    await press('Rage clicks')
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
    // Their count holds its room, unseen.
    expect(screen.getByText('1 replay').className).toContain('invisible')
    await act(async () => land(answer([])))
    expect(screen.queryByText('/s1?sort=price')).toBeNull()
    expect(screen.getByText('No replays match these filters')).toBeTruthy()
  })
})
