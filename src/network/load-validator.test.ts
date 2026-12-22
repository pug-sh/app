import { Code } from '@connectrpc/connect'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AnnotationsService } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

const captureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  captureException,
}))

const { transportAtom } = await import('./transport')

// A note with no text, which the server refuses too.
const save = () =>
  getDefaultStore()
    .get(transportAtom)
    .unary(AnnotationsService.method.create, undefined, undefined, undefined, { text: '' })
    .catch((e: unknown) => e)

const refusing = () =>
  vi.fn(
    async () =>
      new Response(JSON.stringify({ code: 'invalid_argument', message: 'text: value is required' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
  )

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.doUnmock('./validator')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// What a tab left open across a deploy gets. Reported, or a build whose rules never load would go unnoticed.
it('sends a save when the file with its rules is gone, and reports it', async () => {
  vi.doMock('./validator', () => {
    throw new TypeError('Failed to fetch dynamically imported module')
  })
  const fetch = refusing()
  vi.stubGlobal('fetch', fetch)

  expect(await save()).toMatchObject({ code: Code.InvalidArgument })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(captureException).toHaveBeenCalledTimes(1)
})

it('sends a save once the download of its rules has stalled for 3 seconds', async () => {
  vi.useFakeTimers()
  vi.doMock('./validator', () => new Promise(() => {}))
  const fetch = refusing()
  vi.stubGlobal('fetch', fetch)

  const saved = save()
  await vi.advanceTimersByTimeAsync(2_900)
  expect(fetch).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(100)

  expect(await saved).toMatchObject({ code: Code.InvalidArgument })
  expect(fetch).toHaveBeenCalledTimes(1)
})
