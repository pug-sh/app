import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Annotation,
  AnnotationSchema,
  BurstDetailsSchema,
  ListResponseSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installedThemesAtom, themeSelectionAtom } from '@/data/theme.atoms'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AnnotationsProvider } from './annotations-context'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  return { ...actual, annotationsRPCAtom: atom({ list, create: vi.fn(), update: vi.fn(), delete: vi.fn() }) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0; without a real
// size they render nothing, and every assertion that finds no marker would pass vacuously.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

// Three daily buckets in UTC.
const DATA: ChartPoint[] = [
  { date: new Date('2026-05-01T00:00:00Z'), values: [1] },
  { date: new Date('2026-05-02T00:00:00Z'), values: [2] },
  { date: new Date('2026-05-03T00:00:00Z'), values: [3] },
]
const FROM = new Date('2026-05-01T00:00:00Z')
const TO = new Date('2026-05-04T00:00:00Z')

const personNote = (text: string, start: string, author = 'Ada') =>
  create(AnnotationSchema, {
    id: text,
    text,
    origin: Origin.PERSON,
    authorDisplayName: author,
    startTime: timestampFromDate(new Date(start)),
  })

const burstNote = (text: string, start: string) =>
  create(AnnotationSchema, {
    id: text,
    text,
    origin: Origin.BURST,
    startTime: timestampFromDate(new Date(start)),
    endTime: timestampFromDate(new Date(new Date(start).getTime() + 30 * 60_000)),
    burst: create(BurstDetailsSchema, { setupPeakVisitorCount: 3n }),
  })

const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
    })
  }
}

// Renders the line chart for a member or a viewer, inside a provider holding notes, or with no
// provider at all when notes is undefined. Three daily buckets unless told otherwise; redraw gives
// the same chart other buckets.
const renderChart = (
  role: OrgRole,
  notes?: Annotation[],
  { data = DATA, granularity = Granularity.DAY, range = { from: FROM, to: TO } } = {},
) => {
  list.mockResolvedValue(create(ListResponseSchema, { annotations: notes ?? [] }))
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'UTC' }))
  const tree = (points: ChartPoint[]) => {
    const chart = (
      <LineChart
        data={points}
        seriesNames={['page_view']}
        seriesColors={COLORS}
        granularity={granularity}
        timeZone="UTC"
      />
    )
    return (
      <Provider store={store}>
        <TooltipProvider>
          {notes ? (
            <AnnotationsProvider range={range} granularity={granularity}>
              {chart}
            </AnnotationsProvider>
          ) : (
            chart
          )}
        </TooltipProvider>
      </Provider>
    )
  }
  const result = render(tree(data))
  return { ...result, store, redraw: (points: ChartPoint[]) => result.rerender(tree(points)) }
}

// Buckets starting on each of the given days, a value apiece.
const bucketsOn = (...days: string[]): ChartPoint[] =>
  days.map((day, i) => ({ date: new Date(`${day}T00:00:00Z`), values: [i + 1] }))

const noteRow = (text: string) => {
  const row = screen.getByText(text).closest('li')
  if (!row) throw new Error(`no row holds ${text}`)
  return row
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

describe('AnnotationLayer', () => {
  it('draws nothing without a provider', async () => {
    const { container } = renderChart(OrgRole.MEMBER)
    await settle()

    expect(container.querySelector('svg')).not.toBeNull()
    expect(screen.queryAllByTestId('annotation-marker')).toHaveLength(0)
    expect(list).not.toHaveBeenCalled()
  })

  it('draws a marker on each bucket that holds notes', async () => {
    renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Price change', '2026-05-03T09:00:00Z'),
    ])

    expect(await screen.findAllByTestId('annotation-marker')).toHaveLength(2)
  })

  // A count is text, so it is never smaller than the app's 12px. Black reads on a burst's yellow in both modes; the
  // page's own colour, which the other markers use, is near-white in light.
  it("writes a marker's count in 12px, and in black on a burst's yellow", async () => {
    renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Price change', '2026-05-01T10:00:00Z'),
      burstNote('First burst', '2026-05-03T09:00:00Z'),
      burstNote('Second burst', '2026-05-03T10:00:00Z'),
    ])

    const [people, bursts] = await screen.findAllByTestId('annotation-marker')
    expect([people.textContent, bursts.textContent]).toEqual(['2', '2'])
    expect([...people.classList]).toEqual(expect.arrayContaining(['text-xs', 'bg-foreground', 'text-background']))
    expect([...bursts.classList]).toEqual(expect.arrayContaining(['text-xs', 'bg-warning', 'text-black']))
  })

  // The theme sets this fill but no ink for it, so a theme can make it dark, or let the page show through.
  it.each([
    ['white on a dark fill', 'oklch(0.1 0 0)', 'text-white'],
    ['black on a dark fill that lets a light page through', 'oklch(0.1 0 0 / 0.1)', 'text-black'],
  ])("writes a burst's count in %s", async (_, warning, ink) => {
    const { store } = renderChart(OrgRole.VIEWER, [
      burstNote('First burst', '2026-05-03T09:00:00Z'),
      burstNote('Second burst', '2026-05-03T10:00:00Z'),
    ])
    const marker = await screen.findByTestId('annotation-marker')
    const text = JSON.stringify({ version: 1, name: 'Dusk', variants: { light: { colors: { warning } } } })

    act(() => {
      store.set(installedThemesAtom, [{ id: 'installed-dusk', text, hash: 'dusk', installedAt: 0, source: 'file' }])
      store.set(themeSelectionAtom, { light: 'installed-dusk', dark: 'pug' })
    })

    expect([...marker.classList]).toContain(ink)
  })

  it("lists a bucket's notes to a viewer with no way to change them", async () => {
    renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-02T09:00:00Z'),
      burstNote('Bots', '2026-05-02T10:00:00Z'),
    ])

    fireEvent.click(await screen.findByRole('button', { name: /^2 notes/ }))

    expect(await screen.findByText('Launch')).toBeTruthy()
    expect(screen.getByText('Bots')).toBeTruthy()
    for (const name of ['Add note', 'Edit', 'Delete', 'Dismiss']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it("lets a member edit and delete a person's note, dismiss a burst note, and add one", async () => {
    renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-02T09:00:00Z'),
      burstNote('Bots', '2026-05-02T10:00:00Z'),
    ])

    fireEvent.click(await screen.findByRole('button', { name: /^2 notes/ }))

    await screen.findByText('Launch')
    const person = within(noteRow('Launch'))
    expect(person.getByRole('button', { name: 'Edit' })).toBeTruthy()
    expect(person.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(person.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    const burst = within(noteRow('Bots'))
    expect(burst.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
    expect(burst.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add note' })).toBeTruthy()
  })

  it('names who wrote each note on hover', async () => {
    renderChart(OrgRole.VIEWER, [
      burstNote('Bots', '2026-05-02T10:00:00Z'),
      personNote('Old', '2026-05-02T11:00:00Z', ''),
    ])

    fireEvent.mouseEnter(await screen.findByRole('button', { name: /^2 notes/ }))

    expect(await screen.findByText(/pug/)).toBeTruthy()
    expect(screen.getByText(/Former member/)).toBeTruthy()
    expect(screen.getByText('usually at most 3 from this setup in a half hour')).toBeTruthy()
  })

  // The open list hangs off its bucket's cell, so the cell must stay the same element when the bucket's last
  // note goes: a new element in its place leaves the list stranded in the page's corner.
  it("keeps a bucket's cell when its last note is deleted", async () => {
    renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const cell = await screen.findByRole('button', { name: /^1 note/ })
    fireEvent.click(cell)
    await screen.findByText('Launch')
    list.mockResolvedValue(create(ListResponseSchema, { annotations: [] }))

    fireEvent.click(within(noteRow('Launch')).getByRole('button', { name: 'Delete' }))
    fireEvent.click(within(noteRow('Launch')).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('button', { name: /^Add a note, May\s2/ })).toBe(cell)
  })

  // Base UI keeps a popover's payload once it closes and still renders the root's content with it. A weekly
  // chart that narrowed below the remembered bucket named a week that wasn't there, and its label threw,
  // taking the page down.
  it('forgets a closed list whose bucket the chart no longer draws', async () => {
    const weeks = ['2026-05-03', '2026-05-10', '2026-05-17', '2026-05-24', '2026-05-31']
    const { redraw } = renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-25T09:00:00Z')], {
      data: bucketsOn(...weeks),
      granularity: Granularity.WEEK,
      range: { from: new Date('2026-05-03T00:00:00Z'), to: new Date('2026-06-07T00:00:00Z') },
    })
    const cell = await screen.findByRole('button', { name: /^1 note/ })
    fireEvent.click(cell)
    await screen.findByText('Launch')
    fireEvent.click(cell)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await act(async () => redraw(bucketsOn(...weeks.slice(0, 3))))

    expect(screen.getAllByRole('button', { name: /^(Add a note|1 note),/ })).toHaveLength(3)
  })

  // An open list belongs to its bucket, not to a place on the axis: when the buckets change under it, it
  // keeps naming the one it was opened on, along with any note being typed into it.
  it('keeps an open list on its bucket when the buckets change under it', async () => {
    const { redraw } = renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-03T09:00:00Z')])
    fireEvent.click(await screen.findByRole('button', { name: /^1 note, May\s3/ }))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText(/^May\s3(,\s2026)?$/)).toBeTruthy()

    await act(async () => redraw(bucketsOn('2026-05-02', '2026-05-03', '2026-05-04')))

    expect(screen.getByRole('button', { name: /^1 note, May\s3/ }).getAttribute('aria-expanded')).toBe('true')
    expect(within(panel).getByText(/^May\s3(,\s2026)?$/)).toBeTruthy()
    expect(within(panel).getByText('Launch')).toBeTruthy()
  })

  // Base UI keeps a popover open when its trigger unmounts, and while the list is open no bucket shows a hover
  // card. A list whose bucket the chart stops drawing closes, so the other markers' cards come back.
  it('closes an open list whose bucket the chart stops drawing', async () => {
    const { redraw } = renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Ship', '2026-05-03T09:00:00Z'),
    ])
    const cell = await screen.findByRole('button', { name: /^1 note, May\s1/ })
    fireEvent.click(cell)
    await screen.findByRole('dialog')
    await settle()
    expect(cell.getAttribute('aria-expanded')).toBe('true')

    await act(async () => redraw(bucketsOn('2026-05-02', '2026-05-03', '2026-05-04')))
    fireEvent.mouseEnter(screen.getByRole('button', { name: /^1 note, May\s3/ }))

    expect(await screen.findByText('Ship')).toBeTruthy()
  })

  // A page keeps its last result on screen while the next one loads, so for a moment the notes can be another
  // window's. A note goes on a bucket the chart draws or on none, never onto the last one for being later.
  it("keeps a note off a chart that doesn't draw its bucket", async () => {
    const { redraw } = renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-11T09:00:00Z')], {
      range: { from: new Date('2026-05-10T00:00:00Z'), to: new Date('2026-05-13T00:00:00Z') },
    })
    await waitFor(() => expect(list).toHaveBeenCalled())
    await settle()

    expect(screen.getAllByRole('button', { name: /^Add a note,/ })).toHaveLength(3)

    await act(async () => redraw(bucketsOn('2026-05-10', '2026-05-11', '2026-05-12')))
    expect(screen.getByRole('button', { name: /^1 note, May\s11/ })).toBeTruthy()
  })

  // The last bucket runs to its own end, by the chart's granularity: a weekly chart keeps a note from late in
  // its last week.
  it('keeps a note from late in the last bucket on it', async () => {
    renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-22T09:00:00Z')], {
      data: bucketsOn('2026-05-03', '2026-05-10', '2026-05-17'),
      granularity: Granularity.WEEK,
      range: { from: new Date('2026-05-03T00:00:00Z'), to: new Date('2026-05-24T00:00:00Z') },
    })

    expect(await screen.findByRole('button', { name: /^1 note/ })).toBeTruthy()
  })

  // A chart with no notes has only empty cells, so the keyboard needs one of them to add the first note. The
  // rail is one tab stop, with the arrow keys moving along it, rather than a stop on every bucket.
  it('lets the keyboard reach an empty chart and move along it', async () => {
    renderChart(OrgRole.MEMBER, [])
    const cells = await screen.findAllByRole('button', { name: /^Add a note/ })
    const stops = cells.filter(cell => cell.tabIndex === 0)
    expect(stops).toHaveLength(1)

    act(() => stops[0].focus())
    fireEvent.keyDown(stops[0], { key: 'ArrowRight' })

    // Base UI moves the focus a microtask after the key.
    await waitFor(() => expect(document.activeElement).toBe(cells[cells.indexOf(stops[0]) + 1]))
  })

  it('gives a viewer no cell where no notes are', async () => {
    renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    expect(await screen.findByRole('button', { name: /^1 note/ })).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: /^Add a note/ })).toHaveLength(0)
  })

  // A daily chart names its buckets by day, as its own hover does, rather than by the midnight each starts at.
  // The year shows once the date falls outside the current one.
  it('names each bucket the way the chart does', async () => {
    renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.click(await screen.findByRole('button', { name: /^1 note, May\s2(,\s2026)?$/ }))

    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText(/^May\s2(,\s2026)?$/)).toBeTruthy()
    // A note keeps its own moment.
    expect(within(panel).getByText(/May 2, 09:00/)).toBeTruthy()
  })

  // A screen reader says the list's name as it opens, so the name is the bucket's, and it changes with the bucket
  // when another is picked while the list is open.
  it('names an open list after its bucket', async () => {
    renderChart(OrgRole.MEMBER, [])
    const [first, second] = await screen.findAllByRole('button', { name: /^Add a note/ })

    fireEvent.click(first)
    expect(await screen.findByRole('dialog', { name: /^May\s1(,\s2026)?$/ })).toBeTruthy()
    // The date is a label, at a label's weight. The app's headings carry none.
    expect(screen.queryByRole('heading')).toBeNull()

    fireEvent.click(second)
    expect(await screen.findByRole('dialog', { name: /^May\s2(,\s2026)?$/ })).toBeTruthy()
  })

  // The card opens the moment the pointer reaches a marker and slides up over the 14 px rail, so for its first
  // frames its arrow covers the marker: a card that took the pointer would swallow a quick click there.
  it('keeps the hover card from taking a click meant for the marker', async () => {
    renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T11:00:00Z')])

    fireEvent.mouseEnter(await screen.findByRole('button', { name: /^1 note/ }))

    const card = (await screen.findByText('Launch')).closest('[data-slot="tooltip-content"]')
    expect(card).toBeTruthy()
    expect(card?.classList.contains('pointer-events-none')).toBe(true)
  })
})
