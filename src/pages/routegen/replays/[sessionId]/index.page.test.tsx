import { create } from '@bufbuild/protobuf'
import { timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  GetRecordingResponseSchema,
  type ListRecordingsRequest,
  ListRecordingsResponseSchema,
  type RecordingSummary,
  RecordingSummarySchema,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import {
  ActivityEventSchema,
  EventExplorerSortDirection,
  type GetEventExplorerRequest,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { ListResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { GetResponseSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { COMPOSING } from '@/test/composing'
import { jwtFor } from '@/test/jwt'
import { ScreenObserver, showEverything, watchScreen } from '@/test/on-screen'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const rpc = vi.hoisted(() => ({
  getRecording: vi.fn(),
  listRecordings: vi.fn(),
  listRecordingChunks: vi.fn(),
  getEventExplorer: vi.fn(),
  get: vi.fn(),
  getByExternalId: vi.fn(),
  list: vi.fn(),
}))
const { players, loadEvents, route } = vi.hoisted(() => ({
  players: [] as FakeReplayer[],
  loadEvents: vi.fn(),
  route: { sessionId: '' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const rpcAtom = atom(rpc)
  return { recordingsRPCAtom: rpcAtom, activityRPCAtom: rpcAtom, profilesRPCAtom: rpcAtom, goalsRPCAtom: rpcAtom }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1' }), projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})
vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ ...route }) }))
vi.mock('./load', async importOriginal => ({ ...(await importOriginal<typeof import('./load')>()), loadEvents }))

// Rebuilds nothing.
class FakeReplayer {
  // When the page load began that it can't play.
  static breaksOn: number | undefined
  clock = -1_000_000
  handlers: Record<string, (event?: unknown) => void> = {}
  iframe = Object.assign(document.createElement('iframe'), { width: '1000', height: '500' })
  wrapper = document.createElement('div')
  speedService = { subscribe: vi.fn() }
  timer = {}
  setConfig = vi.fn()
  addEvent = vi.fn()
  play = vi.fn((at: number) => {
    if (this.getMetaData().startTime === FakeReplayer.breaksOn) throw new Error('down')
    this.clock = at
  })
  pause = vi.fn((at = this.clock) => void (this.clock = at))
  destroy = vi.fn(() => this.wrapper.remove())
  constructor(
    public events: { timestamp: number }[],
    public config: Record<string, unknown> & { root: Element },
  ) {
    config.root.append(this.wrapper)
    players.push(this)
  }
  on(name: string, handler: (event?: unknown) => void) {
    this.handlers[name] = handler
  }
  getCurrentTime() {
    return this.clock
  }
  getMetaData() {
    return { startTime: this.events[0].timestamp }
  }
}
vi.mock('@rrweb/replay', () => ({ Replayer: FakeReplayer }))

const ReplayPage = (await import('./index.page')).default
const { listAtom } = await import('../visit.atoms')
const { watchedAtom } = await import('../watched.atoms')

const sessionId = 'aaaaaaaa-0000-4000-8000-000000000001'
const start = Date.UTC(2026, 8, 1, 10)
// Each starts to play just after its first picture.
const FIRST = 1
// What was recorded of each page load, by its stream.
let recorded: Record<string, unknown> = {}
// From one second of the visit to another, and when the visitor did something in it.
const stream = (streamId: string, from: number, to: number, ...active: number[]) => {
  const at = (second: number) => start + second * 1000
  const moves = active.map(second => ({ type: 3, timestamp: at(second), data: { source: 1 } }))
  recorded[streamId] ??= [{ type: 4, timestamp: at(from) }, { type: 2, timestamp: at(from) }, ...moves]
  return {
    streamId,
    pageUrl: `https://shop.example/${streamId}`,
    startTime: timestampFromMs(at(from)),
    endTime: timestampFromMs(at(to)),
  }
}
// The page loads that were asked for, in their order.
const asked = () => rpc.listRecordingChunks.mock.calls.map(([{ streamId }]) => streamId)

let store: ReturnType<typeof createStore>
const page = () => (
  <Provider store={store}>
    <ReplayPage />
  </Provider>
)
const open = async (...streams: ReturnType<typeof stream>[]) => {
  rpc.getRecording.mockResolvedValue(create(GetRecordingResponseSchema, { streams }))
  let view!: ReturnType<typeof render>
  await act(async () => void (view = render(page())))
  return view
}
const played = async (count = 1) => {
  await waitFor(() => expect(players[count - 1]?.play).toHaveBeenCalled())
  return players[count - 1]
}
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Position in the replay' })
const aWhile = () => act(() => new Promise(resolve => setTimeout(resolve, 50)))
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
// What the person did, by when, in ms from the start.
const did = (...happened: [kind: string, at: number, autoProperties?: Record<string, string>][]) => {
  const events = happened.map(([kind, at, autoProperties]) => {
    const occurTime = timestampFromMs(start + at)
    const passive = autoProperties?.$passive === 'true'
    return create(ActivityEventSchema, { eventId: `${kind} ${at}`, kind, occurTime, autoProperties, passive })
  })
  rpc.getEventExplorer.mockImplementation(async ({ events: wanted, sortDirection }: GetEventExplorerRequest) => {
    const found = events.filter(({ kind }) => !wanted || wanted.some(each => each.kind === kind))
    if (sortDirection !== EventExplorerSortDirection.ASCENDING) found.reverse()
    return create(GetEventExplorerResponseSchema, { events: found })
  })
}
const hasGoals = (...goals: [displayName: string, kind: string][]) =>
  rpc.list.mockResolvedValue(
    create(ListResponseSchema, {
      goals: goals.map(([displayName, kind], i) => ({ id: `g${i}`, etag: '1', displayName, event: { kind } })),
    }),
  )
const rows = () => screen.queryAllByRole('listitem').map(row => row.textContent)
const other = { sessionId: 'bbbbbbbb-0000-4000-8000-000000000002', distinctId: 'someone-else' }
const has = (...recordings: Pick<RecordingSummary, 'sessionId' | 'distinctId'>[]) =>
  rpc.listRecordings.mockImplementation(async ({ filter }: ListRecordingsRequest) => {
    const { distinctId } = filter ?? {}
    const found = recordings.filter(replay => !distinctId || replay.distinctId === distinctId)
    return create(ListRecordingsResponseSchema, { recordings: found })
  })

beforeEach(() => {
  route.sessionId = sessionId
  window.history.replaceState(null, '', `/p/p1/replays/${sessionId}`)
  store = createStore()
  FakeReplayer.breaksOn = undefined
  players.length = 0
  rpc.getRecording.mockReset()
  recorded = {}
  rpc.listRecordingChunks.mockReset().mockImplementation(async ({ streamId }) => recorded[streamId])
  rpc.getEventExplorer.mockReset()
  did()
  rpc.get.mockReset().mockResolvedValue(create(GetResponseSchema, {}))
  rpc.getByExternalId.mockReset().mockResolvedValue({})
  rpc.list.mockReset()
  hasGoals()
  rpc.listRecordings.mockReset()
  has(other, { sessionId, distinctId: 'ana@example.com' })
  loadEvents.mockReset().mockImplementation(fetchPage => fetchPage('next'))
})

describe('a replay', () => {
  it('plays as soon as it is loaded, from the start', async () => {
    await open(stream('a', 0, 10))
    expect((await played()).play.mock.calls).toEqual([[FIRST]])
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
    expect(rpc.listRecordingChunks.mock.lastCall![0]).toEqual({ sessionId, streamId: 'a', pageToken: 'next' })
  })

  it('moves its slider as it plays, along the whole visit', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    first.clock = 3000
    await waitFor(() => expect(slider().value).toBe('3000'))
    expect(slider().max).toBe('30000')
    // rrweb's clock runs on for a moment before it says that it has finished.
    first.clock = 10_040
    await aWhile()
    expect(slider().value).toBe('3000')
    await act(async () => first.handlers.finish())
    const second = await played(2)
    second.clock = 5000
    await waitFor(() => expect(slider().value).toBe('25000'))
  })

  it('waits while its tab is hidden, and goes on from there', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const turn = (to: boolean) =>
      act(async () => {
        hidden.mockReturnValue(to)
        document.dispatchEvent(new Event('visibilitychange'))
      })
    await open(stream('a', 0, 10))
    await waitFor(() => expect(players).toHaveLength(1))
    const [player] = players
    expect(player.play).not.toHaveBeenCalled()
    await turn(false)
    expect(player.play).toHaveBeenLastCalledWith(FIRST)

    player.clock = 3000
    await turn(true)
    expect(player.pause).toHaveBeenLastCalledWith()
    await turn(false)
    expect(player.play).toHaveBeenLastCalledWith(3000)
  })

  // The recorded page comes from anyone. Drawing its canvases would let its scripts run.
  it('rebuilds the page without its scripts and out of reach, with its warnings off', async () => {
    await open(stream('a', 0, 10))
    const { config, wrapper } = await played()
    expect(wrapper.parentElement!.inert).toBe(true)
    expect(config).not.toHaveProperty('UNSAFE_replayCanvas')
    expect(config).toMatchObject({ showWarning: false, triggerFocus: false })
  })

  it('finds whose it is among the replays that start in the same millisecond', async () => {
    await open(stream('a', 0, 10))
    const link = await screen.findByText('ana@example.com')
    expect(link.getAttribute('href')).toMatch(/\/profiles\/ana%40example\.com$/)
    const timeRange = { from: timestampFromMs(start), to: timestampFromMs(start + 1) }
    expect(rpc.listRecordings.mock.calls[0][0].filter).toEqual({ timeRange, includeBots: true })
    for (const { pathname, origin } of document.links) expect(`${origin}${pathname}`).toContain(location.origin)
  })

  it('names the person, and leads to them and to the session', async () => {
    const profile = { id: 'p-ana', externalId: 'ana@example.com', properties: { name: 'Ana Souza' } }
    rpc.get.mockResolvedValue(create(GetResponseSchema, { profile }))
    await open(stream('a', 0, 10))
    const name = await screen.findByRole<HTMLAnchorElement>('link', { name: 'Ana Souza' })
    expect(name.pathname).toBe('/p/p1/profiles/ana%40example.com')
    expect(screen.getByText('ana@example.com')).toBeTruthy()
    const session = screen.getByRole<HTMLAnchorElement>('link', { name: 'aaaaaaaa' })
    expect(session.pathname).toBe(`/p/p1/profiles/ana%40example.com/sessions/${sessionId}/journey`)
  })

  it('goes by their id when nobody can say their name', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.get.mockRejectedValue(new Error('down'))
    await open(stream('a', 0, 10))
    expect(await screen.findByRole('link', { name: 'ana@example.com' })).toBeTruthy()
    expect((await played()).play).toHaveBeenCalled()
  })

  it('goes by what it is when nobody can say whose it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.listRecordings.mockRejectedValue(new Error('down'))
    const { container } = await open(stream('a', 0, 10))
    expect(await screen.findByRole('heading', { name: 'Replay' })).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    await waitFor(() => expect(container.querySelector('[data-slot=skeleton]')).toBeNull())
  })

  it('says what it was made with and where, as the first thing they did has it', async () => {
    const phone = { $browser: 'Chrome', $browserVersion: '142', $os: 'Android', $osVersion: '16', $device: 'Pixel 8' }
    did(
      ['plan_renewed', -500, { $passive: 'true', $browser: 'Node' }],
      ['page_view', 0, { ...phone, $city: 'Pune', $country: 'IN' }],
      ['purchase', 6000, { $browser: 'Node' }],
    )
    const { container } = await open(stream('a', 0, 10))
    await played()
    for (const text of ['Chrome 142', 'Android 16', 'Pixel 8', 'Pune']) expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText('Node')).toBeNull()
    await waitFor(() => expect(container.querySelector('[data-slot=skeleton]')).toBeNull())
  })

  it('lasts until the last tab closed, whichever opened last', async () => {
    await open(stream('a', 0, 95), stream('b', 6, 8))
    await played()
    expect(screen.getByText('1m 35s')).toBeTruthy()
    expect(slider().max).toBe('95000')
  })

  it('goes on from each page load to the next, and from the end back to the start', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    await act(async () => first.handlers.finish())
    const second = await played(2)
    expect(first.destroy).toHaveBeenCalled()
    expect(second.play.mock.calls).toEqual([[FIRST]])
    expect(slider().value).toBe(String(20_000 + FIRST))

    await act(async () => second.handlers.finish())
    expect(slider().value).toBe('30000')
    press('Play')
    expect((await played(3)).play).toHaveBeenLastCalledWith(FIRST)
    expect(slider().value).toBe(String(FIRST))
  })

  it('follows the visitor from one tab to another and back', async () => {
    await open(stream('a', 0, 30, 5, 22), stream('b', 10, 20))
    await act(async () => (await played()).handlers.finish())
    await act(async () => (await played(2)).handlers.finish())
    // On from where they did something in it again, and not from its start.
    expect((await played(3)).play.mock.calls).toEqual([[22_000]])
    expect(slider().value).toBe('22000')
    expect(asked()).toEqual(['a', 'b'])
  })

  it('keeps the last picture and the focus while the next page load opens', async () => {
    let land = (_: unknown) => {}
    const [a, b] = [stream('a', 0, 10), stream('b', 20, 30)]
    const late = recorded.b
    recorded.b = new Promise(resolve => (land = resolve))
    await open(a, b)
    const first = await played()
    const pause = screen.getByRole<HTMLButtonElement>('button', { name: 'Pause' })
    pause.focus()
    await act(async () => first.handlers.finish())
    expect(screen.getByRole('status', { name: 'Loading replay' })).toBeTruthy()
    expect(first.wrapper.isConnected).toBe(true)
    expect(pause.disabled || slider().disabled).toBe(false)
    expect(slider().value).toBe('20000')
    await act(async () => land(late))
    await played(2)
    expect(first.wrapper.isConnected).toBe(false)
    expect(document.activeElement).toBe(pause)
  })

  it('loads the next page load ahead, and keeps the one before', async () => {
    await open(...['a', 'b', 'c', 'd'].map((id, i) => stream(id, i * 20, i * 20 + 10)))
    await act(async () => (await played()).handlers.finish())
    await played(2)
    await waitFor(() => expect(asked()).toEqual(['a', 'b', 'c']))
    press('Previous page')
    await played(3)
    expect(asked()).toEqual(['a', 'b', 'c'])
  })

  it('asks for no page load that the slider only passes over, and stops what it no longer needs', async () => {
    recorded.b = new Promise(() => {})
    const { unmount } = await open(...['a', 'b', 'c', 'd', 'e'].map((id, i) => stream(id, i * 20, i * 20 + 10)))
    await played()
    await waitFor(() => expect(asked()).toEqual(['a', 'b']))
    recorded.e = new Promise(() => {})
    fireEvent.change(slider(), { target: { value: 45_000 } })
    await aWhile()
    fireEvent.change(slider(), { target: { value: 65_000 } })
    await played(2)
    await waitFor(() => expect(asked()).toEqual(['a', 'b', 'd', 'e']))
    const stopped = () => rpc.listRecordingChunks.mock.calls.map(([, { signal }]) => signal.aborted)
    expect(stopped()).toEqual([true, true, false, false])
    unmount()
    expect(stopped()).toEqual([true, true, true, true])
  })

  it('keeps a page load that was asked for again before its stopped request had failed', async () => {
    let fail = (_: unknown) => {}
    recorded.b = new Promise((_, reject) => (fail = reject))
    await open(...['a', 'b', 'c', 'd', 'e'].map((id, i) => stream(id, i * 20, i * 20 + 10)))
    await played()
    await waitFor(() => expect(asked()).toEqual(['a', 'b']))
    fireEvent.change(slider(), { target: { value: 85_000 } })
    await played(2)
    delete recorded.b
    stream('b', 20, 30)
    fireEvent.change(slider(), { target: { value: 25_000 } })
    await played(3)
    await act(async () => fail(new Error('stopped')))
    press('Next page')
    await played(4)
    press('Previous page')
    await played(5)
    expect(asked().filter(id => id === 'b')).toHaveLength(2)
  })

  it.each([
    ['it', () => void (recorded.b = [])],
    ['the player', () => void (FakeReplayer.breaksOn = start + 20_000)],
  ])("passes over a page load that %s can't read", async (_, spoil) => {
    spoil()
    await open(stream('a', 0, 10), stream('b', 20, 30), stream('c', 40, 50))
    const first = await played()
    await act(async () => first.handlers.finish())
    await waitFor(() => expect(slider().value).toBe(String(40_000 + FIRST)))
    expect(asked()).toEqual(['a', 'b', 'c'])
    expect(screen.queryByText("This replay can't be played.")).toBeNull()
    // The bar still has the whole visit.
    expect(slider().max).toBe('50000')
  })

  it('ends where the last page load breaks', async () => {
    FakeReplayer.breaksOn = start + 20_000
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await act(async () => (await played()).handlers.finish())
    const again = await played(3)
    expect(again.play.mock.calls).toEqual([[10_000]])
    await act(async () => again.handlers.finish())
    expect(slider().value).toBe('30000')
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
  })

  it.each(['pointerUp', 'pointerCancel'] as const)('waits while the slider is held, until %s', async letGo => {
    await open(stream('a', 0, 10))
    const { play, pause } = await played()
    play.mockClear()
    fireEvent.pointerDown(slider())
    fireEvent.change(slider(), { target: { value: '4000' } })
    expect(pause).toHaveBeenLastCalledWith(4000)
    expect(play).not.toHaveBeenCalled()
    fireEvent[letGo](slider())
    expect(play).toHaveBeenLastCalledWith(4000)
  })

  // The menu that opens takes the pointerup.
  it.each([{ button: 2 }, { ctrlKey: true }])('plays on under a menu opened on the slider by %o', async click => {
    await open(stream('a', 0, 10))
    const { pause } = await played()
    fireEvent.pointerDown(slider(), click)
    expect(pause).not.toHaveBeenCalled()
  })

  it('stays paused when moved while paused', async () => {
    await open(stream('a', 0, 10))
    const { play, pause } = await played()
    press('Pause')
    play.mockClear()
    fireEvent.change(slider(), { target: { value: '7000' } })
    expect(pause).toHaveBeenLastCalledWith(7000)
    expect(play).not.toHaveBeenCalled()
    expect(slider().getAttribute('aria-valuetext')).toBe('0:07 of 0:10')
  })

  it.each([
    ['ArrowRight', 'ArrowLeft'],
    ['ArrowUp', 'ArrowDown'],
  ])('moves its slider by five seconds with %s and %s, and never past an end', async (on, back) => {
    await open(stream('a', 0, 10))
    const { play } = await played()
    const after = (key: string) => {
      fireEvent.keyDown(slider(), { key })
      return play.mock.lastCall![0]
    }
    for (const to of [5000 + FIRST, 10_000, 10_000]) expect(after(on)).toBe(to)
    for (const to of [5000, FIRST, FIRST]) expect(after(back)).toBe(to)
  })

  it('gives back the focus that a recorded dialog takes', async () => {
    await open(stream('a', 0, 10))
    const { wrapper } = await played()
    // A real dialog gets the focus all the same.
    wrapper.parentElement!.inert = false
    const pause = screen.getByRole('button', { name: 'Pause' })
    const recorded = wrapper.appendChild(document.createElement('button'))
    pause.focus()
    await act(async () => recorded.focus())
    expect(document.activeElement).toBe(pause)
  })

  it("says so when it can't be played", async () => {
    recorded.a = []
    await open(stream('a', 0, 10))
    expect(await screen.findByText("This replay can't be played.")).toBeTruthy()
    expect(players).toHaveLength(0)
  })

  it('says so when the player breaks on it', async () => {
    FakeReplayer.breaksOn = start
    await open(stream('a', 0, 10))
    expect(await screen.findByText("This replay can't be played.")).toBeTruthy()
  })

  it('says so when it fails to load, and loads it again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    loadEvents.mockRejectedValueOnce(new Error('down'))
    await open(stream('a', 0, 10))
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    await played()
  })

  it('says why it may be gone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.getRecording.mockRejectedValue(refusedBecause('RECORDING_NOT_FOUND'))
    await act(async () => void render(page()))
    expect(await screen.findByText(/too short, not saved yet, or too old\.$/)).toBeTruthy()
  })

  it('asks for nothing when its link was cut short', async () => {
    route.sessionId = sessionId.slice(0, -4)
    await open(stream('a', 0, 10))
    expect(screen.getByText('Invalid link')).toBeTruthy()
    expect(rpc.getRecording).not.toHaveBeenCalled()
  })

  it("never plays one session under another's address", async () => {
    const { rerender } = await open(stream('a', 0, 10))
    const { destroy } = await played()
    route.sessionId = sessionId.replace('1', '2')
    await act(async () => rerender(page()))
    expect(destroy).toHaveBeenCalled()
  })

  it('has all its text marked', async () => {
    speakTestLanguage()
    has({ sessionId, distinctId: 'ana@example.com' }, { ...other, distinctId: 'ana@example.com' })
    hasGoals(['Order', 'signup'])
    const made = { $browser: 'Chrome', $os: 'macOS', $country: 'IN' }
    const purchases = Array.from({ length: 200 }, (_, i) => ['purchase', 6000 + i] as [string, number])
    did(['page_view', 0, made], ['signup', 3000], ...purchases)
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await played()
    await screen.findAllByRole('button', { name: 'Order, 0:03' })
    const mark = await screen.findByRole('button', { name: `200 ${wide('events')}, 0:06` })
    fireEvent.mouseEnter(mark)
    fireEvent.mouseMove(mark)
    expect(await screen.findByText(`+195 ${wide('more')}`)).toBeTruthy()
    fireEvent.click(screen.getAllByText('page_view')[0])
    expect(unmarkedTexts()).toEqual([])
  })
})

describe('the moment it opens at', () => {
  const openAt = (search: string) => {
    window.history.replaceState(null, '', `/p/p1/replays/${sessionId}${search}`)
    return open(stream('a', 0, 10), stream('b', 20, 30))
  }

  it.each([
    ['a second before the one asked for', '?t=6', 'a', 5000],
    ['in the page load that was open then', '?t=25', 'b', 4000],
    ['at the start of the next where none was', '?t=15', 'b', FIRST],
    ['at the start of the visit when it is past its end', '?t=99', 'a', FIRST],
    ['at the start of the visit when it is none', '?t=soon', 'a', FIRST],
  ])('is %s', async (_, search, streamId, at) => {
    await openAt(search)
    expect((await played()).play).toHaveBeenLastCalledWith(at)
    expect(asked()[0]).toBe(streamId)
  })

  it('is asked for once, and not of the page loads after', async () => {
    await openAt('?t=6')
    const first = await played()
    await act(async () => first.handlers.finish())
    expect((await played(2)).play).toHaveBeenLastCalledWith(FIRST)
  })

  it('is what a copied link leads to, from the start of the visit', async () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
    await openAt('?t=3')
    await played()
    press('Next page')
    const player = await played(2)
    player.clock = 5400
    await waitFor(() => expect(slider().value).toBe('25400'))
    await act(async () => press('Copy link to this moment'))
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/p/p1/replays/${sessionId}?t=25`)
  })
})

describe('the list it was opened from', () => {
  const summary = (sessionId: string, distinctId: string) =>
    create(RecordingSummarySchema, {
      sessionId,
      distinctId,
      pageCount: 4,
      startTime: timestampFromMs(start),
      endTime: timestampFromMs(start + 10_000),
    })
  const [before, after] = ['cccccccc-0000-4000-8000-000000000003', other.sessionId]
  const skip = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name: `${name} replay` })
  const list = (...ids: string[]) =>
    store.set(listAtom, { projectId: 'p1', replays: ids.map(id => summary(id, `of-${id.slice(0, 1)}`)) })

  it('has already said whose it is', async () => {
    list(before, sessionId, after)
    rpc.getRecording.mockReturnValue(new Promise(() => {}))
    await act(async () => void render(page()))
    expect(await screen.findByRole('link', { name: 'of-a' })).toBeTruthy()
    expect(screen.getByText('10s')).toBeTruthy()
    for (const [{ filter }] of rpc.listRecordings.mock.calls) expect(filter.timeRange).toBeUndefined()
  })

  it('has one before it and one after, which take its place in the history', async () => {
    list(before, sessionId, after)
    await open(stream('a', 0, 10))
    await played()
    const length = window.history.length
    fireEvent.click(skip('Next')!)
    expect(window.location.pathname).toBe(`/p/p1/replays/${after}`)
    fireEvent.keyDown(document.body, { key: 'P', shiftKey: true })
    expect(window.location.pathname).toBe(`/p/p1/replays/${before}`)
    fireEvent.keyDown(document.body, { key: 'n' })
    expect(window.location.pathname).toBe(`/p/p1/replays/${before}`)
    expect(window.history.length).toBe(length)
  })

  it('ends at its first and its last', async () => {
    list(sessionId)
    await open(stream('a', 0, 10))
    await played()
    expect(['Previous', 'Next'].map(name => skip(name)!.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    fireEvent.keyDown(document.body, { key: 'N', shiftKey: true })
    expect(window.location.pathname).toBe(`/p/p1/replays/${sessionId}`)
  })

  it.each([
    ['it is not in it', () => list(before, after)],
    ["it is another project's", () => store.set(listAtom, { projectId: 'p2', replays: [summary(sessionId, 'x')] })],
  ])('goes unmentioned when %s', async (_, set) => {
    set()
    await open(stream('a', 0, 10))
    await played()
    expect(await screen.findByRole('link', { name: 'ana@example.com' })).toBeTruthy()
    expect([skip('Previous'), skip('Next')]).toEqual([null, null])
  })
})

describe('what is kept of watching it', () => {
  it('is the furthest second, from the start of the visit', async () => {
    store.set(jwtAtom, jwtFor('c1'))
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    first.clock = 3200
    await waitFor(() => expect(store.get(watchedAtom)).toEqual({ [sessionId]: 4 }))
    await act(async () => first.handlers.finish())
    const second = await played(2)
    second.clock = 5000
    await waitFor(() => expect(store.get(watchedAtom)).toEqual({ [sessionId]: 25 }))
    press('Previous page')
    await played(3)
    expect(store.get(watchedAtom)).toEqual({ [sessionId]: 25 })
  })
})

describe('its buttons for the next page and the one before', () => {
  const button = (name: string) => screen.getByRole('button', { name: `${name} page` })
  const ends = () => ['Previous', 'Next'].map(name => button(name).getAttribute('aria-disabled') === 'true')

  it('go from one page load to the next and back, each from its start', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    first.clock = 8000
    await waitFor(() => expect(slider().value).toBe('8000'))
    expect(ends()).toEqual([true, false])
    button('Next').focus()
    press('Next page')
    expect((await played(2)).play.mock.calls).toEqual([[FIRST]])
    expect(slider().value).toBe(String(20_000 + FIRST))
    expect(ends()).toEqual([false, true])
    // Pressed once more, it would have nowhere to go.
    expect(document.activeElement).toBe(button('Next'))
    press('Next page')
    expect(players).toHaveLength(2)

    press('Previous page')
    expect((await played(3)).play.mock.calls).toEqual([[FIRST]])
  })

  it('go to the pages that were opened without a page load too', async () => {
    const view = (path: string) => ({ $url: `https://shop.example/${path}` })
    did(['page_view', 0, view('a')], ['page_view', 4000, view('cart')], ['page_view', 7000, view('pay')])
    await open(stream('a', 0, 10))
    const { play } = await played()
    await screen.findByRole('button', { name: 'page_view, 0:07' })
    for (const at of [4000, 7000]) {
      press('Next page')
      expect(play).toHaveBeenLastCalledWith(at)
    }
    press('Previous page')
    expect(play).toHaveBeenLastCalledWith(4000)
    expect(players).toHaveLength(1)
  })

  it('leave a paused replay paused', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await played()
    press('Pause')
    press('Next page')
    await waitFor(() => expect(players[1]?.pause).toHaveBeenLastCalledWith(FIRST))
    expect(players[1].play).not.toHaveBeenCalled()
    press('Play')
    expect(players[1].play).toHaveBeenLastCalledWith(FIRST)
  })
})

describe("the visitor's other replays", () => {
  it('stand under it, with all of them a click away', async () => {
    has({ sessionId, distinctId: 'ana@example.com' }, { ...other, distinctId: 'ana@example.com' })
    await open(stream('a', 0, 10))
    const heading = await screen.findByText('More replays of this visitor')
    const links = [...heading.closest('section')!.querySelectorAll('a')].map(link => link.getAttribute('href'))
    expect(links).toEqual(['/p/p1/replays?user=ana%40example.com', `/p/p1/replays/${other.sessionId}`])
  })

  it('go unmentioned when there are none', async () => {
    await open(stream('a', 0, 10))
    await played()
    await waitFor(() => expect(rpc.listRecordings.mock.lastCall![0].filter.distinctId).toBe('ana@example.com'))
    expect(screen.queryByText('More replays of this visitor')).toBeNull()
  })
})

describe('its keys and clicks', () => {
  const playing = () => !!screen.queryByRole('button', { name: 'Pause' })
  const stage = () => players[0].config.root.parentElement!
  // Whether the page took it.
  const key = (key: string, init: KeyboardEventInit = {}, on: Element = document.body) =>
    !fireEvent.keyDown(on, { key, ...init })

  it('stops with a click on the page, and goes on with the next', async () => {
    await open(stream('a', 0, 10))
    await played()
    fireEvent.click(stage())
    expect(playing()).toBe(false)
    fireEvent.click(stage())
    expect(playing()).toBe(true)
  })

  it('fills the screen with a double click, and leaves it with another', async () => {
    await open(stream('a', 0, 10))
    await played()
    fireEvent.doubleClick(stage())
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy()
    fireEvent.doubleClick(stage())
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy()
  })

  it.each([
    [' ', ''],
    ['k', 'KeyK'],
    ['K', 'KeyK'],
    ['л', 'KeyK'],
  ])('stops and goes on with "%s", once however long it is held', async (sign, code) => {
    await open(stream('a', 0, 10))
    await played()
    expect(key(sign, { code })).toBe(true)
    expect(key(sign, { code, repeat: true })).toBe(true)
    expect(playing()).toBe(false)
    key(sign, { code })
    expect(playing()).toBe(true)
  })

  it.each([
    ['ArrowRight', 9000],
    ['ArrowLeft', FIRST],
    ['l', 10_000],
    ['j', FIRST],
    ['0', FIRST],
    ['7', 7000],
  ])('goes elsewhere with %s', async (sign, to) => {
    await open(stream('a', 0, 10))
    const { play } = await played()
    fireEvent.change(slider(), { target: { value: 4000 } })
    expect(key(sign)).toBe(true)
    expect(play).toHaveBeenLastCalledWith(to)
  })

  it('plays faster and slower with > and <, as far as the menu goes', async () => {
    await open(stream('a', 0, 10))
    await played()
    const after = (sign: string) => {
      key(sign)
      return screen.getByRole('button', { name: /^speed/ }).textContent
    }
    expect(['<', '>', 'Ю', '>', '>', 'Б', '<', '<'].map(after)).toEqual(
      [1, 2, 4, 8, 8, 4, 2, 1].map(speed => `speed${speed}×`),
    )
  })

  it('fills the screen with F, and leaves it with F or Esc', async () => {
    await open(stream('a', 0, 10))
    await played()
    const isFull = () => !!screen.queryByRole('button', { name: 'Exit full screen' })
    expect(key('Escape')).toBe(false)
    for (const leave of ['f', 'Escape']) {
      key('f')
      expect(isFull()).toBe(true)
      key(leave)
      expect(isFull()).toBe(false)
    }
  })

  it('leaves the keys that are not its own', async () => {
    await open(stream('a', 0, 10))
    await played()
    const field = document.body.appendChild(document.createElement('input'))
    onTestFinished(() => field.remove())
    expect(key('k', {}, field)).toBe(false)
    for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, ...COMPOSING.map(([, key]) => key)]) {
      expect(key('k', held)).toBe(false)
    }
    for (const sign of ['ArrowDown', 'ArrowUp', 'Enter', 'x']) expect(key(sign)).toBe(false)
    expect(playing()).toBe(true)
  })

  it('leaves Space to the button that Tab went to, and not to one that was clicked', async () => {
    await open(stream('a', 0, 10))
    await played()
    const button = screen.getByRole('button', { name: 'Full screen' })
    button.focus()
    expect(key(' ', {}, button)).toBe(false)
    expect(playing()).toBe(true)

    fireEvent.pointerDown(button)
    expect(key(' ', {}, button)).toBe(true)
    expect(playing()).toBe(false)
    expect(document.activeElement).toBe(document.body)

    key('Tab')
    button.focus()
    expect(key(' ', {}, button)).toBe(false)
  })
})

describe('the events beside it', () => {
  it('are those of the whole visit, without the scrolling', async () => {
    did(['page_view', -20], ['scroll', 2000], ['purchase', 6000], ['page_view', 19_990], ['signup', 25_000])
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await played()
    await waitFor(() => expect(rows()).toEqual(['0:00page_view', '0:06purchase', '0:19page_view', '0:25signup']))
    fireEvent.click(screen.getByRole('button', { name: 'Go to 0:25' }))
    expect((await played(2)).play).toHaveBeenLastCalledWith(4000)
  })

  it('take the replay to just before them, and follow it', async () => {
    did(['page_view', 0], ['purchase', 6000], ['signup', 9000])
    await open(stream('a', 0, 10))
    const player = await played()
    const current = () => screen.getByRole('listitem', { current: true }).textContent
    fireEvent.click(await screen.findByRole('button', { name: 'Go to 0:06' }))
    expect(player.play).toHaveBeenLastCalledWith(5000)
    expect(current()).toContain('page_view')
    player.clock = 7000
    await waitFor(() => expect(current()).toContain('purchase'))
    fireEvent.click(screen.getByRole('button', { name: 'Go to 0:06' }))
    expect(player.play).toHaveBeenLastCalledWith(5000)
  })

  // As what led to the next page is.
  it('can be from just after the last picture of a page load', async () => {
    did(['page_view', 0], ['signup', 10_060], ['page_view', 20_000])
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const { pause } = await played()
    press('Pause')
    fireEvent.click(await screen.findByRole('button', { name: 'Go to 0:10' }))
    expect(pause).toHaveBeenLastCalledWith(10_000)
    expect(screen.getByRole('listitem', { current: true }).textContent).toBe('0:10signup')
    expect(players).toHaveLength(1)
  })

  it('open to what else can be asked about one', async () => {
    did(['purchase', 6000, { $browser: 'Chrome' }])
    await open(stream('a', 0, 10))
    fireEvent.click(await screen.findByText('purchase'))
    expect(screen.getByRole('link', { name: 'Who did this' })).toBeTruthy()
  })

  // A spacer holds the room of each 50.
  it('are drawn once the list gets near them', async () => {
    watchScreen()
    did(...Array.from({ length: 120 }, (_, i) => ['beat', i * 10] as [string, number]))
    await open(stream('a', 0, 10))
    await played()
    await waitFor(() => expect(rows()).toHaveLength(50))
    const spacers = () =>
      [...document.querySelectorAll<HTMLElement>('li[aria-hidden] > div')].map(el => el.style.height)
    expect(spacers()).toEqual(['2100px', '840px'])
    // Or the first press of Tab would draw thousands.
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(rows()).toHaveLength(50)
    const [second] = ScreenObserver.watching
    second.report(true)
    expect(rows()).toHaveLength(100)
    expect(spacers()).toEqual(['840px'])
  })

  it('are drawn where the replay is, however far it leaps', async () => {
    did(...Array.from({ length: 450 }, (_, i) => ['beat', i * 10] as [string, number]))
    await open(stream('a', 0, 10))
    const player = await played()
    await waitFor(() => expect(rows()).toHaveLength(50))
    player.clock = 4300
    await waitFor(() => expect(screen.getByRole('listitem', { current: true }).textContent).toBe('0:04beat'))
    expect(rows()).toHaveLength(100)
    // Those that it has been at stay.
    player.clock = 2600
    await waitFor(() => expect(rows()).toHaveLength(150))
  })

  it('scroll along with the replay, until someone scrolls elsewhere', async () => {
    showEverything()
    did(...Array.from({ length: 100 }, (_, i) => ['beat', i * 100] as [string, number]))
    await open(stream('a', 0, 10))
    const player = await played()
    const rows = [...(await screen.findByRole('list')).children]
    const list = rows[0].closest('section')!.lastElementChild!
    // happy-dom has no layout: ten rows are in sight, the last of them faded.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(420)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return new DOMRect(0, rows.includes(this) ? rows.indexOf(this) * 42 - list.scrollTop : 0, 0, 42)
    })
    list.scrollTop = 0
    const scrolledAt = async (row: number) => {
      player.clock = row * 100
      await waitFor(() => expect(rows[row].getAttribute('aria-current')).toBe('true'))
      return list.scrollTop / 42
    }
    expect(await scrolledAt(8)).toBe(0)
    expect(await scrolledAt(9)).toBe(6)

    list.scrollTop = 70 * 42
    expect(await scrolledAt(20)).toBe(70)
    expect(await scrolledAt(72)).toBe(70)
    expect(await scrolledAt(80)).toBe(77)
  })

  it('say so when there are none, once that is known', async () => {
    const explore = rpc.getEventExplorer.getMockImplementation()!
    let land = () => {}
    rpc.getEventExplorer.mockImplementationOnce(query => new Promise(resolve => (land = () => resolve(explore(query)))))
    await open(stream('a', 0, 10))
    await played()
    expect(screen.queryByText('No events found')).toBeNull()
    await act(async () => land())
    expect(screen.getByText('No events found')).toBeTruthy()
  })
})

describe('the goals it reached', () => {
  it('stand above it, on the seek bar and in the list, and lead to just before them', async () => {
    hasGoals(['Order', 'purchase'], ['Sign up', 'signup'])
    did(['page_view', 0], ['page_view', 19_990], ['purchase', 25_000])
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await played()
    const [above, mark] = await screen.findAllByRole('button', { name: 'Order, 0:25' })
    expect(slider().parentElement!.contains(mark)).toBe(true)
    fireEvent.click(above)
    expect((await played(2)).play).toHaveBeenLastCalledWith(4000)
    expect(rows().at(-1)).toBe('0:25purchaseOrder')
    expect(screen.queryByText('Sign up')).toBeNull()
  })

  it('show the scrolling that reached one, from when it did', async () => {
    hasGoals(['Read it', 'scroll'])
    did(...Array.from({ length: 2000 }, (_, i) => ['scroll', i * 5] as [string, number]))
    const explore = rpc.getEventExplorer.getMockImplementation()!
    // Far enough down after four seconds.
    rpc.getEventExplorer.mockImplementation(async query => {
      const { events } = await explore(query)
      return create(GetEventExplorerResponseSchema, { events: query.events ? events.slice(800) : events })
    })
    await open(stream('a', 0, 10))
    await played()
    const [, mark] = await screen.findAllByRole('button', { name: 'Read it, 0:04' })
    expect(rows()).toEqual(['0:04scroll×1,200Read it'])
    fireEvent.mouseEnter(mark)
    fireEvent.mouseMove(mark)
    await waitFor(() => expect(screen.getAllByText('×1,200')).toHaveLength(2))
  })

  it('go unmentioned when the server fails to say', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hasGoals(['Order', 'purchase'])
    did(['purchase', 6000])
    const explore = rpc.getEventExplorer.getMockImplementation()!
    rpc.getEventExplorer.mockImplementation(async query => {
      if (query.events) throw new Error('down')
      return explore(query)
    })
    await open(stream('a', 0, 10))
    await waitFor(() => expect(rpc.getEventExplorer).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('button', { name: 'purchase, 0:06' })).toBeTruthy()
    expect(screen.queryByText(/Order/)).toBeNull()
  })
})

describe('its seek bar', () => {
  it('says when and on which page the pointer is', async () => {
    did(
      ['page_view', 0, { $url: 'https://shop.example/a' }],
      ['page_view', 6000, { $url: 'https://shop.example/cart' }],
    )
    await open(stream('a', 0, 10))
    await played()
    await screen.findByRole('button', { name: 'page_view, 0:06' })
    // With room for half a thumb at either end.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 112, 16))
    fireEvent.mouseEnter(slider())
    fireEvent.mouseMove(slider())
    fireEvent.pointerMove(slider(), { clientX: 26 })
    const tip = (await screen.findByText('0:02')).parentElement!
    expect(tip.textContent).toBe('0:02/a')
    fireEvent.pointerMove(slider(), { clientX: 86 })
    expect(tip.textContent).toBe('0:08/cart')
  })

  it('has a stretch for each page load, whether or not its view was tracked', async () => {
    const { container } = await open(stream('a', 0, 10), stream('b', 20, 40))
    await played()
    const stretches = [...container.querySelectorAll<HTMLElement>('[style*="calc("]')].map(({ style }) => style.left)
    expect(stretches).toEqual(['0%', `${(20_000 + FIRST) / 400}%`])
  })
})

describe('the marks on its seek bar', () => {
  it('say what the person did, and take the replay to just before it', async () => {
    did(['page_view', -20], ['purchase', 6000])
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const { play, pause } = await played()
    const { sessionId: asked, timeRange, includeBots } = rpc.getEventExplorer.mock.lastCall![0]
    expect([asked, includeBots]).toEqual([sessionId, true])
    expect([timeRange.from, timeRange.to].map(timestampMs)).toEqual([start - 10_000, start + 31_000])

    fireEvent.click(await screen.findByRole('button', { name: 'purchase, 0:06' }))
    expect(play).toHaveBeenLastCalledWith(5000)
    expect(document.activeElement).toBe(slider())
    press('page_view, 0:00')
    expect(play).toHaveBeenLastCalledWith(FIRST)

    press('Pause')
    press('purchase, 0:06')
    expect(pause).toHaveBeenLastCalledWith(6000)
  })

  it('are one stop for Tab, and the arrows go from one to the next without moving the replay', async () => {
    did(['page_view', 0], ['purchase', 6000])
    await open(stream('a', 0, 10))
    const { play } = await played()
    const last = await screen.findByRole('button', { name: 'purchase, 0:06' })
    const first = screen.getByRole('button', { name: 'page_view, 0:00' })
    const stops = () => [first, last].map(mark => mark.tabIndex)
    expect(stops()).toEqual([0, -1])

    first.focus()
    play.mockClear()
    await act(async () => void fireEvent.keyDown(first, { key: 'ArrowRight' }))
    expect(document.activeElement).toBe(last)
    expect(stops()).toEqual([-1, 0])
    expect(play).not.toHaveBeenCalled()
  })

  it('are missing when they fail to load, and the replay plays all the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    did(['purchase', 6000])
    rpc.getEventExplorer.mockRejectedValueOnce(new Error('down'))
    const { container } = await open(stream('a', 0, 10))
    await played()
    expect(screen.queryByRole('button', { name: /, 0:/ })).toBeNull()
    expect(slider()).toBeTruthy()
    await waitFor(() => expect(container.querySelector('[data-slot=skeleton]')).toBeNull())
    press('Retry')
    expect(await screen.findByRole('button', { name: 'purchase, 0:06' })).toBeTruthy()
  })
})

describe('full screen', () => {
  // happy-dom has no full screen of its own.
  const allowFullScreen = () => {
    const page = document.documentElement
    let filled: Element | null = null
    const turn = (to: Element | null) =>
      vi.fn(async () => {
        filled = to
        document.dispatchEvent(new Event('fullscreenchange'))
      })
    const exit = turn(null)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => filled })
    Object.assign(document, { exitFullscreen: exit })
    Object.assign(page, { requestFullscreen: turn(page) })
    onTestFinished(() => {
      for (const name of ['fullscreenElement', 'exitFullscreen']) Reflect.deleteProperty(document, name)
      Reflect.deleteProperty(page, 'requestFullscreen')
    })
    return exit
  }
  const isFull = () => !!screen.queryByRole('button', { name: 'Exit full screen' })

  it('lasts over the next page load, until Esc', async () => {
    const leave = allowFullScreen()
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    await act(async () => press('Full screen'))
    expect(document.fullscreenElement).toBe(document.documentElement)
    await act(async () => first.handlers.finish())
    await played(2)
    expect(isFull()).toBe(true)
    // The browser leaves it by itself, and only says so.
    await act(leave)
    expect(isFull()).toBe(false)
  })

  it('ends with its button, and with the page', async () => {
    const leave = allowFullScreen()
    const { unmount } = await open(stream('a', 0, 10))
    await played()
    await act(async () => press('Full screen'))
    await act(async () => press('Exit full screen'))
    expect([document.fullscreenElement, isFull()]).toEqual([null, false])

    await act(async () => press('Full screen'))
    leave.mockClear()
    unmount()
    expect(leave).toHaveBeenCalledOnce()
  })

  // App.tsx hides the app under it by this, or Tab would go on to what can't be seen.
  it('says that it fills the screen only while it does', async () => {
    const { container } = await open(stream('a', 0, 10))
    await played()
    const filling = () => container.querySelector('[data-fills-screen]')
    expect(filling()).toBeNull()
    press('Full screen')
    expect(filling()?.contains(slider())).toBe(true)
    press('Exit full screen')
    expect(filling()).toBeNull()
  })

  it('fills the window where the browser has none, or refuses', async () => {
    await open(stream('a', 0, 10))
    await played()
    press('Full screen')
    expect(isFull()).toBe(true)
    press('Exit full screen')
    expect(isFull()).toBe(false)

    allowFullScreen()
    // Not a mock, which would handle the refusal itself.
    Object.assign(document.documentElement, { requestFullscreen: () => Promise.reject(new TypeError('refused')) })
    await act(async () => press('Full screen'))
    expect(isFull()).toBe(true)
  })
})
