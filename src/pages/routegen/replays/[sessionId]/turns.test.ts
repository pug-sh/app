// @vitest-environment node
import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { RecordingStreamSchema } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import type { ReplayEvent } from './load'
import { eventsOf, indexAt, loadsOf, partsOf, turnsOf } from './turns'

const start = Date.UTC(2026, 8, 1, 10)
const MOVE = 1
const TYPE = 5

// A page load and what was recorded of it, in seconds from the start of the visit.
type Tab = { from: number; to: number; did?: number[]; source?: number; events?: ReplayEvent[] }

const event = (type: number, at: number, data = {}) => ({ type, timestamp: start + at * 1000, data }) as ReplayEvent
const recordedOf = ({ from, to, did = [], source = MOVE, events }: Tab) =>
  events ?? [event(4, from), event(2, from), ...did.map(at => event(3, at, { source })), event(3, to, { source: 0 })]

const visit = (tabs: Record<string, Tab>) => {
  const streams = Object.entries(tabs).map(([streamId, { from, to }]) =>
    create(RecordingStreamSchema, {
      streamId,
      startTime: timestampFromMs(start + from * 1000),
      endTime: timestampFromMs(start + to * 1000),
    }),
  )
  const parts = partsOf(loadsOf(streams, start))
  const turns = parts.flatMap(part =>
    turnsOf(
      part,
      part.loads.map(({ streamId }) => recordedOf(tabs[streamId])),
      start,
    ),
  )
  return { parts, turns }
}

// Which page load is in sight when, in whole seconds.
const shown = (tabs: Record<string, Tab>) =>
  visit(tabs).turns.map(({ load, from, to }) => [load.streamId, Math.floor(from / 1000), Math.floor(to / 1000)])

describe('the parts of a visit', () => {
  it('are its page loads, those that were open at once together', () => {
    const { parts } = visit({
      home: { from: 0, to: 10 },
      shop: { from: 11, to: 30 },
      help: { from: 15, to: 40 },
      cart: { from: 35, to: 38 },
      thanks: { from: 40, to: 50 },
    })
    expect(parts.map(({ from, to, loads }) => [from, to, loads.map(({ streamId }) => streamId)])).toEqual([
      [0, 10_000, ['home']],
      [11_000, 40_000, ['shop', 'help', 'cart']],
      [40_000, 50_000, ['thanks']],
    ])
  })
})

describe('what is in sight', () => {
  it('is each page load in its turn', () => {
    expect(shown({ home: { from: 0, to: 10, did: [5] }, cart: { from: 12, to: 20 } })).toEqual([
      ['home', 0, 10],
      ['cart', 12, 20],
    ])
  })

  it('is the tab that opened last, until the visitor does something in another', () => {
    expect(shown({ home: { from: 0, to: 30, did: [5, 25, 28] }, help: { from: 10, to: 20 } })).toEqual([
      ['home', 0, 10],
      ['help', 10, 20],
      ['home', 25, 30],
    ])
  })

  it('is never the tab that only opened behind', () => {
    expect(shown({ home: { from: 0, to: 30, did: [5, 10.4, 20] }, later: { from: 10, to: 60 } })).toEqual([
      ['home', 0, 30],
    ])
  })

  it('stays when the pointer crosses the window of another', () => {
    const tabs = { home: { from: 0, to: 30, did: [12] }, help: { from: 5, to: 30, did: [8, 12.5, 20] } }
    expect(shown(tabs)).toEqual([
      ['home', 0, 5],
      ['help', 5, 30],
    ])
  })

  it('is a page load that was over within a second', () => {
    const tabs = { home: { from: 0, to: 30, did: [10.8] }, login: { from: 10, to: 10.5 } }
    expect(shown(tabs)).toEqual([
      ['home', 0, 10],
      ['login', 10, 10],
      ['home', 10, 30],
    ])
  })

  // A script does that as well.
  it('stays when a field is filled in elsewhere', () => {
    expect(shown({ home: { from: 0, to: 30, did: [15, 25], source: TYPE }, help: { from: 10, to: 20 } })).toEqual([
      ['home', 0, 10],
      ['help', 10, 20],
    ])
  })

  it('goes on past what was not recorded', () => {
    const lost = { from: 10, to: 20, events: [] }
    expect(shown({ home: { from: 0, to: 9 }, lost, cart: { from: 21, to: 30 } })).toEqual([
      ['home', 0, 9],
      ['cart', 21, 30],
    ])
    expect(shown({ lost })).toEqual([])
  })

  it('begins with the first picture, and not with what was recorded before it', () => {
    const events = [event(3, 2, { source: MOVE }), event(4, 6), event(2, 6), event(3, 8, { source: MOVE })]
    const [turn] = visit({ home: { from: 2, to: 10, events } }).turns
    expect(turn).toMatchObject({ start: 2000, from: 6001, to: 10_000 })
  })

  it('begins no later than it ends, where that picture is all there is', () => {
    const [turn] = visit({ home: { from: 2, to: 2 } }).turns
    expect(turn).toMatchObject({ start: 2000, from: 2000, to: 2000 })
  })

  // Anyone can upload one.
  it('leaves out events from outside the times of their recording', () => {
    const kept = [event(4, 0), event(2, 0), event(3, 5, { source: MOVE })]
    const [turn] = visit({ home: { from: 0, to: 10, events: [event(3, -1e9), ...kept, event(3, 1e9)] } }).turns
    expect(turn).toMatchObject({ start: 0, from: 1, to: 10_000, events: kept })
  })
})

describe('what is played of a turn', () => {
  it('is all that was recorded up to its end, and there something to skip to', () => {
    const { turns } = visit({ home: { from: 0, to: 30, did: [5, 25] }, help: { from: 10, to: 20 } })
    const [before, , after] = turns.map(turn =>
      eventsOf(turn).map(({ timestamp, data }) => [
        Math.floor((timestamp - start) / 1000),
        (data as { id?: number }).id,
      ]),
    )
    expect(before).toEqual([
      [0, undefined],
      [0, undefined],
      [5, undefined],
      [10, -1],
    ])
    expect(after.slice(-3)).toEqual([
      [25, undefined],
      [30, undefined],
      [30, -1],
    ])
  })
})

describe('the one for a moment', () => {
  const stretches = [
    { from: 0, to: 10_000 },
    { from: 12_000, to: 20_000 },
    { from: 20_000, to: 30_000 },
  ]

  it.each([
    ['the one it is in', 5000, 0],
    ['the later of two that meet there', 20_000, 2],
    ['the next, when it is between two', 11_000, 1],
    // A click that leads to the next page is tracked as this one's recording ends.
    ['the one before, when it is just after its end', 10_060, 0],
    ['the last, when it is past them all', 99_000, 2],
  ])('is %s', (_, at, index) => {
    expect(indexAt(stretches, at)).toBe(index)
  })

  it('is none where there are none', () => {
    expect(indexAt([], 5000)).toBe(-1)
  })
})
