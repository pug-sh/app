import { create, fromBinary, toBinary } from '@bufbuild/protobuf'
import { destroy } from '@pug-sh/browser'
import { afterEach, expect, it, vi } from 'vitest'
import { BatchCreateRequestSchema, BatchCreateResponseSchema, type Event } from '@/api/genproto/sdk/events/v1/events_pb'

afterEach(() => {
  destroy()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// With the SDK itself, since it decides when to read the title: it gives a page a second to set its own.
it('hides the title a page gets after the move to it', async () => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_PUG_PROJECT_ID', 'p1')
  vi.stubEnv('VITE_PUG_PUBLIC_KEY', 'key')
  // happy-dom calls itself automated, and there we send nothing at all.
  vi.spyOn(navigator, 'webdriver', 'get').mockReturnValue(false)
  const sent: Event[] = []
  vi.stubGlobal('fetch', async (_url: string, init: { body: Uint8Array }) => {
    const { events } = fromBinary(BatchCreateRequestSchema, init.body)
    sent.push(...events)
    const answer = create(BatchCreateResponseSchema, { accepted: events.length })
    return new Response(toBinary(BatchCreateResponseSchema, answer), {
      headers: { 'content-type': 'application/proto' },
    })
  })

  const { initAnalytics } = await import('./pug')
  initAnalytics()
  history.pushState(null, '', '/p/42/insights')
  await vi.advanceTimersByTimeAsync(100)
  document.title = 'First · Org A · Insights · Pug'
  await vi.advanceTimersByTimeAsync(10_000)

  const views = sent.filter(event => event.kind === 'page_view').map(event => event.autoProperties)
  expect(views.map(({ $url, $pageTitle }) => [$url.value.value, $pageTitle.value.value])).toEqual([
    ['http://localhost:3000/', 'Pug'],
    ['http://localhost:3000/p/42/insights', 'Pug'],
  ])
})
