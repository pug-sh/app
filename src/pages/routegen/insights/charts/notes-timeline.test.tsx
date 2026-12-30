import { create } from '@bufbuild/protobuf'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode, use } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { emptyNote } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { categoryColor } from '@/lib/note-categories'
import { rpc, size } from '@/test/annotations-rpc'
import { may, personNote, rangeNote, renderPage, trendsOf } from '@/test/note-charts'
import { speak } from '@/test/speak'
import { AnnotationsProvider, type ChartAnnotations, ChartAnnotationsContext } from './annotations-context'
import { axisLabelWidth } from './helpers'
import { NotesTimeline } from './notes-timeline'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// happy-dom reports every size as 0x0, at which no date fits.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 32 })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-07T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

type Page = Partial<Parameters<typeof AnnotationsProvider>[0]>

let annotations: ChartAnnotations | null = null
const Reader = () => {
  annotations = use(ChartAnnotationsContext)
  return null
}

// The timeline under a chart of the first week of May 2026, in UTC, unless it is given another.
const draw = async (notes: Annotation[], page: Page = {}) => {
  const view = await renderPage(
    OrgRole.MEMBER,
    notes,
    <AnnotationsProvider range={may(1, 8)} granularity={Granularity.DAY} {...page}>
      <NotesTimeline id="timeline" onClose={() => {}} />
      <Reader />
    </AnnotationsProvider>,
  )
  return view
}

// By its id, since an open note hides the rest of the page from a screen reader.
const panel = () => document.getElementById('timeline') as HTMLElement
const row = (name: RegExp) => within(panel()).getByRole('button', { name })
const titles = () => [...panel().querySelectorAll('li')].map(item => item.querySelector('[title]')?.textContent)
// The dates over the plot, from left to right.
const dates = () =>
  [...(panel().querySelector('ul')?.previousElementSibling?.lastElementChild?.querySelectorAll('span') ?? [])].map(
    date => date.textContent ?? '',
  )
// Where the plot has its lines, as parts of its width.
const lines = () =>
  [...(panel().querySelector('li')?.querySelectorAll<HTMLElement>('[aria-hidden] > .border-l') ?? [])].map(
    line => Number.parseFloat(line.style.left) / 100,
  )
const mark = (name: RegExp) => row(name).querySelector<HTMLElement>('[aria-hidden] > :last-child') as HTMLElement

// Has the notes' next read wait until the test lets it go.
const holdNextRead = () => {
  let letGo = () => {}
  const held = new Promise<void>(resolve => {
    letGo = resolve
  })
  const read = rpc.list.getMockImplementation()
  rpc.list.mockImplementationOnce(async window => {
    await held
    return read?.(window)
  })
  return () => act(async () => letGo())
}

const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z', { category: Category.RELEASE })
const SALE = rangeNote('Sale', '2026-05-03T00:00:00Z', '2026-05-05T00:00:00Z', { category: Category.CAMPAIGN })
const OUTAGE = personNote('Outage', '2026-05-06T08:00:00Z', { category: Category.INCIDENT, ongoing: true })

describe('the dates of the timeline', () => {
  it("are days of the chart's own, each at its start", async () => {
    await draw([LAUNCH])
    expect(dates()).toEqual(['May 1', 'May 3', 'May 5', 'May 7'])
    expect(lines().map(at => Math.round(at * 7 * 1000) / 1000)).toEqual([2, 4, 6])
  })

  it("are the project's days, over a change of its clocks too", async () => {
    // Clocks in New York go forward on March 8, 2026, so that day has 23 hours.
    const range = { from: new Date('2026-03-06T05:00:00Z'), to: new Date('2026-03-11T04:00:00Z') }
    const { store } = await draw([], { range })
    rpc.list.mockResolvedValue({ annotations: [personNote('Launch', '2026-03-07T12:00:00Z')], nextPageToken: '' })
    await act(async () =>
      store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'America/New_York' })),
    )
    expect(dates()).toEqual(['Mar 6', 'Mar 7', 'Mar 8', 'Mar 9', 'Mar 10'])
    expect(lines().map(at => Math.round(at * 119 * 1000) / 1000)).toEqual([24, 48, 71, 95])
  })

  it('go by the 24-hour clock in a chart of hours', async () => {
    await draw([LAUNCH], { range: may(2, 3), granularity: Granularity.HOUR })
    expect(dates()).toEqual(['00:00', '05:00', '10:00', '15:00', '20:00'])
  })

  it('go by the day in a chart of hours over several days', async () => {
    await draw([LAUNCH], { range: may(1, 4), granularity: Granularity.HOUR })
    expect(dates()).toEqual(['May 1', 'May 2', 'May 3'])
    expect(lines().map(at => Math.round(at * 3 * 1000) / 1000)).toEqual([1, 2])
  })

  it.each([
    ['en', 800],
    ['en', 180],
    ['pt', 180],
    ['zh', 130],
  ] as const)('never touch each other: %s, %s px', async (language, width) => {
    speak(language)
    Object.assign(size, { width })
    const range = { from: new Date('2026-05-01T14:00:00Z'), to: new Date('2026-05-02T14:00:00Z') }
    await draw([LAUNCH], { range, granularity: Granularity.HOUR })
    expect(dates()).not.toHaveLength(0)
    expect(dates().reduce((taken, date) => taken + axisLabelWidth(date), 0)).toBeLessThanOrEqual(width)
  })
})

describe('the rows of the timeline', () => {
  it("have a note from before the range that is in the chart's first day", async () => {
    await draw([personNote('Early', '2026-05-01T08:00:00Z'), LAUNCH], {
      range: { from: new Date('2026-05-01T10:00:00Z'), to: may(1, 8).to },
    })
    expect(titles()).toEqual(['Early', 'Launch'])
  })

  it('stay while the notes are read again, and the one pressed gets the focus back', async () => {
    await draw([LAUNCH, SALE, OUTAGE])
    const pressed = row(/^Outage/)
    fireEvent.click(pressed)
    const note = within(await screen.findByRole('dialog'))
    const answer = holdNextRead()
    fireEvent.click(note.getByRole('button', { name: 'End now' }))
    await waitFor(() => expect(rpc.list).toHaveBeenCalledTimes(2))
    expect(titles()).toEqual(['Launch', 'Sale', 'Outage'])

    await answer()
    fireEvent.click(note.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.activeElement).toBe(pressed))
  })

  it.each([
    ['the next one', [LAUNCH, SALE, OUTAGE], /^Sale/, /^Outage/],
    ['the one before, after the last', [LAUNCH, SALE], /^Sale/, /^Launch/],
    ['the close button, without another', [SALE], /^Sale/, /^Close$/],
  ])('pass the focus of a deleted note on to %s', async (_to, notes, deleted, next) => {
    await draw(notes)
    fireEvent.click(row(deleted))
    const note = within(await screen.findByRole('dialog'))
    fireEvent.click(note.getByRole('button', { name: 'Delete' }))
    fireEvent.click(note.getByRole('button', { name: 'Delete?' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(row(next)))
  })

  it('have a note that was just saved in its place at once', async () => {
    await draw([LAUNCH, OUTAGE])
    const answer = holdNextRead()
    const saved = annotations?.create({ ...emptyNote(new Date('2026-05-03T09:00:00Z')), text: 'Price change' })
    await waitFor(() => expect(titles()).toHaveLength(3))
    expect(titles()).toEqual(['Launch', 'Price change', 'Outage'])
    await answer()
    await act(async () => void (await saved))
  })

  it('draw a note from a chart of other events faint, as the chart does', async () => {
    const written = (kind: string) => ({ category: Category.RELEASE, chartQuery: trendsOf(kind) })
    const ours = personNote('Ours', '2026-05-02T09:00:00Z', written('purchase'))
    const theirs = personNote('Theirs', '2026-05-03T09:00:00Z', written('signup'))
    await draw([ours, theirs], { chartQuery: trendsOf('purchase') })
    expect(mark(/^Ours/).style.background).toBe(categoryColor(Category.RELEASE))
    expect(mark(/^Theirs/).style.background).not.toBe(mark(/^Ours/).style.background)
  })
})

it('keeps the focus once its notes are shown again', async () => {
  const { store } = await draw([LAUNCH])
  act(() => store.set(activeNotesPrefsAtom, { on: false }))
  const show = row(/^Show notes$/)
  act(() => show.focus())
  fireEvent.click(show)
  expect(titles()).toEqual(['Launch'])
  expect(document.activeElement).toBe(panel())
})
