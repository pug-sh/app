import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AnnotationSchema,
  DeleteRequestSchema,
  ListResponseSchema,
  UpdateRequestSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { refusedBecause } from '@/test/rpc-errors'
import {
  annotationsAtom,
  createAnnotationAtom,
  deleteAnnotationAtom,
  emptyNote,
  endAnnotationAtom,
  updateAnnotationAtom,
} from './annotations.atoms'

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

  // A page that lists a project's notes can show any number, and never takes the part a chart read of the same window.
  it('reads a window whole for a page that lists its notes', async () => {
    const pages: Record<string, ReturnType<typeof page>> = {
      '': page(ids('a', 500), 'p2'),
      p2: page(ids('b', 500), 'p3'),
      p3: page(ids('c', 2)),
    }
    list.mockImplementation(async ({ pageToken }) => pages[pageToken])
    const store = createStore()
    expect((await store.get(annotationsAtom(week))).notes).toHaveLength(1000)
    const read = await store.get(annotationsAtom({ ...week, all: true }))
    expect(read.notes).toHaveLength(1002)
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
    await store.set(createAnnotationAtom, emptyNote(new Date(week.fromMs)))
    expect(createNote.mock.calls[0][1]).toEqual({ headers: { 'x-project-id': 'p1' } })
    await store.get(annotationsAtom(week))
    expect(list).toHaveBeenCalledTimes(2)
  })
})

describe('a write to a note', () => {
  const start = new Date(week.fromMs)
  const read = (etag = '') => create(AnnotationSchema, { id: '0123456789abcdefghij', etag })
  type Write = [
    string,
    typeof update,
    (store: ReturnType<typeof createStore>, note: ReturnType<typeof read>) => unknown,
  ]
  const WRITES: Write[] = [
    [
      'an edit',
      update,
      (store, note) => store.set(updateAnnotationAtom, note, { ...emptyNote(start), text: 'Launch' }, ['text']),
    ],
    ['an end', update, (store, note) => store.set(endAnnotationAtom, note, new Date(week.toMs))],
    ['a deletion', del, (store, note) => store.set(deleteAnnotationAtom, note)],
  ]

  it.each(WRITES)('%s sends the etag it was read with', async (_name, rpc, write) => {
    await write(createStore(), read('7'))

    expect(rpc.mock.calls[0][0]).toMatchObject({ id: '0123456789abcdefghij', etag: '7' })
  })

  // An older server gives none, and an empty one is no etag, which the request's own rules refuse.
  it.each(WRITES)('%s sends none when it was read without', async (_name, rpc, write) => {
    await write(createStore(), read())

    const [request] = rpc.mock.calls[0]
    const refusals = (schema: typeof UpdateRequestSchema | typeof DeleteRequestSchema) =>
      createValidator().validate(schema, create(schema, request)).violations?.map(String)
    expect(request.etag).toBeUndefined()
    expect(refusals(rpc === del ? DeleteRequestSchema : UpdateRequestSchema)).toBeUndefined()
  })

  const readsAfter = async (refusal: Error) => {
    list.mockResolvedValue(page(['a']))
    update.mockRejectedValue(refusal)
    const store = createStore()
    await store.get(annotationsAtom(week))

    await expect(store.set(endAnnotationAtom, read('7'), start)).rejects.toBe(refusal)

    await store.get(annotationsAtom(week))
    return list.mock.calls.length - 1
  }

  it.each([
    ['changed', 'ANNOTATION_CHANGED'],
    ['deleted', 'ANNOTATION_NOT_FOUND'],
  ])('reads the notes again when someone else has %s it', async (_name, reason) => {
    expect(await readsAfter(refusedBecause(reason))).toBe(1)
  })

  it.each([
    ['is refused for what it says', refusedBecause('ANNOTATION_RANGE_INVALID')],
    // The read would fail as well, and take the notes off the charts.
    ["doesn't get through", new Error('unavailable')],
  ])('reads nothing again when it %s', async (_name, refusal) => {
    expect(await readsAfter(refusal)).toBe(0)
  })
})
