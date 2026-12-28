import { create } from '@bufbuild/protobuf'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { size } from '@/test/annotations-rpc'
import {
  chipsDrawn,
  findChips,
  lineChart,
  marker,
  may,
  openComposer,
  pageNote,
  personNote,
  RISING,
  rangeNote,
  renderPage,
  settle,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import { sentence } from '@/test/sentence'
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

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

const LAUNCH = personNote('Launch', '2026-05-01T09:00:00Z', { category: Category.RELEASE })
const SALE = personNote('Sale', '2026-05-02T09:00:00Z', { category: Category.CAMPAIGN })
const OUTAGE = personNote('Outage', '2026-05-03T09:00:00Z', { category: Category.INCIDENT })

const printed = (charts: ReactElement) => (
  <>
    {charts}
    <NotesPrint />
  </>
)
const draw = (notes: Annotation[], charts = withNotes(lineChart(RISING))) =>
  renderPage(OrgRole.MEMBER, notes, printed(charts))

const rows = () => {
  const list = screen.queryByRole('heading', { name: 'Notes' })?.parentElement?.querySelector('ol')
  return [...(list?.children ?? [])] as HTMLElement[]
}
// What each row starts with: its number, then the note's title, which when the note is comes after.
const listed = () => rows().map(row => row.textContent?.replace(/^(\d+\.)(.*?)(Apr|May) \d.*$/, '$1 $2'))
const numbers = () => chipsDrawn().map(chip => chip.dataset.noteNumber)
// The pill of the notes that cover the window.
const pill = () => screen.getByRole('button', { name: /: all of this window$/ })

describe('the list a page prints of its notes', () => {
  it('has them by when each starts, and their chips its numbers', async () => {
    await draw([OUTAGE, LAUNCH, SALE])
    await findChips()
    expect(listed()).toEqual(['1. Launch', '2. Sale', '3. Outage'])
    expect(numbers()).toEqual(['1', '2', '3'])
  })

  it('is for paper alone', async () => {
    await draw([LAUNCH])
    await findChips()
    const list = screen.getByRole('heading', { name: 'Notes' }).parentElement
    expect([...(list?.classList ?? [])]).toEqual(expect.arrayContaining(['hidden', 'print:block']))
  })

  it("says when each is in the project's time zone", async () => {
    const { store } = await draw([LAUNCH])
    await findChips()
    act(() => store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' })))
    expect(rows()[0].textContent).toMatch(/May 1(, 2026)?, 14:30 (IST|GMT\+5:30)/)
  })

  it('has the first by its id of two that start at one time', async () => {
    const at = '2026-05-02T09:00:00Z'
    await draw([personNote('Second', at, { id: 'b' }), personNote('First', at, { id: 'a' })])
    await findChips()
    expect(listed()).toEqual(['1. First', '2. Second'])
  })

  // On paper nothing opens to show it.
  it('has all that a note says', async () => {
    const text = '**Launch** of v2\nOn *every* plan'
    const uri = 'https://www.x.dev/releases/2'
    await draw([personNote(text, '2026-05-01T09:00:00Z', { category: Category.RELEASE, uri })])
    await findChips()

    const [row] = rows()
    expect(listed()).toEqual(['1. Launch of v2'])
    expect(within(row).getByText(sentence(/^May 1(, 2026)?, 09:00 UTC . Ada . Release$/))).toBeTruthy()
    expect(within(row).getByText('every').tagName).toBe('EM')
    expect(within(row).getByRole('link', { name: 'x.dev/releases/2' }).getAttribute('href')).toBe(uri)
  })

  it("has what pug counted under its note's title, and not the sentence it wrote", async () => {
    await draw([pageNote('New page /pricing drew 24 visitors.', '2026-05-01T00:00:00Z', '/pricing')])
    await findChips()
    expect(rows()[0].textContent).toMatch(/^1\.New page \/pricingMay 1.* pug . TrafficVisitors24$/)
  })

  // It is in the page all along, and would ask for each on every visit.
  it('asks no one for the icon of a linked site', async () => {
    await draw([personNote('Launch', '2026-05-01T09:00:00Z', { uri: 'https://x.dev/2' })])
    await findChips()
    const images = rows().flatMap(row => [...row.querySelectorAll('img')].map(image => image.getAttribute('src')))
    expect(images).toEqual([expect.stringMatching(/^\/twemoji\//)])
  })

  it.each<[string, Annotation[], string[], string | undefined]>([
    [
      'that run on',
      [LAUNCH, SALE, personNote('Mail', '2026-05-02T09:10:00Z'), personNote('Ad', '2026-05-02T09:20:00Z'), OUTAGE],
      ['1', '2-4', '5'],
      undefined,
    ],
    // The trial started before the window, and the audit, which covers it, between the two.
    [
      'with a gap',
      [
        rangeNote('Trial', '2026-04-29T09:00:00Z', '2026-05-02T12:00:00Z'),
        rangeNote('Audit', '2026-04-30T09:00:00Z', '2026-05-06T09:00:00Z'),
        personNote('Launch', '2026-05-01T00:20:00Z'),
        personNote('Fix', '2026-05-01T00:40:00Z'),
        OUTAGE,
      ],
      ['1, 3-4', '5'],
      '2',
    ],
  ])('gives a stack all of its numbers: some %s', async (_name, notes, onChips, onPill) => {
    await draw(notes)
    await findChips()
    expect(numbers()).toEqual(onChips)
    if (onPill) expect(pill().dataset.noteNumber).toBe(onPill)
  })

  it('has a note once, with one number, however many charts draw it', async () => {
    const hotfix = personNote('Hotfix', '2026-05-05T09:00:00Z')
    const first = withNotes(lineChart(RISING))
    const second = withNotes(lineChart(startingOn(3, 4, 5)), may(3, 6))
    const both = (
      <>
        {first}
        {second}
      </>
    )
    const { redraw } = await draw([LAUNCH, OUTAGE, hotfix], both)
    await waitFor(() => expect(chipsDrawn()).toHaveLength(4))
    expect(listed()).toEqual(['1. Launch', '2. Outage', '3. Hotfix'])
    expect(numbers()).toEqual(['1', '2', '2', '3'])

    await redraw(printed(second))
    expect(listed()).toEqual(['1. Outage', '2. Hotfix'])
    expect(numbers()).toEqual(['1', '2'])
  })

  it('has one that was just written', async () => {
    const { container } = await draw([OUTAGE])
    await openComposer(container, 2)
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Sale' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await marker(/^Sale/)
    await settle()
    expect(listed()).toEqual(['1. Sale', '2. Outage'])
    expect(numbers()).toEqual(['1', '2'])
  })

  it("has only those that the reader's settings show", async () => {
    const { store } = await draw([LAUNCH, SALE, OUTAGE])
    await findChips()
    act(() => store.set(activeNotesPrefsAtom, { categories: [Category.CAMPAIGN, Category.INCIDENT] }))
    expect(listed()).toEqual(['1. Sale', '2. Outage'])
    expect(numbers()).toEqual(['1', '2'])

    act(() => store.set(activeNotesPrefsAtom, { on: false }))
    expect(screen.queryByRole('heading', { name: 'Notes' })).toBeNull()
  })

  // A page keeps its last result on screen while the next one loads.
  it('has none that no chart has a place for', async () => {
    await draw([personNote('Launch', '2026-05-11T09:00:00Z')], withNotes(lineChart(RISING), may(10, 14)))
    await settle()
    expect(screen.queryByRole('heading', { name: 'Notes' })).toBeNull()
  })

  it('is left out where charts have no notes', async () => {
    await draw([LAUNCH], lineChart(RISING))
    await settle()
    expect(screen.queryByRole('heading', { name: 'Notes' })).toBeNull()
  })
})
