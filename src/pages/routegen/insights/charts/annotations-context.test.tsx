import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, render, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { StrictMode, use, useEffect } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  AnnotationSchema,
  CreateResponseSchema,
  type ListResponse,
  ListResponseSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { emptyNote } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import { AnnotationsProvider, type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'

const { list, createNote, update } = vi.hoisted(() => ({ list: vi.fn(), createNote: vi.fn(), update: vi.fn() }))

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  return { ...actual, annotationsRPCAtom: atom({ list, create: createNote, update, delete: vi.fn() }) }
})

const FROM = new Date('2026-05-01T00:00:00Z')
const TO = new Date('2026-05-08T00:00:00Z')

const notesPage = (...texts: string[]) =>
  create(ListResponseSchema, { annotations: texts.map(text => create(AnnotationSchema, { id: text, text })) })

const projectStore = () => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1' }))
  return store
}

// Lists the notes the provider hands its charts.
function Notes() {
  const annotations = use(ChartAnnotationsContext)
  return (
    <ul>
      {annotations?.notes.map(n => (
        <li key={n.id}>{n.text}</li>
      ))}
    </ul>
  )
}

// Says whether the charts inside have notes to draw at all.
function Shown() {
  const annotations = use(ChartAnnotationsContext)
  if (annotations?.failed) return <p>notes failed to load</p>
  return <p>{annotations ? 'notes context' : 'no notes context'}</p>
}

// Hands a test the provider's writes.
let annotations: ChartAnnotations | null = null
function Writer() {
  annotations = use(ChartAnnotationsContext)
  return null
}

beforeEach(() => {
  vi.resetAllMocks()
  createNote.mockResolvedValue(create(CreateResponseSchema))
})

describe('AnnotationsProvider', () => {
  it("lists the notes over the provider's window", async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const { findByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
        </AnnotationsProvider>
      </Provider>,
    )

    await findByText('Launch')
    const req = list.mock.calls[0][0]
    expect(timestampDate(req.startTime)).toEqual(FROM)
    expect(timestampDate(req.endTime)).toEqual(TO)
  })

  // A chart starts at its window's start floored to a whole bucket in the project's zone, so a note saved to
  // its first bucket sits before the window: listing from the window's own start never read it back.
  it("lists from the start of its charts' first bucket", async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const store = projectStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' }))
    const { findByText } = render(
      <Provider store={store}>
        <AnnotationsProvider range={{ from: new Date('2026-05-01T10:30:00Z'), to: TO }} granularity={Granularity.DAY}>
          <Notes />
        </AnnotationsProvider>
      </Provider>,
    )

    await findByText('Launch')
    // 16:00 on May 1 in Kolkata, floored to that day's midnight there.
    expect(timestampDate(list.mock.calls[0][0].startTime)).toEqual(new Date('2026-04-30T18:30:00Z'))
  })

  // Intl throws on a zone newer than the browser, where the charts' labels tell UTC.
  it.each([
    ['Asia/Kolkata', 'Asia/Kolkata'],
    ['Mars/Phobos', 'UTC'],
  ])("has the times of a project's notes in %s told in %s", (reportingTimezone, timeZone) => {
    list.mockResolvedValue(notesPage())
    const store = projectStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone }))
    render(
      <Provider store={store}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Writer />
        </AnnotationsProvider>
      </Provider>,
    )

    expect(annotations?.timeZone).toBe(timeZone)
  })

  // A chart's query keeps its window's own start when flooring it would pass the granularity's cap, but the
  // chart still draws the whole first bucket, so its notes start there.
  it("lists from the first bucket's start at the query's cap", async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const store = projectStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'UTC' }))
    const { findByText } = render(
      <Provider store={store}>
        <AnnotationsProvider
          range={{ from: new Date('2025-05-01T12:00:00Z'), to: new Date('2026-05-01T12:00:00Z') }}
          granularity={Granularity.DAY}
        >
          <Notes />
        </AnnotationsProvider>
      </Provider>,
    )

    await findByText('Launch')
    // A year by the day: from midnight the query would run past its 365 days, and the chart starts there anyway.
    expect(timestampDate(list.mock.calls[0][0].startTime)).toEqual(new Date('2025-05-01T00:00:00Z'))
  })

  it('fetches once for two providers over the same window', async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const { findAllByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
        </AnnotationsProvider>
        <AnnotationsProvider range={{ from: new Date(FROM), to: new Date(TO) }} granularity={Granularity.DAY}>
          <Notes />
        </AnnotationsProvider>
      </Provider>,
    )

    expect(await findAllByText('Launch')).toHaveLength(2)
    expect(list).toHaveBeenCalledTimes(1)
  })

  // A live window ends at the minute its page opened, so every visit has a window of its own. Kept, their notes would
  // pile up for as long as the tab is open.
  it("keeps a window's notes only while a chart draws them", async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const store = projectStore()
    const charts = (...keys: string[]) => (
      <Provider store={store}>
        {keys.map(key => (
          <AnnotationsProvider key={key} range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
            <Notes />
          </AnnotationsProvider>
        ))}
      </Provider>
    )
    const { rerender, findAllByText, queryByText } = render(charts('a', 'b'))
    expect(await findAllByText('Launch')).toHaveLength(2)

    rerender(charts('b', 'c'))
    expect(await findAllByText('Launch')).toHaveLength(2)
    expect(list).toHaveBeenCalledTimes(1)

    rerender(charts())
    expect(queryByText('Launch')).toBeNull()
    rerender(charts('d'))
    expect(await findAllByText('Launch')).toHaveLength(1)
    expect(list).toHaveBeenCalledTimes(2)
  })

  // StrictMode mounts each chart twice. Its window outlives the first unmount, so a chart that joins later shares the
  // read instead of making its own.
  it('fetches once for a chart that joins a window first mounted in StrictMode', async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const store = projectStore()
    const charts = (...keys: string[]) => (
      <StrictMode>
        <Provider store={store}>
          {keys.map(key => (
            <AnnotationsProvider key={key} range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
              <Notes />
            </AnnotationsProvider>
          ))}
        </Provider>
      </StrictMode>
    )
    const { rerender, findAllByText } = render(charts('a'))
    expect(await findAllByText('Launch')).toHaveLength(1)

    rerender(charts('a', 'b'))

    expect(await findAllByText('Launch')).toHaveLength(2)
    expect(list).toHaveBeenCalledTimes(1)
  })

  // A dashboard's tiles over one window share its read, and so its failure. The notes control tells of it for them all.
  it('tells every chart over a window that its notes failed to load, and toasts nothing', async () => {
    const error = vi.spyOn(toast, 'error')
    list.mockRejectedValue(new Error('unavailable'))
    const { findAllByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Shown />
        </AnnotationsProvider>
        <AnnotationsProvider range={{ from: new Date(FROM), to: new Date(TO) }} granularity={Granularity.DAY}>
          <Shown />
        </AnnotationsProvider>
      </Provider>,
    )

    expect(await findAllByText('notes failed to load')).toHaveLength(2)
    expect(list).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
  })

  // Picking another range moves the window, and the markers must not blink out while its notes load.
  it('keeps the notes it has while the next window loads', async () => {
    list.mockResolvedValueOnce(notesPage('Launch')).mockReturnValue(new Promise(() => {}))
    const store = projectStore()
    const tree = (to: Date) => (
      <Provider store={store}>
        <AnnotationsProvider range={{ from: FROM, to }} granularity={Granularity.DAY}>
          <Notes />
        </AnnotationsProvider>
      </Provider>
    )
    const { findByText, getByText, rerender } = render(tree(TO))
    await findByText('Launch')

    await act(async () => rerender(tree(new Date(TO.getTime() + 60_000))))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(getByText('Launch')).toBeTruthy()
  })

  // What waits for a write looks for its change in the notes: the drawer shows an edit, and closes on the last one.
  it.each<[string, (notes: ChartAnnotations) => Promise<unknown>]>([
    ['a new note', notes => notes.create({ ...emptyNote(FROM), text: 'Ship' })],
    ['an edit', notes => notes.update(notes.notes[0], { ...emptyNote(FROM), text: 'Ship' }, ['text'])],
    ['a deletion', notes => notes.remove(notes.notes[0])],
  ])('ends %s only once the notes are read again', async (_name, write) => {
    let answer: (read: ListResponse) => void = () => {}
    list.mockResolvedValueOnce(notesPage('Launch')).mockReturnValue(
      new Promise(resolve => {
        answer = resolve
      }),
    )
    const { findByText, getByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
          <Writer />
        </AnnotationsProvider>
      </Provider>,
    )
    await findByText('Launch')
    const ended = vi.fn()

    await act(async () => void (annotations && write(annotations).then(ended)))
    expect(list).toHaveBeenCalledTimes(2)
    expect(ended).not.toHaveBeenCalled()

    await act(async () => answer(notesPage('Ship')))
    expect(ended).toHaveBeenCalledOnce()
    expect(getByText('Ship')).toBeTruthy()
  })

  it('replaces only the fields an edit names', async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const { findByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
          <Writer />
        </AnnotationsProvider>
      </Provider>,
    )
    await findByText('Launch')

    await act(async () => annotations?.update(annotations.notes[0], { ...emptyNote(FROM), text: 'Ship' }, ['text']))

    expect(update.mock.calls[0][0]).toMatchObject({ id: 'Launch', text: 'Ship', updateMask: { paths: ['text'] } })
  })

  // A write reads the notes again. A read that fails must not leave the notes from before the write, as if it
  // never happened: it draws none, as a failed first read does.
  it('draws no notes when the read after a write fails', async () => {
    list.mockResolvedValueOnce(notesPage('Launch')).mockRejectedValue(new Error('unavailable'))
    const { findByText, queryByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
          <Writer />
        </AnnotationsProvider>
      </Provider>,
    )
    await findByText('Launch')

    await act(async () => annotations?.remove(annotations.notes[0]))

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(queryByText('Launch')).toBeNull())
  })

  // Once cached, a failed read answered every later visit to its window.
  it('reads a window that failed to load again on the next visit', async () => {
    list.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(notesPage('Launch'))
    const page = (
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
          <Shown />
        </AnnotationsProvider>
      </Provider>
    )
    const first = render(page)
    await first.findByText('notes failed to load')
    first.unmount()

    expect(await render(page).findByText('Launch')).toBeTruthy()
    expect(list).toHaveBeenCalledTimes(2)
  })

  // A failed read isn't kept for the window: a chart that joins it later, while the first still shows the failure, reads
  // it again instead of taking the failure for a window with no notes.
  it('reads the window again for a chart that joins it after a failed read', async () => {
    list.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(notesPage('Launch'))
    const store = projectStore()
    const charts = (...keys: string[]) => (
      <Provider store={store}>
        {keys.map(key => (
          <AnnotationsProvider key={key} range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
            <Notes />
          </AnnotationsProvider>
        ))}
      </Provider>
    )
    const { rerender, findAllByText } = render(charts('a'))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await act(async () => {})

    rerender(charts('a', 'b'))

    expect(await findAllByText('Launch')).toHaveLength(1)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('reads the window again, once, when a note is written after a failed read', async () => {
    list.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(notesPage('Launch'))
    const { findByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={Granularity.DAY}>
          <Notes />
          <Shown />
          <Writer />
        </AnnotationsProvider>
      </Provider>,
    )
    await findByText('notes failed to load')

    await act(async () => annotations?.create({ ...emptyNote(FROM), text: 'Launch' }))

    expect(await findByText('Launch')).toBeTruthy()
    expect(list).toHaveBeenCalledTimes(2)
  })

  // With no window there is nothing to read the notes over.
  it('draws no notes without a window', async () => {
    const { findByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={undefined} granularity={undefined}>
          <Shown />
        </AnnotationsProvider>
      </Provider>,
    )

    await findByText('no notes context')
    expect(list).not.toHaveBeenCalled()
  })

  // A range that comes or goes changes what the charts draw, never mounts them again.
  it('keeps its charts mounted when the window comes and goes', async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const mounted = vi.fn()
    function Chart() {
      useEffect(() => mounted(), [])
      return <Notes />
    }
    const store = projectStore()
    const tree = (range: { from: Date; to: Date } | undefined) => (
      <Provider store={store}>
        <AnnotationsProvider range={range} granularity={Granularity.DAY}>
          <Chart />
        </AnnotationsProvider>
      </Provider>
    )
    const { findByText, rerender } = render(tree(undefined))
    await act(async () => rerender(tree({ from: FROM, to: TO })))
    await findByText('Launch')
    await act(async () => rerender(tree(undefined)))

    expect(mounted).toHaveBeenCalledTimes(1)
  })

  // An empty list says "no notes" only of a window that has answered.
  it('says while its window has yet to answer', async () => {
    let answer: (read: ListResponse) => void = () => {}
    const asked = new Promise<ListResponse>(resolve => {
      answer = resolve
    })
    list.mockReturnValueOnce(asked).mockReturnValue(new Promise(() => {}))
    const store = projectStore()
    const tree = (to: Date) => (
      <Provider store={store}>
        <AnnotationsProvider range={{ from: FROM, to }} granularity={Granularity.DAY}>
          <Writer />
        </AnnotationsProvider>
      </Provider>
    )
    const { rerender } = render(tree(TO))
    expect(annotations?.loading).toBe(true)

    await act(async () => answer(notesPage()))
    expect(annotations?.loading).toBe(false)

    await act(async () => rerender(tree(new Date(TO.getTime() + 60_000))))
    expect(annotations?.loading).toBe(true)
  })
})

// A page that lists notes instead of drawing them on charts.
describe('AnnotationsProvider for every note', () => {
  const memberStore = () => {
    const store = projectStore()
    store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role: OrgRole.MEMBER }))
    onTestFinished(() => localStorage.clear())
    return store
  }
  const listing = (store: ReturnType<typeof createStore>, to = TO) => (
    <Provider store={store}>
      <AnnotationsProvider range={{ from: FROM, to }} granularity={undefined} all>
        <Notes />
        <Writer />
      </AnnotationsProvider>
    </Provider>
  )

  it('reads them all, beside a chart that takes only some', async () => {
    const pages: Record<string, [note: string, next: string]> = {
      '': ['Launch', '2'],
      2: ['Ship', '3'],
      3: ['Party', ''],
    }
    list.mockImplementation(async ({ pageToken }) => {
      const [note, nextPageToken] = pages[pageToken]
      return create(ListResponseSchema, { ...notesPage(note), nextPageToken })
    })
    const { findAllByText, getAllByText } = render(
      <Provider store={projectStore()}>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={undefined}>
          <Notes />
        </AnnotationsProvider>
        <AnnotationsProvider range={{ from: FROM, to: TO }} granularity={undefined} all>
          <Notes />
        </AnnotationsProvider>
      </Provider>,
    )

    expect(await findAllByText('Party')).toHaveLength(1)
    expect(getAllByText('Ship')).toHaveLength(2)
  })

  // It may hold thousands of notes, which nobody waits for any more.
  it('stops reading a window that another takes the place of', async () => {
    const answers: ((read: ListResponse) => void)[] = []
    list.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const firstOfMore = (text: string) => create(ListResponseSchema, { ...notesPage(text), nextPageToken: 'more' })
    const store = projectStore()
    // StrictMode takes a page away and puts it back, which ends no read.
    const { rerender } = render(<StrictMode>{listing(store)}</StrictMode>)
    await act(async () => answers[0](firstOfMore('Launch')))
    expect(answers).toHaveLength(2)

    rerender(<StrictMode>{listing(store, new Date(TO.getTime() + 60_000))}</StrictMode>)
    expect(answers).toHaveLength(3)
    await act(async () => answers[1](firstOfMore('Ship')))
    expect(answers).toHaveLength(3)

    await act(async () => answers[2](firstOfMore('Launch')))
    expect(answers).toHaveLength(4)
  })

  it('leaves none out, and lets a member add one, with notes turned off on their charts', async () => {
    list.mockResolvedValue(notesPage('Launch'))
    const store = memberStore()
    store.set(activeNotesPrefsAtom, { on: false })
    const { findByText } = render(listing(store))

    await findByText('Launch')
    expect(annotations?.canWrite).toBe(true)
    expect(annotations?.prefs).toEqual({ on: true, categories: [], origins: [] })
  })

  it('never says a note it shows is hidden by the settings of the charts', async () => {
    list.mockResolvedValue(notesPage('Ship'))
    createNote.mockResolvedValue(create(CreateResponseSchema, { annotation: { id: 'Ship', text: 'Ship' } }))
    const store = memberStore()
    store.set(activeNotesPrefsAtom, { categories: [Category.INCIDENT] })
    const { findByText } = render(listing(store))
    await findByText('Ship')

    const unseen = await act(async () => annotations?.create({ ...emptyNote(FROM), text: 'Ship' }))

    expect(unseen).toBeUndefined()
  })
})
