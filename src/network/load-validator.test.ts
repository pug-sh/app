import { Code } from '@connectrpc/connect'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AnnotationsService } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

const captureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  captureException,
}))

// Each test is a tab of its own, since a tab loads the rules once.
let transportAtom: typeof import('./transport').transportAtom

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

beforeEach(async () => {
  vi.resetModules()
  transportAtom = (await import('./transport')).transportAtom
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

it('holds a save for a stalled download of its rules for 3 seconds, and the next one not at all', async () => {
  vi.useFakeTimers()
  vi.doMock('./validator', () => new Promise(() => {}))
  const fetch = refusing()
  vi.stubGlobal('fetch', fetch)

  const saved = save()
  await vi.advanceTimersByTimeAsync(2_900)
  expect(fetch).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(100)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(await saved).toMatchObject({ code: Code.InvalidArgument })

  void save()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('reports a download that fails after the save has gone out', async () => {
  vi.useFakeTimers()
  let fail!: (error: Error) => void
  vi.doMock(
    './validator',
    () =>
      new Promise((_, reject) => {
        fail = reject
      }),
  )
  vi.stubGlobal('fetch', refusing())

  const saved = save()
  await vi.advanceTimersByTimeAsync(3_000)
  await saved
  expect(captureException).not.toHaveBeenCalled()
  fail(new TypeError('Failed to fetch dynamically imported module'))
  await vi.advanceTimersByTimeAsync(0)

  expect(captureException).toHaveBeenCalledTimes(1)
})
