import { Replayer } from '@rrweb/replay'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReplayEvent } from './load'
import { type Jump, Player } from './player'
import { type Turn, turnsOf } from './turns'

// rrweb's own player, all but the page it rebuilds, which happy-dom can't. Its clock never stands still, so nothing
// here can wait inside act().
const { settings } = (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean } } }).happyDOM
settings.enableIframePageLoading = true

const drawing = Replayer.prototype as unknown as { rebuildFullSnapshot: (event: typeof snapshot) => void }
beforeEach(() => {
  vi.spyOn(drawing, 'rebuildFullSnapshot').mockImplementation(() => {})
})

const meta = { type: 4, timestamp: 1000, data: { href: '', width: 1000, height: 500 } }
const snapshot = { type: 2, timestamp: 1010, data: { node: { css: 'first' }, initialOffset: { top: 0, left: 0 } } }
const click = (timestamp: number) => ({ type: 3, timestamp, data: { source: 2, type: 2, id: 1, x: 1, y: 1 } })
const change = (timestamp: number) => ({
  type: 3,
  timestamp,
  data: { source: 0, adds: [], removes: [], texts: [], attributes: [] },
})

const visit = { from: 0, to: 60_000 }
const load = { ...visit, streamId: 'a', url: 'https://shop.example/' }

// As the page around it does: whoever goes somewhere goes through it.
const Visit = ({ turn, onBroken }: { turn: Turn; onBroken: () => void }) => {
  const [jump, setJump] = useState<Jump>({ at: 0 })
  return <Player turn={turn} pages={[]} total={visit.to} jump={jump} onSeek={setJump} onBroken={onBroken} />
}

const open = (...events: unknown[]) => {
  const onBroken = vi.fn()
  const [turn] = turnsOf({ ...visit, loads: [load] }, [events as ReplayEvent[]], meta.timestamp)
  render(
    <Provider>
      <Visit turn={turn} onBroken={onBroken} />
    </Provider>,
  )
  return onBroken
}

// A click, a minute in which at most the page changes, and a click.
const openVisit = async (changes: number) => {
  const between = Array.from({ length: changes }, (_, i) => change(1500 + i * 500))
  open(meta, snapshot, click(1050), ...between, click(61_000))
  await waitFor(() => expect(isSkipping()).toBe(true))
}
const isSkipping = () => !screen.getByText('Skipping inactivity').classList.contains('invisible')
const slider = () => screen.getByRole<HTMLInputElement>('slider')
const moveTo = (value: number) => fireEvent.change(slider(), { target: { value } })

describe.each([119, 0])('skipping a minute with %i changes to the page', changes => {
  it('ends when the slider is moved, and starts again from there', async () => {
    await openVisit(changes)
    moveTo(55_000)
    expect(isSkipping()).toBe(false)
    moveTo(20_000)
    await waitFor(() => expect(isSkipping()).toBe(true))
  })

  it('goes on when the speed changes, which counts once it is over', async () => {
    const setConfig = vi.spyOn(Replayer.prototype, 'setConfig')
    await openVisit(changes)
    const speed = screen.getByRole('button', { name: /^speed/ })
    fireEvent.click(speed)
    fireEvent.click(await screen.findByRole('button', { name: '2×' }))
    await waitFor(() => expect(speed.textContent).toContain('2×'))
    expect(isSkipping()).toBe(true)
    expect(slider().valueAsNumber).toBeLessThan(50_000)

    moveTo(55_000)
    await waitFor(() => expect(setConfig).toHaveBeenLastCalledWith({ speed: 2, skipInactive: true }))
  })

  it('ends with its switch', async () => {
    await openVisit(changes)
    // Its words: in happy-dom a click on the switch reaches it twice.
    fireEvent.click(screen.getByText('Skip inactivity'))
    await waitFor(() => expect(isSkipping()).toBe(false))
  })
})

// As a theme that the recorded page switches to does: rrweb writes it into the snapshot, or into the frame's own list.
it('goes back to the page as it was, without the styles it had later', async () => {
  const frame = () => document.querySelector('iframe')?.contentWindow as Window & typeof globalThis
  const drawn: unknown[] = []
  vi.mocked(drawing.rebuildFullSnapshot).mockImplementation(({ data }) => {
    drawn.push({ ...data.node, sheets: frame().document.adoptedStyleSheets.length })
    data.node.css = 'later'
  })
  open(meta, snapshot, click(5000), click(61_000))
  await waitFor(() => expect(drawn).toHaveLength(1))
  moveTo(50_000)
  // happy-dom only takes a style sheet made by the frame's own window.
  const { CSSStyleSheet, document: page } = frame()
  page.adoptedStyleSheets = [new CSSStyleSheet()]
  moveTo(100)

  const first = { css: 'first', sheets: 0 }
  expect(drawn).toEqual([first, first])
})

// rrweb draws in timers of its own, where an error reaches nobody.
describe('a visit that rrweb fails on', () => {
  it('is broken when it fails before the start', async () => {
    const onBroken = open({ ...meta, data: undefined }, snapshot)
    await waitFor(() => expect(onBroken).toHaveBeenCalledWith('a'))
  })

  it('is broken when its page fails', async () => {
    vi.mocked(drawing.rebuildFullSnapshot).mockImplementation(() => {
      throw new Error('down')
    })
    const onBroken = open(meta, snapshot, click(61_000))
    await waitFor(() => expect(onBroken).toHaveBeenCalled())
  })

  it('is broken when it fails later on', async () => {
    const onBroken = open(meta, snapshot, { type: 3, timestamp: 1100, data: { source: 1 } }, click(61_000))
    await waitFor(() => expect(onBroken).toHaveBeenCalled())
  })
})
