import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AnnotationSchema, ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { annotationsAtom, createAnnotationAtom } from './annotations.atoms'

const { list, createNote, update, del } = vi.hoisted(() => ({
  list: vi.fn(),
  createNote: vi.fn(),
  update: vi.fn(),
  del: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { annotationsRPCAtom: atom({ list, create: createNote, update, delete: del }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})

const note = (id: string) => create(AnnotationSchema, { id, text: id })
const page = (ids: string[], nextPageToken = '') =>
  create(ListResponseSchema, { annotations: ids.map(note), nextPageToken })
const week = { projectId: 'p1', fromMs: Date.UTC(2026, 4, 1), toMs: Date.UTC(2026, 4, 8) }
// n ids, each starting with prefix.
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)

beforeEach(() => {
  vi.resetAllMocks()
})

describe('annotationsAtom', () => {
  it('reads every page', async () => {
    list.mockResolvedValueOnce(page(['a', 'b'], 't1')).mockResolvedValueOnce(page(['c']))
    const read = await createStore().get(annotationsAtom(week))
    expect(read.notes.map(n => n.id)).toEqual(['a', 'b', 'c'])
    expect(read.overflow).toBe(false)
    expect(list).toHaveBeenCalledTimes(2)
    expect(list.mock.calls[0][0]).toMatchObject({ pageSize: 500, pageToken: '' })
    expect(list.mock.calls[1][0]).toMatchObject({ pageSize: 500, pageToken: 't1' })
  })

  // A chart can't show more notes than that usefully, and a window with ten thousand would read for as long as
  // it took to fetch them all.
  it('stops after two pages and says the window holds more', async () => {
    list.mockResolvedValueOnce(page(ids('a', 500), 'p2')).mockResolvedValueOnce(page(ids('b', 500), 'p3'))
    const read = await createStore().get(annotationsAtom(week))
    expect(list).toHaveBeenCalledTimes(2)
    expect(read.notes).toHaveLength(1000)
    expect(read.overflow).toBe(true)
  })

  it('reads a window that ends on its second page whole', async () => {
    list.mockResolvedValueOnce(page(ids('a', 500), 'p2')).mockResolvedValueOnce(page(ids('b', 3)))
    const read = await createStore().get(annotationsAtom(week))
    expect(read.notes).toHaveLength(503)
    expect(read.overflow).toBe(false)
  })

  // The window names its project, so a cached window never holds another project's notes,
  // even while the active project is switching.
  it("reads the window's project", async () => {
    list.mockResolvedValue(page([]))
    await createStore().get(annotationsAtom({ ...week, projectId: 'p2' }))
    expect(list.mock.calls[0][1]).toEqual({ headers: { 'x-project-id': 'p2' } })
  })

  it('one fetch per window', async () => {
    list.mockResolvedValue(page(['a']))
    const store = createStore()
    await store.get(annotationsAtom(week))
    await store.get(annotationsAtom({ ...week }))
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('a write refetches', async () => {
    list.mockResolvedValue(page(['a']))
    createNote.mockResolvedValue({})
    const store = createStore()
    await store.get(annotationsAtom(week))
    await store.set(createAnnotationAtom, { text: 'Launch', startTime: new Date(week.fromMs) })
    expect(createNote.mock.calls[0][1]).toEqual({ headers: { 'x-project-id': 'p1' } })
    await store.get(annotationsAtom(week))
    expect(list).toHaveBeenCalledTimes(2)
  })
})
