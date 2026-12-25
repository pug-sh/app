import { create } from '@bufbuild/protobuf'
import { timestampMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type ListRequest, ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { rpc, size } from '@/test/annotations-rpc'
import {
  burstNote,
  chipsDrawn,
  findChips,
  hover,
  lineChart,
  may,
  personNote,
  plotOf,
  RISING,
  renderPage,
  serveNotes,
  settle,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import { NotesControl } from './notes-control'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const BOTS = burstNote('Bots', '2026-05-01T09:00:00Z')
const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z', { category: Category.RELEASE })
const OUTAGE = personNote('Outage', '2026-05-03T09:00:00Z', { category: Category.INCIDENT })
const PLAIN = personNote('Plain', '2026-05-11T09:00:00Z')
const SHIP = personNote('Ship', '2026-05-12T09:00:00Z', { category: Category.RELEASE })
const NOTES = [BOTS, LAUNCH, OUTAGE, PLAIN, SHIP]

// A page of two charts over windows of their own, each with a read of its own.
const PAGE = (
  <>
    <NotesControl />
    {withNotes(lineChart(RISING))}
    {withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13))}
  </>
)
const readsFirstChart = ({ startTime }: ListRequest) => startTime && timestampMs(startTime) < Date.UTC(2026, 4, 5)

const chip = () => screen.getByText('notes').closest('button') as HTMLButtonElement
// What the chip says of the notes, beside its name.
const says = () => chip().textContent?.replace('notes', '')
const open = async () => {
  fireEvent.click(chip())
  return within(await screen.findByRole('dialog'))
}
const turn = () => fireEvent.click(screen.getByRole('switch', { name: 'Show notes' }))
const check = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }))
const drawn = () => chipsDrawn().map(note => note.getAttribute('aria-label')?.split(',')[0])
const plotHeight = (container: HTMLElement) => Number(plotOf(container).querySelector('rect')?.getAttribute('height'))
const toasts = () => document.querySelectorAll('[data-sonner-toast]')

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('leads to every note, for a reader too', async () => {
  await renderPage(OrgRole.VIEWER, NOTES, PAGE)
  const menu = await open()
  expect(menu.getByRole('link', { name: 'See all notes' }).getAttribute('href')).toBe('/p/p1/notes')
})

describe('notes turned off', () => {
  it('off drops the rail', async () => {
    const { container } = await renderPage(OrgRole.MEMBER, NOTES, PAGE)
    await findChips()
    expect([says(), plotHeight(container)]).toEqual(['On', 318])

    await open()
    turn()

    expect([says(), plotHeight(container)]).toEqual(['Off', 352])
    expect(document.querySelector('[data-chart-notes]')).toBeNull()
    hover(container, 2)
    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(screen.queryByText('Launch')).toBeNull()
  })

  it('come back as they were', async () => {
    const { container } = await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await open()
    check('Release')
    turn()
    expect(drawn()).toEqual([])

    turn()

    expect([says(), plotHeight(container), drawn()]).toEqual(['Release', 318, ['Launch', 'Ship']])
    expect(rpc.list).toHaveBeenCalledTimes(2)
  })

  it("don't say that there are too many either", async () => {
    rpc.list.mockResolvedValue(create(ListResponseSchema, { nextPageToken: 'more' }))
    await renderPage(OrgRole.VIEWER, undefined, PAGE)
    expect(await screen.findAllByText(/^Showing only the earliest notes/)).toHaveLength(2)
    await open()

    turn()

    expect(screen.queryByText(/^Showing only the earliest notes/)).toBeNull()
  })

  // Neither does anything then.
  it('take no filters', async () => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await open()
    turn()
    const isOff = (name: string) => screen.getByRole('checkbox', { name }).hasAttribute('data-disabled')
    expect(['Release', 'People'].map(isOff)).toEqual([true, true])
  })
})

describe('a filter', () => {
  it('a category filter hides other notes on every chart', async () => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await waitFor(() => expect(drawn()).toEqual(['Bots', 'Launch', 'Outage', 'Plain', 'Ship']))

    await open()
    check('Release')
    expect(drawn()).toEqual(['Launch', 'Ship'])

    check('Incident')
    expect(drawn()).toEqual(['Launch', 'Outage', 'Ship'])

    check('Release')
    check('Incident')
    expect(drawn()).toEqual(['Bots', 'Launch', 'Outage', 'Plain', 'Ship'])
  })

  it.each([
    ['No category', ['Plain']],
    ['People', ['Launch', 'Outage', 'Plain', 'Ship']],
    ['pug', ['Bots']],
  ])('leaves the notes of %s', async (name, left) => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await findChips()
    await open()

    check(name)

    expect([says(), drawn()]).toEqual([name, left])
  })

  it('is told by how many there are, past one', async () => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await findChips()
    await open()

    check('Release')
    check('Incident')
    check('pug')

    expect([says(), drawn()]).toEqual(['3 filters', []])
  })

  // With nothing checked, a list of unchecked boxes would read as none.
  it('says that all show while nothing is picked, and takes one press to come back to that', async () => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    await findChips()
    const control = await open()
    const all = (name: string) => within(control.getByRole('group', { name })).queryByText('All')
    expect([all('Categories'), all('Written by')].map(Boolean)).toEqual([true, true])
    check('Release')
    check('Incident')
    check('People')
    expect([all('Categories'), all('Written by')].map(Boolean)).toEqual([false, false])

    const categories = within(control.getByRole('group', { name: 'Categories' }))
    fireEvent.click(categories.getByRole('button', { name: 'Show all' }))

    expect([says(), drawn()]).toEqual(['People', ['Launch', 'Outage', 'Plain', 'Ship']])
    expect(all('Categories')).toBeTruthy()
  })

  // Firefox, like these tests, would leave it on the page once the button it was on is gone.
  it("keeps the keyboard's focus in the control when it is taken off", async () => {
    await renderPage(OrgRole.VIEWER, NOTES, PAGE)
    const control = await open()
    check('Release')
    const showAll = control.getByRole('button', { name: 'Show all' })
    act(() => showAll.focus())

    fireEvent.click(showAll)

    expect(showAll.isConnected).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Notes' }))
  })
})

describe('notes that fail to load', () => {
  const failsOnce = () => {
    rpc.list.mockImplementation(async (window: ListRequest) => {
      if (readsFirstChart(window)) throw new Error('unavailable')
      return create(ListResponseSchema, { annotations: [SHIP] })
    })
  }

  it('a failed read says Notes unavailable in the control, and no toast', async () => {
    render(<Toaster />)
    rpc.list.mockRejectedValue(new Error('unavailable'))
    const { container } = await renderPage(OrgRole.VIEWER, undefined, PAGE)

    await waitFor(() => expect(says()).toBe('Unavailable'))
    expect((await open()).getByText('Notes unavailable')).toBeTruthy()
    // Their room stays, so that nothing moves when they do load.
    expect(plotHeight(container)).toBe(318)
    await settle()
    expect(toasts()).toHaveLength(0)
  })

  // The chart without them looks like one that has none.
  it('are told of while one chart is without them', async () => {
    failsOnce()
    const { redraw } = await renderPage(OrgRole.VIEWER, undefined, PAGE)
    await waitFor(() => expect(drawn()).toEqual(['Ship']))
    expect(says()).toBe('Unavailable')

    await redraw(
      <>
        <NotesControl />
        {null}
        {withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13))}
      </>,
    )

    expect([says(), drawn()]).toEqual(['On', ['Ship']])
  })

  it('are read again when asked', async () => {
    failsOnce()
    await renderPage(OrgRole.VIEWER, undefined, PAGE)
    const control = await open()
    await waitFor(() => expect(says()).toBe('Unavailable'))
    const again = control.getByRole('button', { name: 'Try again' })

    const refusals: (() => void)[] = []
    rpc.list.mockImplementation(
      () => new Promise((_resolve, reject) => refusals.push(() => reject(new Error('unavailable')))),
    )
    fireEvent.click(again)
    await settle()
    // It says so until they are there, and takes no second press meanwhile.
    expect([says(), again.getAttribute('aria-disabled')]).toEqual(['Unavailable', 'true'])
    fireEvent.click(again)
    await settle()
    expect(refusals).toHaveLength(2)

    serveNotes(NOTES)
    await act(async () => refusals.forEach(refuse => refuse()))
    await waitFor(() => expect(again.getAttribute('aria-disabled')).toBe('false'))
    expect(says()).toBe('Unavailable')

    fireEvent.click(again)
    await waitFor(() => expect(says()).toBe('On'))
    expect(drawn()).toEqual(['Bots', 'Launch', 'Outage', 'Plain', 'Ship'])
    expect(control.queryByText('Notes unavailable')).toBeNull()
  })

  it("keep the keyboard's focus in the control once they are read", async () => {
    failsOnce()
    await renderPage(OrgRole.VIEWER, undefined, PAGE)
    const control = await open()
    const again = await control.findByRole('button', { name: 'Try again' })
    act(() => again.focus())

    serveNotes(NOTES)
    fireEvent.click(again)

    await waitFor(() => expect(again.isConnected).toBe(false))
    // An effect moves it, which can be a moment after the button has gone.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Notes' })))
  })

  it('are nothing to tell of while they are off', async () => {
    rpc.list.mockRejectedValue(new Error('unavailable'))
    await renderPage(OrgRole.VIEWER, undefined, PAGE)
    await waitFor(() => expect(says()).toBe('Unavailable'))
    const control = await open()

    turn()

    expect(says()).toBe('Off')
    expect(control.queryByText('Notes unavailable')).toBeNull()
  })
})
