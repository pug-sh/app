// @vitest-environment node
import { gzipSync } from 'node:zlib'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it, vi } from 'vitest'
import { ListRecordingChunksResponseSchema } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { loadEvents } from './load'

const zip = (...events: unknown[]) => new Uint8Array(gzipSync(JSON.stringify(events)))
const meta = { type: 4, timestamp: 1, data: {} }
const snapshot = { type: 2, timestamp: 2, data: {} }
const change = (timestamp: number) => ({ type: 3, timestamp, data: {} })

const serve = (...pages: Uint8Array[][]) =>
  vi.fn(async (pageToken: string) => {
    const page = Number(pageToken)
    const nextPageToken = page + 1 < pages.length ? String(page + 1) : ''
    return create(ListRecordingChunksResponseSchema, { chunks: pages[page].map(data => ({ data })), nextPageToken })
  })

describe('loadEvents', () => {
  it('unpacks every chunk of every page, in order', async () => {
    const fetchPage = serve([zip(meta, snapshot), zip(change(3))], [zip(change(4), change(5))])
    expect((await loadEvents(fetchPage)).map(event => event.timestamp)).toEqual([1, 2, 3, 4, 5])
    expect(fetchPage.mock.calls).toEqual([[''], ['1']])
  })

  it('puts them in order of time, since the clock of a device can be set back', async () => {
    const events = await loadEvents(serve([zip(meta, snapshot, change(8)), zip(change(5), change(9))]))
    expect(events.map(event => event.timestamp)).toEqual([1, 2, 5, 8, 9])
  })

  it("plays on past a chunk it can't read", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const events = await loadEvents(serve([zip(meta, snapshot), new Uint8Array([1, 2, 3]), zip(change(9))]))
    expect(events.map(event => event.timestamp)).toEqual([1, 2, 9])
    expect(logged).toHaveBeenCalledOnce()
  })

  // An SVG that the site parsed as XML can hold one, and rrweb throws on it.
  it('makes an empty text of a CDATA section', async () => {
    const holding = (type: number) => ({ ...snapshot, data: { node: { type, textContent: '', id: 5 } } })
    expect(await loadEvents(serve([zip(meta, holding(4))]))).toEqual([meta, holding(3)])
  })

  it('leaves out what is no event', async () => {
    const untimed = [undefined, '2', { valueOf: 0, toString: 0 }].map(timestamp => ({ type: 3, timestamp, data: {} }))
    const events = await loadEvents(serve([zip(meta, null, { type: 3, timestamp: 2 }, ...untimed, snapshot)]))
    expect(events).toEqual([meta, snapshot])
  })

  it('has nothing to play without the page that the changes were made to', async () => {
    expect(await loadEvents(serve([zip(change(3), change(4))]))).toEqual([])
    expect(await loadEvents(serve([zip(snapshot)]))).toEqual([])
    expect(await loadEvents(serve([]))).toEqual([])
  })
})
