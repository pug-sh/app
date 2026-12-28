import { Replayer } from '@rrweb/replay'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReplayEvent } from './load'
import { Player } from './player'

// rrweb's own player, all but the page it rebuilds, which happy-dom can't. Its clock never stands still, so nothing
// here can wait inside act().
const { settings } = (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean } } }).happyDOM
settings.enableIframePageLoading = true

const drawing = Replayer.prototype as unknown as { rebuildFullSnapshot: () => void }
beforeEach(() => {
  vi.spyOn(drawing, 'rebuildFullSnapshot').mockImplementation(() => {})
})

const meta = { type: 4, timestamp: 1000, data: { href: '', width: 1000, height: 500 } }
const snapshot = { type: 2, timestamp: 1010, data: { node: {}, initialOffset: { top: 0, left: 0 } } }
const click = (timestamp: number) => ({ type: 3, timestamp, data: { source: 2, type: 2, id: 1, x: 1, y: 1 } })
const change = (timestamp: number) => ({
  type: 3,
  timestamp,
  data: { source: 0, adds: [], removes: [], texts: [], attributes: [] },
})

const open = (...events: unknown[]) => {
  const onBroken = vi.fn()
  render(
    <Provider>
      <Player events={events as ReplayEvent[]} duration={60_000} onBroken={onBroken} />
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
    const speed = screen.getByRole('combobox', { name: 'Speed' })
    fireEvent.pointerDown(speed)
    fireEvent.click(speed)
    const option = await screen.findByRole('option', { name: '2×' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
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

// rrweb draws in timers of its own, where an error reaches nobody.
describe('a visit that rrweb fails on', () => {
  it('is broken when it fails before the start', async () => {
    const onBroken = open(meta, { ...snapshot, timestamp: { valueOf: 0, toString: 0 } })
    await waitFor(() => expect(onBroken).toHaveBeenCalled())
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
