import { getDefaultStore } from 'jotai'
import { expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightsService } from '@/api/genproto/shared/insights/v1/insights_pb'

const captureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  captureException,
}))

// What the browser made of GetPropertyValues' rule before common.v1.PropertySource was registered.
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

it('reports a request whose rules it could not evaluate, naming the method', async () => {
  const error = await getDefaultStore()
    .get(transportAtom)
    .unary(InsightsService.method.getPropertyValues, undefined, undefined, undefined, {
      propertyKey: 'plan',
      source: PropertySource.CUSTOM,
    })
    .catch((e: unknown) => e)

  expect(error).toMatchObject({ cause: { name: 'RuntimeError', message: 'unresolved attribute' } })
  expect(captureException).toHaveBeenCalledTimes(1)
  expect(captureException.mock.calls[0][0]).toBe(error)
  expect(captureException.mock.calls[0][1]).toEqual({
    tags: { rpc: 'shared.insights.v1.InsightsService/GetPropertyValues' },
  })
})
