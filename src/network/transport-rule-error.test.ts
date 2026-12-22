import { getDefaultStore } from 'jotai'
import { expect, it, vi } from 'vitest'
import { AnnotationsService } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

const captureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  captureException,
}))

// What the browser makes of a rule that names an enum the registry lacks.
vi.mock('@bufbuild/protovalidate', async importOriginal => {
  const actual = await importOriginal<typeof import('@bufbuild/protovalidate')>()
  return {
    ...actual,
    createValidator: () => ({
      validate: (_schema: unknown, message: unknown) => ({
        kind: 'error',
        message,
        error: new actual.RuntimeError('unresolved attribute'),
      }),
    }),
  }
})

const { transportAtom } = await import('./transport')
// A save goes out unchecked when this takes 3 seconds, which its first load can on a busy machine.
await import('./validator')

it('reports a request whose rules it could not evaluate, naming the method', async () => {
  const error = await getDefaultStore()
    .get(transportAtom)
    .unary(AnnotationsService.method.create, undefined, undefined, undefined, { text: 'Launch' })
    .catch((e: unknown) => e)

  expect(error).toMatchObject({ cause: { name: 'RuntimeError', message: 'unresolved attribute' } })
  expect(captureException).toHaveBeenCalledTimes(1)
  expect(captureException.mock.calls[0][0]).toBe(error)
  expect(captureException.mock.calls[0][1]).toEqual({
    tags: { rpc: 'dashboard.annotations.v1.AnnotationsService/Create' },
  })
})
