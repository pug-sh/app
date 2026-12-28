import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import type { Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { size } from '@/test/annotations-rpc'
import {
  burstNote,
  findChips,
  lineChart,
  may,
  openNotes,
  personNote,
  pugNote,
  RISING,
  renderChart,
  renderPage,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import { contentNote, surgeNote } from '@/test/pug-notes'
import NotesPage from '../../notes/index.page'
import { writePeriod } from '../../notes/period'
import { NotesPrint } from './notes-print'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const { trackEvent, trackFeature } = vi.hoisted(() => ({ trackEvent: vi.fn(), trackFeature: vi.fn() }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent,
  trackFeature,
}))

const go = (path: string) => window.history.replaceState(null, '', path)
// The Notes page, over all time.
const renderNotesPage = (notes: Annotation[]) => {
  go('/p/p1/notes')
  writePeriod(undefined)
  return renderPage(OrgRole.VIEWER, notes, <NotesPage />)
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
  go('/p/p1/overview')
})
afterEach(() => {
  vi.useRealTimers()
  go('/')
})

const SALE = personNote('Sale', '2026-05-01T09:00:00Z')
const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z')
const BOTS = burstNote('Bots', '2026-05-03T09:00:00Z')

describe('opening a note', () => {
  const drawer = () => screen.getByRole('dialog')
  const press = (name: string | RegExp) => fireEvent.click(within(drawer()).getByRole('button', { name }))
  const close = async () => {
    fireEvent.keyDown(drawer(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
  // The kinds counted as opened, in order.
  const opened = () =>
    trackFeature.mock.calls.filter(([{ featureId }]) => featureId === 'notes.open').map(([, { noteKind }]) => noteKind)

  it.each<[string, Annotation, string]>([
    ["a person's", LAUNCH, 'person'],
    ['a burst', BOTS, 'burst'],
    ["a kind this build doesn't know", pugNote('Launch', '2026-05-02T00:00:00Z', 99 as Origin), 'unspecified'],
  ])('counts its kind, and nothing it says: %s', async (_name, note, noteKind) => {
    await renderChart(OrgRole.VIEWER, [note])

    await openNotes(new RegExp(`^${note.text}`))

    expect(trackFeature.mock.calls).toEqual([[{ featureId: 'notes.open', featureName: 'Open note' }, { noteKind }]])
  })

  it('counts a list of them once, then each one read from it', async () => {
    // Close enough in time to share a chip.
    const stack = [
      burstNote('Bots', '2026-05-02T10:40:00Z'),
      personNote('Ship', '2026-05-02T10:00:00Z'),
      personNote('Fix', '2026-05-02T10:20:00Z'),
    ]
    await renderChart(OrgRole.VIEWER, stack)

    await openNotes(/^3 notes/)
    press(/Ship/)
    press('Back to 3 notes')
    press(/Bots/)

    expect(opened()).toEqual(['several', 'person', 'burst'])
  })

  it('counts each time, whether or not the last one was closed', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH, BOTS])
    const [launch, bots] = await findChips()

    fireEvent.click(launch)
    await screen.findByRole('dialog', { name: 'Launch' })
    fireEvent.click(bots)
    await screen.findByRole('dialog', { name: 'Bots' })
    await close()
    await openNotes(/^Bots/)

    expect(opened()).toEqual(['person', 'burst', 'burst'])
  })

  it('counts once, whatever is written there before it closes', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    press('Add note')
    press('Cancel')
    press('Edit')
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Relaunch' } })
    press('Save')
    await screen.findByRole('dialog', { name: 'Relaunch' })

    expect(opened()).toEqual(['person'])
  })

  it('counts one opened from either list of the Notes page', async () => {
    await renderNotesPage([LAUNCH, surgeNote('forum.example', 900)])

    fireEvent.click(screen.getByRole('button', { name: 'Launch' }))
    await close()
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'forum.example' }))
    await screen.findByRole('dialog')

    expect(opened()).toEqual(['person', 'traffic_source'])
  })

  it('counts one that a link opens before any chart is drawn', async () => {
    const linked = { ...LAUNCH, id: 'a'.repeat(20) }
    go(`/p/p1/overview?note=${linked.id}`)

    await renderPage(OrgRole.VIEWER, [linked], withNotes(<p>Loading</p>))
    await screen.findByRole('dialog', { name: 'Launch' })

    expect(opened()).toEqual(['person'])
  })
})

it.each([
  ['See events', { featureId: 'notes.see_events', featureName: 'See note events' }],
  ['Open in Insights', { featureId: 'notes.open_insights', featureName: 'Open note in Insights' }],
])("counts %s with the note's kind, and nothing it says", async (name, feature) => {
  await renderChart(OrgRole.VIEWER, [surgeNote('forum.example', 900, undefined, { start: '2026-05-02T00:00:00Z' })])
  const note = within(await openNotes(/^900 visitors from forum\.example/))
  trackFeature.mockClear()

  fireEvent.click(note.getByRole('link', { name }))

  expect(trackFeature.mock.calls).toEqual([[feature, { noteKind: 'traffic_source' }]])
})

describe('the notes a page shows', () => {
  const onPage = (charts: ReactElement) => (
    <>
      {charts}
      <NotesPrint />
    </>
  )
  const chart = withNotes(lineChart(RISING))
  const beside = (second?: ReactElement) => (
    <>
      {chart}
      {second}
    </>
  )
  // Ten days on.
  const LATER = [burstNote('More bots', '2026-05-11T09:00:00Z'), personNote('Fix', '2026-05-12T09:00:00Z')]
  const laterChart = withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13))
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const shown = (noteKind: string, noteCount: number, page = 'overview') => [
    'notes_shown',
    { noteKind, noteCount, page },
  ]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  it('count once for each kind, with how many there are', async () => {
    await renderPage(OrgRole.VIEWER, [SALE, LAUNCH, BOTS], onPage(beside(chart)))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 2), shown('burst', 1)])
  })

  it('count after a second there', async () => {
    await renderPage(OrgRole.VIEWER, [LAUNCH], onPage(chart))
    await wait(900)
    expect(trackEvent).not.toHaveBeenCalled()

    await wait(100)
    expect(trackEvent).toHaveBeenCalledTimes(1)
  })

  it('count on no page left sooner', async () => {
    const { unmount } = await renderPage(OrgRole.VIEWER, [LAUNCH], onPage(chart))
    await wait(900)
    unmount()
    await wait(5_000)

    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('count each kind once a visit, over every range picked', async () => {
    const { redraw } = await renderPage(OrgRole.VIEWER, [LAUNCH, ...LATER], onPage(chart))
    await wait(1_000)

    await redraw(onPage(laterChart))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 1), shown('burst', 1)])
  })

  it('count as many as there were at first, also where a later chart brings more', async () => {
    const { redraw } = await renderPage(OrgRole.VIEWER, [LAUNCH, ...LATER], onPage(beside()))
    await wait(1_000)

    await redraw(onPage(beside(laterChart)))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 1), shown('burst', 1)])
  })

  it('count once, also where their chart goes and comes back', async () => {
    const { redraw } = await renderPage(OrgRole.VIEWER, [LAUNCH], onPage(chart))
    await wait(1_000)
    await redraw(onPage(<p>Loading</p>))
    await wait(1_000)
    await redraw(onPage(chart))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 1)])
  })

  it('count on the Notes page, which lists them', async () => {
    await renderNotesPage([SALE, LAUNCH, BOTS])
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('burst', 1, 'notes'), shown('person', 2, 'notes')])
  })

  it('count there as the rows it draws, each once', async () => {
    const days = Array.from({ length: 101 }, (_, i) => new Date(Date.UTC(2026, 4, 1 + i)).toISOString())
    const notes = days.map((day, i) => personNote(`Note ${i}`, day))
    // The newest is in the list and under What went wrong. The oldest is past the list's first hundred.
    notes[100].category = Category.INCIDENT
    await renderNotesPage(notes)
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 100, 'notes')])
  })

  it('count there without the ones a long section holds back', async () => {
    const day = (month: number, i: number) => new Date(Date.UTC(2026, month, 1 + i)).toISOString()
    // Older than the hundred the list starts with, so none of them is in it.
    const sources = Array.from({ length: 12 }, (_, i) =>
      surgeNote(`site${i}.example`, 900, undefined, { start: day(2, i) }),
    )
    const films = Array.from({ length: 11 }, (_, i) => contentNote(`Film ${i}`, 900, [], { start: day(2, i) }))
    const listed = Array.from({ length: 100 }, (_, i) => personNote(`Note ${i}`, day(4, i)))
    await renderNotesPage([...sources, ...films, ...listed])
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([
      shown('traffic_source', 10, 'notes'),
      shown('content_launch', 10, 'notes'),
      shown('person', 100, 'notes'),
    ])
  })

  it('count there as a filter leaves them, with the ones above the list', async () => {
    const hours = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 4, 1, i)).toISOString())
    await renderNotesPage([
      ...hours.map((hour, i) => personNote(`Note ${i}`, hour)),
      personNote('Newsletter', '2026-05-03T09:00:00Z', { category: Category.CAMPAIGN }),
      personNote('Checkout failed', '2026-05-04T09:00:00Z', { category: Category.INCIDENT }),
      surgeNote('forum.example', 900),
    ])
    fireEvent.click(screen.getByRole('button', { name: /^notes/ }))
    await wait(0)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'Campaign' }))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('traffic_source', 1, 'notes'), shown('person', 2, 'notes')])
  })

  // Each time, the page puts together a new list of the notes it draws.
  it('count there a second after they came, also where the page is drawn again meanwhile', async () => {
    const { redraw } = await renderNotesPage([LAUNCH])
    await wait(600)
    await redraw(<NotesPage />)
    await wait(400)

    expect(trackEvent.mock.calls).toEqual([shown('person', 1, 'notes')])
  })

  // React keeps the page as its address moves from one dashboard to the next.
  it('count again on another dashboard', async () => {
    go('/p/p1/dashboards/d1')
    await renderPage(OrgRole.VIEWER, [LAUNCH], onPage(chart))
    await wait(1_000)

    act(() => go('/p/p1/dashboards/d2'))
    await wait(1_000)

    expect(trackEvent.mock.calls).toEqual([shown('person', 1, 'dashboards'), shown('person', 1, 'dashboards')])
  })
})
