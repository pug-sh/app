import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createAnnotationAtom, emptyNote } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { rpc, size } from '@/test/annotations-rpc'
import {
  COLORS,
  daily,
  findChips,
  lineChart,
  may,
  NAMES,
  personNote,
  plotBox,
  plotOf,
  renderChart,
  renderPage,
  settle,
  startingOn,
  trendsOf,
  withNotes,
} from '@/test/note-charts'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'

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

afterEach(() => {
  vi.restoreAllMocks()
})

// May 1 to 5, a bucket a day.
const DAYS = daily([1], [2], [3], [4], [5])
const series = {
  data: DAYS,
  seriesNames: NAMES.slice(0, 1),
  seriesColors: COLORS,
  granularity: Granularity.DAY,
  timeZone: 'UTC',
}
const LINES = lineChart(DAYS)

const onZoom = vi.fn()
const draw = (role = OrgRole.MEMBER, zoom: typeof onZoom | undefined = onZoom, chart = LINES, range = may(1, 6)) =>
  renderChart(role, [], chart, range, { onZoom: zoom, chartQuery: trendsOf('purchase') })

// On a day's point, or on its bar.
const dayAt = (container: HTMLElement, day: number) => {
  const { left, width } = plotBox(container)
  return { clientX: left + ((day - 1) / 4) * width }
}
const moveTo = (container: HTMLElement, day: number) => fireEvent.mouseMove(plotOf(container), dayAt(container, day))
// As a mouse does it, from its press on one day to another with the button still down.
const startDrag = (container: HTMLElement, from: number, to: number) => {
  fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
  fireEvent.mouseDown(plotOf(container), dayAt(container, from))
  moveTo(container, to)
}
const drag = (container: HTMLElement, from: number, to: number) => {
  startDrag(container, from, to)
  fireEvent.mouseUp(plotOf(container))
}

const bar = () => screen.queryByRole('group', { name: /days?$/ })
const offers = () => {
  const open = bar()
  return (
    open &&
    within(open)
      .queryAllByRole('button')
      .map(button => button.textContent)
  )
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const escape = () => fireEvent.keyDown(document.body, { key: 'Escape' })
// What the chart has on its axis: the range of a drag, the date under the pointer, and the labels clear of both.
const dates = (container: HTMLElement) => container.querySelector('[data-range-pill]')?.textContent
const pill = (container: HTMLElement) => container.querySelector('.overflow-hidden.rounded-full:not([data-range-pill])')
const labels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('div[style*="bottom: 12px"] > span'))
    .filter(label => label.style.opacity !== '0')
    .map(label => label.textContent)
const BOTH = ['Zoom in', 'Add note for this range']
// Where the dragged buckets start and end, as parts of the plot's width.
const covered = (container: HTMLElement) => {
  const fill = container.querySelector('[data-drag-band] rect')
  if (!fill) return undefined
  const [x, width] = ['x', 'width'].map(name => Number(fill.getAttribute(name)) / plotBox(container).width)
  return [x, x + width].map(part => Math.round(part * 1000) / 1000)
}

describe('a drag across a chart', () => {
  it.each([
    ['lines', LINES],
    ['areas', <AreaChart {...series} />],
    ['bars', <BarChart {...series} />],
  ])('offers to zoom in to the buckets it covers, and to note them, on a chart of %s', async (_name, chart) => {
    const { container } = await draw(OrgRole.MEMBER, onZoom, chart)
    drag(container, 2, 4)
    expect(offers()).toEqual(BOTH)
    expect(dates(container)).toMatch(/^May 2(, 2026)? to May 4(, 2026)?, 3\sdays$/)
    expect(screen.getByRole('group', { name: /^May 2(, 2026)? to May 4(, 2026)?, 3\sdays$/ })).toBe(bar())
  })

  it('tells which they are from its second bucket on, and what to do with them once it ends', async () => {
    const { container } = await draw()
    startDrag(container, 2, 2)
    expect([dates(container), covered(container)]).toEqual([undefined, undefined])

    moveTo(container, 3)
    expect(dates(container)).toMatch(/^May 2(, 2026)? to May 3(, 2026)?, 2\sdays$/)
    expect([bar(), covered(container)]).toEqual([null, [0.25, 0.75]])

    moveTo(container, 1)
    fireEvent.mouseUp(plotOf(container))
    expect(dates(container)).toMatch(/^May 1(, 2026)? to May 2(, 2026)?, 2\sdays$/)
    expect([offers(), covered(container)]).toEqual([BOTH, [0, 0.5]])
  })

  it('offers nothing over one bucket, or back on its first', async () => {
    const { container } = await draw()
    drag(container, 2, 2.3)
    expect([bar(), covered(container)]).toEqual([null, undefined])

    startDrag(container, 2, 4)
    moveTo(container, 2)
    fireEvent.mouseUp(plotOf(container))
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  // Another window's result can come in at any time.
  it('offers nothing once its last bucket is gone from under it', async () => {
    const { container, redraw } = await draw()
    startDrag(container, 2, 5)
    await redraw(lineChart(startingOn(1, 2, 3)))
    expect([bar(), covered(container)]).toEqual([null, undefined])
    fireEvent.mouseUp(plotOf(container))
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  // A year of days is 2 px to each, and a click can end a little off from where it began.
  it('is more than a click that slips', async () => {
    const year = lineChart(daily(...Array.from({ length: 361 }, () => [1])))
    const { container } = await draw(OrgRole.MEMBER, onZoom, year, may(1, 362))
    const { left } = plotBox(container)
    const dragBy = (px: number) => {
      fireEvent.mouseDown(plotOf(container), { clientX: left + 100 })
      fireEvent.mouseMove(plotOf(container), { clientX: left + 100 + px })
      fireEvent.mouseUp(plotOf(container))
    }
    dragBy(4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    dragBy(-4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    dragBy(6)
    expect(offers()).toEqual(BOTH)
  })

  // The row beyond each end, which makes room for half a bar, is no bucket.
  it.each([
    [1, 5, /^May 1(, 2026)? to May 5(, 2026)?, 5\sdays$/, [0, 1]],
    [2, 3, /^May 2(, 2026)? to May 3(, 2026)?, 2\sdays$/, [0.2, 0.6]],
  ])('covers whole bars, from day %d to day %d', async (from, to, when, parts) => {
    const { container } = await draw(OrgRole.MEMBER, onZoom, <BarChart {...series} />)
    drag(container, from, to)
    expect(dates(container)).toMatch(when)
    expect(covered(container)).toEqual(parts)
  })

  it('can be two fingers apart', async () => {
    const { container } = await draw()
    fireEvent.touchStart(plotOf(container), { touches: [dayAt(container, 4), dayAt(container, 2)] })
    expect([bar(), covered(container)]).toEqual([null, [0.25, 1]])
    fireEvent.touchEnd(plotOf(container))
    expect(offers()).toEqual(BOTH)
  })

  it('offers a viewer only to zoom in, and nothing on a page that has no window to change', async () => {
    const viewer = await draw(OrgRole.VIEWER)
    drag(viewer.container, 2, 4)
    expect(offers()).toEqual(['Zoom in'])
    viewer.unmount()

    const member = await renderChart(OrgRole.MEMBER, [], LINES, may(1, 6))
    drag(member.container, 2, 4)
    expect(offers()).toEqual(['Add note for this range'])
    member.unmount()

    const { container } = await renderChart(OrgRole.VIEWER, [], LINES, may(1, 6))
    startDrag(container, 2, 4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    fireEvent.mouseUp(plotOf(container))
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  it('can still zoom in while notes are turned off', async () => {
    const page = await draw()
    act(() => page.store.set(activeNotesPrefsAtom, { on: false }))
    drag(page.container, 2, 4)
    expect(offers()).toEqual(['Zoom in'])
    page.unmount()

    const { container, store } = await renderChart(OrgRole.MEMBER, [], LINES, may(1, 6))
    act(() => store.set(activeNotesPrefsAtom, { on: false }))
    drag(container, 2, 4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  it('offers nothing on a chart without notes', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, undefined, LINES)
    drag(container, 2, 4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  it('stays out of an exported picture, and its bar out of a recording', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    expect(bar()?.closest('[data-pug-no-capture]')).toBeTruthy()
    const [said, band] = ['[data-range-pill]', '[data-drag-band]'].map(part => container.querySelector(part))
    for (const part of [bar(), said, band]) expect(part?.closest('.print\\:hidden')).toBeTruthy()
  })

  it("takes the place of the axis' labels that its dates cover, and of no others", async () => {
    const { container } = await draw()
    expect(labels(container)).toEqual(['May 1', 'May 2', 'May 3', 'May 4', 'May 5'])
    startDrag(container, 1, 5)
    expect(labels(container)).toEqual(['May 1', 'May 2', 'May 4', 'May 5'])
    fireEvent.mouseUp(plotOf(container))
    // The day under the pointer has no pill of its own.
    moveTo(container, 5)
    await settle()
    expect(labels(container)).toEqual(['May 1', 'May 2', 'May 4', 'May 5'])

    escape()
    expect(labels(container)).toEqual(['May 1', 'May 2', 'May 3', 'May 4'])
  })

  it('leaves no label half under its dates', async () => {
    size.width = 480
    const { container } = await draw()
    drag(container, 1, 5)
    expect(labels(container)).toEqual(['May 1', 'May 5'])
  })

  // Its dates are wider than two of forty days, so the chart's edge pushes them over more of the axis.
  it.each([
    ['first', 0, ['May 17', 'May 25', 'Jun 2']],
    ['last', 38, ['May 1', 'May 9', 'May 17', 'May 25']],
  ])('has its dates inside the chart over the %s two days', async (_name, from, rest) => {
    const days = lineChart(daily(...Array.from({ length: 40 }, () => [1])))
    const { container } = await draw(OrgRole.MEMBER, onZoom, days, may(1, 41))
    const { left, width } = plotBox(container)
    const at = (index: number) => ({ clientX: left + (index / 39) * width })
    expect(labels(container)).toEqual(['May 1', 'May 9', 'May 17', 'May 25', 'Jun 2'])
    fireEvent.mouseDown(plotOf(container), at(from))
    fireEvent.mouseMove(plotOf(container), at(from + 1))
    expect(labels(container)).toEqual(rest)
    fireEvent.mouseUp(plotOf(container))
  })
})

describe('the end of a drag', () => {
  // Past the plot's edge the chart would otherwise hear of no move, and no release.
  it('is wherever the mouse lets go', async () => {
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
    const { container } = await draw()
    const line = container.querySelector('path[stroke="#4c8dff"]') as Element
    fireEvent.pointerDown(line, { pointerId: 7, pointerType: 'mouse' })
    expect(capture.mock.calls).toEqual([[7]])
    expect(capture.mock.contexts).toEqual([plotOf(container)])
  })

  // A finger has the chart's touch handlers instead, and the other two open the browser's menu.
  it.each([
    ['a finger', { pointerType: 'touch' }],
    ['the right button', { pointerType: 'mouse', button: 2 }],
    ['Ctrl held down', { pointerType: 'mouse', ctrlKey: true }],
  ])('holds on to no press with %s', async (_name, init) => {
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
    const { container } = await draw()
    fireEvent.pointerDown(plotOf(container), init)
    expect(capture).not.toHaveBeenCalled()
  })

  // The menu takes the release, on a Mac.
  it("comes with the browser's menu", async () => {
    const { container } = await draw()
    const released = vi.fn()
    document.addEventListener('mouseup', released)
    fireEvent.mouseDown(plotOf(container), { ...dayAt(container, 1), button: 2 })
    fireEvent.contextMenu(plotOf(container))

    moveTo(container, 3)
    expect(covered(container)).toBeUndefined()
    expect(await screen.findByText('Sun, May 3')).toBeTruthy()
    // Made up for the chart alone.
    expect(released).not.toHaveBeenCalled()
    document.removeEventListener('mouseup', released)
  })

  // Elsewhere the menu opens once the button is let go.
  it("leaves nothing under the browser's menu", async () => {
    const { container } = await draw()
    fireEvent.mouseDown(plotOf(container), { ...dayAt(container, 2), button: 2 })
    moveTo(container, 4)
    fireEvent.mouseUp(plotOf(container), { button: 2 })
    fireEvent.contextMenu(plotOf(container))
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  // Holding a finger on the chart asks for the menu too, in some browsers.
  it("isn't the end of what the chart tells under a finger", async () => {
    const { container } = await draw()
    fireEvent.touchStart(plotOf(container), { touches: [dayAt(container, 3)] })
    await settle()
    fireEvent.contextMenu(plotOf(container))
    await settle()
    expect(pill(container)).not.toBeNull()
  })

  it('is called off by Escape', async () => {
    const { container } = await draw()
    startDrag(container, 2, 4)
    escape()
    expect([bar(), covered(container)]).toEqual([null, undefined])
    // With the button still down.
    moveTo(container, 5)
    fireEvent.mouseUp(plotOf(container))
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })
})

describe('the bar a drag leaves', () => {
  it('opens the composer on the range', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    press('Add note for this range')

    const text = await screen.findByRole('textbox', { name: 'Note' })
    // The form hides what is behind it from a role, so a bar left there is told by its band.
    expect(covered(container)).toBeUndefined()
    expect(screen.getByRole('button', { name: /^Start date: May 2/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^End date: May 4/ })).toBeTruthy()
    fireEvent.change(text, { target: { value: 'Sale' } })
    press('Save')
    await waitFor(() => expect(rpc.create).toHaveBeenCalledOnce())
    const { startTime, endTime, chartQuery } = rpc.create.mock.calls[0][0]
    expect([timestampDate(startTime), timestampDate(endTime)]).toEqual([may(2, 5).from, may(2, 5).to])
    expect(chartQuery).toEqual(trendsOf('purchase'))
  })

  // The bar is gone by the time the composer closes.
  it('gives the focus to the nearest button in the rail once the composer closes', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return Number.parseFloat(this.style.left) || 0
    })
    const notes = [personNote('Launch', '2026-05-01T00:00:00Z'), personNote('Sale', '2026-05-03T00:00:00Z')]
    const { container } = await renderChart(OrgRole.MEMBER, notes, LINES, may(1, 6), { onZoom })
    await findChips()
    drag(container, 3, 4)
    press('Add note for this range')
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Sale/))
  })

  it('zooms the page in to the range', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    press('Zoom in')
    // Up to the last day's last millisecond, as the date picker ends a day.
    expect(onZoom.mock.calls).toEqual([
      [{ from: new Date('2026-05-02T00:00:00Z'), to: new Date('2026-05-04T23:59:59.999Z') }],
    ])
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  // What sets its range can change with the page, as with another project.
  it('zooms the page in as it is by then', async () => {
    const range = may(1, 6)
    const before = vi.fn()
    const { container, redraw } = await renderPage(OrgRole.MEMBER, [], withNotes(LINES, range, { onZoom: before }))
    await redraw(withNotes(LINES, range, { onZoom }))
    drag(container, 2, 4)
    press('Zoom in')
    expect([before.mock.calls.length, onZoom.mock.calls.length]).toEqual([0, 1])
  })

  // A window can start and end within a bucket, as the last five days do. A zoom past them would draw others' events.
  it("zooms in to no more than the chart's own window", async () => {
    const window = { from: new Date('2026-05-01T09:30:00Z'), to: new Date('2026-05-05T12:00:00Z') }
    const { container } = await draw(OrgRole.VIEWER, onZoom, LINES, window)
    drag(container, 1, 5)
    press('Zoom in')
    expect(onZoom.mock.calls).toEqual([[window]])
  })

  // The chart keeps its last result on screen while the next window's loads.
  it('zooms in to the range dragged across while another window is on its way', async () => {
    const { container } = await draw(OrgRole.VIEWER, onZoom, LINES, may(20, 22))
    drag(container, 1, 3)
    press('Zoom in')
    expect(onZoom.mock.calls).toEqual([
      [{ from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-03T23:59:59.999Z') }],
    ])
  })

  // A tile clips what is drawn past its chart, and the bar's outline is.
  it('is over the middle of the range, clear of the edges of the chart', async () => {
    size.width = 360
    const { container } = await draw()
    drag(container, 1, 2)
    const { left, translate } = (bar() as HTMLElement).style
    const plot = plotBox(container)
    expect(Number.parseFloat(left)).toBeCloseTo(plot.left + plot.width / 4)
    const [, least, most] = translate.match(/^clamp\((.+)px, -50%, (.+)px - 100%\)$/) ?? []
    expect(Number.parseFloat(left) + Number(least)).toBe(4)
    expect(Number.parseFloat(left) + Number(most)).toBe(360 - 4)
    // On a chart too narrow for its buttons side by side, it is as wide as that leaves, and a longer label is cut short.
    expect(bar()?.className).toContain('max-w-[calc(100%-8px)]')
    for (const label of BOTH.map(name => screen.getByText(name))) {
      expect(label.className).toBe('truncate')
      expect(label.closest('button')?.className).toContain('max-w-full')
    }
  })

  it('goes on Escape, which nothing else on the page then hears', async () => {
    const { container } = await draw()
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    drag(container, 2, 4)

    fireEvent.keyDown(document.body, { key: 'a' })
    expect([offers(), heard.mock.calls.length]).toEqual([BOTH, 1])
    escape()
    expect([bar(), covered(container), heard.mock.calls.length]).toEqual([null, undefined, 1])
    // It has the key only while it is open.
    escape()
    expect(heard).toHaveBeenCalledTimes(2)
    window.removeEventListener('keydown', heard)
  })

  it('goes on a press elsewhere, and stays on one on itself', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    fireEvent.pointerDown(bar() as HTMLElement)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Zoom in' }))
    expect(offers()).toEqual(BOTH)

    // Whatever it is on, and whoever keeps the press to themselves.
    const elsewhere = document.createElement('button')
    elsewhere.addEventListener('pointerdown', e => e.stopPropagation())
    document.body.append(elsewhere)
    fireEvent.pointerDown(elsewhere)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    elsewhere.remove()
  })

  it('gives way to the next drag', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    startDrag(container, 1, 1)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    moveTo(container, 2)
    expect([bar(), covered(container)]).toEqual([null, [0, 0.5]])
    fireEvent.mouseUp(plotOf(container))
    expect([offers(), covered(container)]).toEqual([BOTH, [0, 0.5]])
  })

  it('keeps a press on it from the chart', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Zoom in' }), dayAt(container, 3))
    moveTo(container, 5)
    expect([offers(), covered(container)]).toEqual([BOTH, [0.25, 1]])
    fireEvent.mouseUp(plotOf(container))
  })

  it("stays as the chart's notes and values change", async () => {
    const { container, store, redraw } = await draw()
    drag(container, 2, 4)
    await act(async () =>
      store.set(createAnnotationAtom, { ...emptyNote(new Date('2026-05-01T09:00:00Z')), text: 'Launch' }),
    )
    await findChips()
    expect([offers(), covered(container)]).toEqual([BOTH, [0.25, 1]])

    await redraw(lineChart(daily([5], [4], [3], [2], [1])))
    expect([offers(), covered(container)]).toEqual([BOTH, [0.25, 1]])
  })

  it.each([
    ['first', startingOn(3, 4, 5)],
    ['last', startingOn(1, 2, 3)],
  ])('goes with the %s of its buckets, and stays gone', async (_name, rows) => {
    const { container, redraw } = await draw()
    drag(container, 2, 4)
    await redraw(lineChart(rows))
    expect([bar(), covered(container)]).toEqual([null, undefined])
    await redraw(LINES)
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })
})

describe("the chart's hover", () => {
  const box = async () => (await screen.findByText('Sun, May 3')).closest('.z-50')
  const crosshair = (container: HTMLElement) => container.querySelector('[id^="tooltip-indicator-gradient"]')

  it('gives way to the bar', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    moveTo(container, 3)
    expect((await box())?.classList.contains('invisible')).toBe(true)
    // The range has the date's place on the axis.
    expect([crosshair(container), pill(container)]).toEqual([null, null])

    escape()
    expect((await box())?.classList.contains('invisible')).toBe(false)
    expect([crosshair(container), pill(container)]).not.toContain(null)
  })

  // The chart hears of no pointer that leaves its plot for something drawn over it.
  it('ends as the pointer goes on to the bar', async () => {
    const left = vi.fn()
    const { container } = await draw(OrgRole.MEMBER, onZoom, <div onMouseLeave={left}>{LINES}</div>)
    document.addEventListener('mouseout', left)
    drag(container, 2, 4)
    moveTo(container, 3)
    await settle()
    fireEvent.pointerEnter(bar() as HTMLElement)
    await settle()

    // It would be back once the bar is gone, as above.
    escape()
    expect(pill(container)).toBeNull()
    // Nothing but the chart is told.
    expect(left).not.toHaveBeenCalled()
    document.removeEventListener('mouseout', left)
  })
})
