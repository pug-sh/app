import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { jwtFor } from '@/test/jwt'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({ getFilterSchema }),
  }
})

const { activeProjectAtom, lastOrgIdAtom, rememberLastProjectAtom } = await import('@/data/workspace.atoms')
const { recallSchema, rememberSchema } = await import('@/data/remembered')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const { fetchOverviewSchemaAtom, overviewSchemaAtom, overviewSchemaErrorAtom, prefetchOverviewSchemaAtom } =
  await import('./overview.atoms')

const p1 = create(ProjectSchema, { id: 'p1', displayName: 'P1' })
const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 1n }] })

const restoring = () => {
  const store = createStore()
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(lastOrgIdAtom, 'org-a')
  store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'p1' })
  return store
}

describe('the overview schema prefetch', () => {
  it('answers only the first fetch, and is on screen before that fetch runs', async () => {
    getFilterSchema.mockResolvedValue(schema)
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, 'p1')
    store.set(activeProjectAtom, p1)
    await vi.waitFor(() => expect(store.get(overviewSchemaAtom)).toBe(schema))

    await store.set(fetchOverviewSchemaAtom)
    expect(getFilterSchema).toHaveBeenCalledTimes(1)
    expect(getFilterSchema).toHaveBeenCalledWith({}, { headers: { 'x-project-id': 'p1' } })
    expect(recallSchema('cust-1', 'p1')).toEqual(schema)

    await store.set(fetchOverviewSchemaAtom)
    expect(getFilterSchema).toHaveBeenCalledTimes(2)
  })

  it('waits for a prefetch still in flight rather than asking twice', async () => {
    let land = (_: typeof schema) => {}
    getFilterSchema.mockReturnValue(
      new Promise(resolve => {
        land = resolve
      }),
    )
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, null)
    store.set(activeProjectAtom, p1)

    const fetching = store.set(fetchOverviewSchemaAtom)
    land(schema)
    await fetching

    expect(store.get(overviewSchemaAtom)).toBe(schema)
    expect(getFilterSchema).toHaveBeenCalledTimes(1)
  })

  it('asks again when the prefetch failed before the page adopted it', async () => {
    getFilterSchema.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(schema)
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, null)
    await new Promise(resolve => setTimeout(resolve))
    store.set(activeProjectAtom, p1)

    await store.set(fetchOverviewSchemaAtom)

    expect(store.get(overviewSchemaErrorAtom)).toBeNull()
    expect(store.get(overviewSchemaAtom)).toBe(schema)
    expect(getFilterSchema).toHaveBeenCalledTimes(2)
  })

  it("shows the last visit's list until the answer lands, and keeps that for the next", async () => {
    let land = (_: typeof schema) => {}
    getFilterSchema.mockReturnValue(new Promise(resolve => (land = resolve)))
    const lastVisit = create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup', count: 3n }] })
    rememberSchema('cust-1', 'p1', lastVisit)
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, null)
    store.set(activeProjectAtom, p1)
    expect(store.get(overviewSchemaAtom)).toEqual(lastVisit)

    const fetching = store.set(fetchOverviewSchemaAtom)
    expect(store.get(overviewSchemaAtom)).toEqual(lastVisit)
    land(schema)
    await fetching

    expect(store.get(overviewSchemaAtom)).toBe(schema)
    expect(recallSchema('cust-1', 'p1')).toEqual(schema)
    expect(getFilterSchema).toHaveBeenCalledTimes(1)
  })

  it("keeps the last visit's list up when the answer doesn't come", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getFilterSchema.mockRejectedValue(new Error('offline'))
    rememberSchema('cust-1', 'p1', schema)
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, null)
    store.set(activeProjectAtom, p1)

    await store.set(fetchOverviewSchemaAtom)

    expect(store.get(overviewSchemaAtom)).toEqual(schema)
    expect(store.get(overviewSchemaErrorAtom)).toBeNull()
  })

  it('leaves alone a project the bootstrap will not restore', () => {
    const store = restoring()
    store.set(prefetchOverviewSchemaAtom, 'p2')
    expect(getFilterSchema).not.toHaveBeenCalled()
  })
})
