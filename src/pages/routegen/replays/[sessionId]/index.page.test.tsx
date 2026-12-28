import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GetRecordingResponseSchema,
  ListRecordingChunksResponseSchema,
  ListRecordingsResponseSchema,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

const rpc = vi.hoisted(() => ({ getRecording: vi.fn(), listRecordings: vi.fn(), listRecordingChunks: vi.fn() }))
const { players, loadEvents, route } = vi.hoisted(() => ({
  players: [] as FakeReplayer[],
  loadEvents: vi.fn(),
  route: { sessionId: '' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { recordingsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1' }), projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})
vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ ...route }) }))
vi.mock('./load', () => ({ loadEvents }))

// Rebuilds nothing.
class FakeReplayer {
  static breaks = false
  clock = -1_000_000
  handlers: Record<string, (event?: unknown) => void> = {}
  iframe = Object.assign(document.createElement('iframe'), { width: '1000', height: '500' })
  wrapper = document.createElement('div')
  speedService = { subscribe: vi.fn() }
  timer = {}
  setConfig = vi.fn()
  addEvent = vi.fn()
  play = vi.fn((at: number) => {
    if (FakeReplayer.breaks) throw new Error('down')
    this.clock = at
  })
  pause = vi.fn((at = this.clock) => void (this.clock = at))
  destroy = vi.fn(() => this.wrapper.remove())
  constructor(
    public events: unknown[],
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
    return { startTime: 0, endTime: 10_000, totalTime: 10_000 }
  }
}
vi.mock('@rrweb/replay', () => ({ Replayer: FakeReplayer }))

const ReplayPage = (await import('./index.page')).default

const sessionId = 'aaaaaaaa-0000-4000-8000-000000000001'
const events = [{ type: 4 }, { type: 2 }]
const start = Date.UTC(2026, 8, 1, 10)
const stream = (streamId: string, from: number, to: number) => ({
  streamId,
  pageUrl: `https://shop.example/${streamId}`,
  startTime: timestampFromMs(start + from * 1000),
  endTime: timestampFromMs(start + to * 1000),
})

const open = async (...streams: ReturnType<typeof stream>[]) => {
  rpc.getRecording.mockResolvedValue(create(GetRecordingResponseSchema, { streams }))
  let view!: ReturnType<typeof render>
  await act(async () => void (view = render(<ReplayPage />)))
  return view
}
const played = async (count = 1) => {
  await waitFor(() => expect(players[count - 1]?.play).toHaveBeenCalled())
  return players[count - 1]
}
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Position in the replay' })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  route.sessionId = sessionId
  FakeReplayer.breaks = false
  players.length = 0
  rpc.getRecording.mockReset()
  rpc.listRecordingChunks.mockReset().mockResolvedValue(create(ListRecordingChunksResponseSchema, {}))
  rpc.listRecordings.mockReset().mockResolvedValue(
    create(ListRecordingsResponseSchema, {
      recordings: [
        { sessionId: 'other', distinctId: 'someone-else' },
        { sessionId, distinctId: 'ana@example.com' },
      ],
    }),
  )
  loadEvents.mockReset().mockImplementation(async fetchPage => {
    await fetchPage('next')
    return events
  })
})

describe('a replay', () => {
  it('plays as soon as it is loaded, from the start', async () => {
    await open(stream('a', 0, 10))
    expect((await played()).play).toHaveBeenLastCalledWith(0)
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
    expect(rpc.listRecordingChunks.mock.lastCall![0]).toEqual({ sessionId, streamId: 'a', pageToken: 'next' })
  })

  it("moves its slider as it plays, along its own length and not the server's", async () => {
    await open(stream('a', 0, 12))
    const player = await played()
    player.clock = 3000
    await waitFor(() => expect(slider().value).toBe('3000'))
    expect(slider().max).toBe('10000')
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
    expect(player.play).toHaveBeenLastCalledWith(0)

    player.clock = 3000
    await turn(true)
    expect(player.pause).toHaveBeenCalledOnce()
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
    expect(rpc.listRecordings.mock.lastCall![0].filter).toEqual({ timeRange, includeBots: true })
    for (const { pathname, origin } of document.links) expect(`${origin}${pathname}`).toContain(location.origin)
  })

  it('lasts until the last tab closed, whichever opened last', async () => {
    await open(stream('a', 0, 95), stream('b', 6, 8))
    await played()
    expect(screen.getAllByText('1m 35s')).toHaveLength(2)
  })

  it('goes on to the next page load at the end, and stops after the last', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    await act(async () => first.handlers.finish())
    const second = await played(2)
    expect(first.destroy).toHaveBeenCalled()
    expect(rpc.listRecordingChunks.mock.lastCall![0].streamId).toBe('b')
    expect(screen.getByRole('button', { current: true }).textContent).toContain('/b')

    second.clock = 10_000
    await act(async () => second.handlers.finish())
    expect(slider().value).toBe('10000')
    second.play.mockClear()
    press('Play')
    expect(second.play).toHaveBeenLastCalledWith(0)
  })

  it('keeps the focus on its controls while the next page load opens', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    let land = (_: unknown) => {}
    loadEvents.mockReturnValueOnce(new Promise(resolve => (land = resolve)))
    const pause = screen.getByRole<HTMLButtonElement>('button', { name: 'Pause' })
    pause.focus()
    await act(async () => first.handlers.finish())
    expect(players).toHaveLength(1)
    expect(pause.disabled || slider().disabled).toBe(false)
    await act(async () => land(events))
    await played(2)
    expect(document.activeElement).toBe(pause)
  })

  it('plays the page load that is picked, from its start', async () => {
    await open(stream('a', 0, 10), stream('b', 20, 30))
    const first = await played()
    first.clock = 8000
    await waitFor(() => expect(slider().value).toBe('8000'))
    press('Pause')
    press(/^\/b/)
    expect(slider().value).toBe('0')
    expect((await played(2)).play).toHaveBeenLastCalledWith(0)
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

  it('moves by five seconds with the arrow keys, and never past an end', async () => {
    await open(stream('a', 0, 10))
    const { play } = await played()
    const after = (key: string) => {
      fireEvent.keyDown(slider(), { key })
      return play.mock.lastCall![0]
    }
    for (const to of [5000, 10_000, 10_000]) expect(after('ArrowRight')).toBe(to)
    for (const to of [5000, 0, 0]) expect(after('ArrowLeft')).toBe(to)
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
    loadEvents.mockResolvedValue([])
    await open(stream('a', 0, 10))
    expect(await screen.findByText("This replay can't be played.")).toBeTruthy()
    expect(players).toHaveLength(0)
  })

  it('says so when the player breaks on it', async () => {
    FakeReplayer.breaks = true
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
    await act(async () => void render(<ReplayPage />))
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
    await act(async () => rerender(<ReplayPage />))
    expect(destroy).toHaveBeenCalled()
  })

  it('has all its text marked', async () => {
    speakTestLanguage()
    await open(stream('a', 0, 10), stream('b', 20, 30))
    await played()
    expect(unmarkedTexts()).toEqual([])
  })
})
