import { Code, createClient } from '@connectrpc/connect'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardsService } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightsService } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfilesService } from '@/api/genproto/shared/profiles/v1/profiles_pb'

// A server from before filters by visits reads one as a filter by each event itself, and answers. Only what it says of its
// own version tells.

const { AUTO, SESSION_ENTRY, SESSION_EXIT } = PropertySource

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const withInsights = (minor: number) => () => json({ packages: [{ name: 'shared.insights.v1', minor }] })

// A server that says this of itself, one answer after the other, and the names of the calls it got.
const serve = (...answers: (() => Response)[]) => {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const call = url.slice(url.lastIndexOf('/') + 1)
    calls.push(call)
    if (call === 'CheckCompatibility') return (answers.length > 1 ? answers.shift() : answers[0])?.()
    if (call !== 'List') return json({})
    // A stream of nothing: its last envelope, which is a flag byte and a four-byte length before the message.
    const end = new Uint8Array([2, 0, 0, 0, 2, ...new TextEncoder().encode('{}')])
    return new Response(end, { headers: { 'content-type': 'application/connect+json' } })
  })
  return calls
}

const by = (source: PropertySource, value = 'google') => ({
  filters: [{ property: '$utmSource', source, operator: FilterOperator.EQUALS, value }],
})
const chartBy = (source: PropertySource, value?: string) => ({ filterGroups: [by(source, value)] })

// What was asked before is forgotten with the module.
const connect = async () => {
  vi.resetModules()
  const { transportAtom } = await import('./transport')
  const { useLacksVisits } = await import('@/hooks/use-lacks-visits')
  const { getDefaultStore } = await import('jotai')
  const transport = getDefaultStore().get(transportAtom)
  const insights = createClient(InsightsService, transport)
  return {
    useLacksVisits,
    chart: (source: PropertySource, value?: string) => insights.query({ spec: chartBy(source, value) }),
    save: (source: PropertySource) => {
      const content = { case: 'insight' as const, value: { spec: chartBy(source) } }
      return createClient(DashboardsService, transport).upsert({ tiles: [{ content }] })
    },
    people: async (source: PropertySource, value?: string) => {
      const eventCondition = { event: { kind: 'purchase' }, propertyFilters: by(source, value).filters }
      await createClient(ProfilesService, transport).list({ eventCondition })[Symbol.asyncIterator]().next()
    },
  }
}

const REFUSED = { code: Code.FailedPrecondition, rawMessage: "This server can't filter by visits yet" }

beforeEach(() => {
  // The checks of a save have tests of their own.
  vi.doMock('./load-validator', () => ({ loadValidator: async () => undefined }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('./load-validator')
})

describe('a filter by visits', () => {
  it('reaches a server that knows visits, which is asked for that once', async () => {
    const calls = serve(withInsights(26))
    const { chart, people, save } = await connect()
    await Promise.all([chart(SESSION_ENTRY), chart(SESSION_EXIT)])
    await people(SESSION_ENTRY)
    await save(SESSION_EXIT)
    expect(calls).toEqual(['CheckCompatibility', 'Query', 'Query', 'List', 'Upsert'])
  })

  it.each(['chart', 'save', 'people'] as const)('never reaches one from before them: %s', async request => {
    const calls = serve(withInsights(25))
    const server = await connect()
    await expect(server[request](SESSION_ENTRY)).rejects.toMatchObject(REFUSED)
    await expect(server[request](SESSION_EXIT)).rejects.toMatchObject(REFUSED)
    expect(calls).toEqual(['CheckCompatibility'])
  })

  it('never reaches one that is too old to say how old it is', async () => {
    const calls = serve(() => new Response('404 page not found', { status: 404 }))
    const { chart } = await connect()
    await expect(chart(SESSION_ENTRY)).rejects.toMatchObject(REFUSED)
    expect(calls).toEqual(['CheckCompatibility'])
  })

  it('waits for an answer, and asks again after none', async () => {
    const calls = serve(() => json({ code: 'unavailable', message: 'down' }, 503), withInsights(26))
    const { chart } = await connect()
    await expect(chart(SESSION_ENTRY)).rejects.toMatchObject({ code: Code.Unavailable })
    await chart(SESSION_ENTRY)
    expect(calls).toEqual(['CheckCompatibility', 'CheckCompatibility', 'Query'])
  })

  it('tells an open page whose own question got no answer, once another gets one', async () => {
    const calls = serve(() => json({ code: 'unavailable', message: 'down' }, 503), withInsights(25))
    const { chart, useLacksVisits } = await connect()
    const { result } = renderHook(() => useLacksVisits(true))
    await expect(chart(SESSION_ENTRY)).rejects.toMatchObject({ code: Code.Unavailable })
    expect(result.current).toBe(false)

    await expect(chart(SESSION_ENTRY)).rejects.toMatchObject(REFUSED)
    await waitFor(() => expect(result.current).toBe(true))
    expect(calls).toEqual(['CheckCompatibility', 'CheckCompatibility'])
  })
})

// The last two are values that read like a filter by visits.
it.each(['google', 'PROPERTY_SOURCE_SESSION_ENTRY', '"source":"PROPERTY_SOURCE_SESSION_ENTRY"'])(
  'asks a server nothing more for any other filter, such as one by %s',
  async value => {
    const calls = serve(withInsights(25))
    const { chart, people } = await connect()
    await chart(AUTO, value)
    await people(AUTO, value)
    expect(calls).toEqual(['Query', 'List'])
  },
)
