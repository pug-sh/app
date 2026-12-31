import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ExplainResponseSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createAnnotationAtom, emptyNote } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import type { ChartPart } from '@/lib/insights-link'
import { QUERY_LIMITS } from '@/lib/query-limits'
import { rpc, size } from '@/test/annotations-rpc'
import { eventsAsked, manyFilters, peopleAsked } from '@/test/events-asked'
import { type FindingParts, findingOf, findings } from '@/test/findings-rpc'
import {
  COLORS,
  clickWith,
  daily,
  findChips,
  hitOf,
  keepFading,
  lineChart,
  may,
  middleOf,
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
import { speakTestLanguage, wide } from '@/test/test-language'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { LineChart } from './line-chart'
import { PartLinksProvider } from './part-links'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  const { findings } = await import('@/test/findings-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc), findingsRPCAtom: atom(findings) }
})

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

beforeEach(() => {
  vi.resetAllMocks()
  // A date of another year than now's would say which.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-30T12:00:00Z') })
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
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

// A chart whose parts link to what a query counts.
const linked = (chart: ReactElement, spec = trendsOf('purchase'), range = may(1, 6)) => (
  <PartLinksProvider spec={spec} range={range}>
    {chart}
  </PartLinksProvider>
)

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
const letGo = (container: HTMLElement, at: { clientX: number }) => {
  fireEvent.mouseUp(plotOf(container), at)
  // A browser sends one after a drag as well.
  fireEvent.click(plotOf(container), at)
}
const drag = (container: HTMLElement, from: number, to: number) => {
  startDrag(container, from, to)
  letGo(container, dayAt(container, to))
}
const click = (container: HTMLElement, day: number) => {
  fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
  fireEvent.mouseDown(plotOf(container), dayAt(container, day))
  letGo(container, dayAt(container, day))
}

const bar = () => screen.queryByRole('group', { name: /^(May|Jun) / })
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
const WHY = 'Why did this move?'
const SEE_EVENTS = 'See events'
const SEE_PEOPLE = 'See people'
// What someone who can write notes is offered about several buckets, and about one.
const FOR_RANGE = [WHY, 'Zoom in', 'Add note for this range']
const FOR_ONE = [WHY, 'Add note']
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
    expect(offers()).toEqual(FOR_RANGE)
    expect(dates(container)).toMatch(/^May 2 to May 4, 3\sdays$/)
    expect(screen.getByRole('group', { name: /^May 2 to May 4, 3\sdays$/ })).toBe(bar())
  })

  it('tells which they are from its second bucket on, and what to do with them once it ends', async () => {
    const { container } = await draw()
    startDrag(container, 2, 2)
    expect([dates(container), covered(container)]).toEqual([undefined, undefined])

    moveTo(container, 3)
    expect(dates(container)).toMatch(/^May 2 to May 3, 2\sdays$/)
    expect([bar(), covered(container)]).toEqual([null, [0.25, 0.75]])

    moveTo(container, 1)
    fireEvent.mouseUp(plotOf(container))
    expect(dates(container)).toMatch(/^May 1 to May 2, 2\sdays$/)
    expect([offers(), covered(container)]).toEqual([FOR_RANGE, [0, 0.5]])
  })

  it('offers nothing back on its first bucket', async () => {
    const { container } = await draw()
    startDrag(container, 2, 4)
    moveTo(container, 2)
    letGo(container, dayAt(container, 2))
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
      fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
      fireEvent.mouseDown(plotOf(container), { clientX: left + 100 })
      fireEvent.mouseMove(plotOf(container), { clientX: left + 100 + px })
      letGo(container, { clientX: left + 100 + px })
    }
    dragBy(4)
    expect(offers()).toEqual(FOR_ONE)
    escape()
    dragBy(-4)
    expect(offers()).toEqual(FOR_ONE)
    escape()
    dragBy(6)
    expect(offers()).toEqual(FOR_RANGE)
  })

  it('covers whole bars', async () => {
    const { container } = await draw(OrgRole.MEMBER, onZoom, <BarChart {...series} />)
    drag(container, 2, 3)
    expect(dates(container)).toMatch(/^May 2 to May 3, 2\sdays$/)
    expect(covered(container)).toEqual([0.2, 0.6])
  })

  it('can be two fingers apart', async () => {
    const { container } = await draw()
    fireEvent.touchStart(plotOf(container), { touches: [dayAt(container, 4), dayAt(container, 2)] })
    expect([bar(), covered(container)]).toEqual([null, [0.25, 1]])
    fireEvent.touchEnd(plotOf(container))
    expect(offers()).toEqual(FOR_RANGE)
  })

  it('offers a viewer no note, and nobody to zoom in on a page that has no window to change', async () => {
    const viewer = await draw(OrgRole.VIEWER)
    drag(viewer.container, 2, 4)
    expect(offers()).toEqual([WHY, 'Zoom in'])
    viewer.unmount()

    const member = await renderChart(OrgRole.MEMBER, [], LINES, may(1, 6))
    drag(member.container, 2, 4)
    expect(offers()).toEqual([WHY, 'Add note for this range'])
    member.unmount()

    const { container } = await renderChart(OrgRole.VIEWER, [], LINES, may(1, 6))
    drag(container, 2, 4)
    expect(offers()).toEqual([WHY])
  })

  it('offers no note while notes are turned off', async () => {
    const { container, store } = await draw()
    act(() => store.set(activeNotesPrefsAtom, { on: false }))
    drag(container, 2, 4)
    expect(offers()).toEqual([WHY, 'Zoom in'])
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

describe('a click on a chart', () => {
  it.each([
    ['lines', LINES, 2.8, [0.5, 0.5]],
    ['areas', <AreaChart {...series} />, 3.2, [0.5, 0.5]],
    // The whole of its bar.
    ['bars', <BarChart {...series} />, 3.2, [0.4, 0.6]],
  ])('picks the nearest bucket on a chart of %s', async (_name, chart, day, place) => {
    const { container } = await draw(OrgRole.MEMBER, onZoom, chart)
    click(container, day)
    expect(offers()).toEqual(FOR_ONE)
    // As the chart's own hover names it.
    expect(dates(container)).toBe('May 3')
    expect(bar()?.getAttribute('aria-label')).toBe(dates(container))
    expect(covered(container)).toEqual(place)
  })

  it('has its bar over the point, and its date under it', async () => {
    const { container } = await draw()
    click(container, 3)
    const { left, width } = plotBox(container)
    const pillOf = container.querySelector<HTMLElement>('[data-range-pill]')
    for (const part of [bar(), pillOf]) {
      expect(Number.parseFloat(part?.style.left ?? '')).toBeCloseTo(left + width / 2)
    }
  })

  it('can slide along a wide bucket', async () => {
    const { container } = await draw()
    drag(container, 3, 3.3)
    expect(offers()).toEqual(FOR_ONE)
    expect(dates(container)).toBe('May 3')
  })

  it('opens the composer as the "+" there does, on a note that has no end', async () => {
    const { container } = await draw()
    click(container, 3)
    press('Add note')
    const text = await screen.findByRole('textbox', { name: 'Note' })
    expect(covered(container)).toBeUndefined()
    fireEvent.change(text, { target: { value: 'Sale' } })
    press('Save')
    await waitFor(() => expect(rpc.create).toHaveBeenCalledOnce())
    const { startTime, endTime } = rpc.create.mock.calls[0][0]
    expect([timestampDate(startTime), endTime]).toEqual([may(3, 4).from, undefined])
  })

  it('moves the bar to another point, and closes it on the same one', async () => {
    const { container } = await draw()
    click(container, 3)
    click(container, 4)
    expect(offers()).toEqual(FOR_ONE)
    expect(dates(container)).toBe('May 4')
    click(container, 4)
    expect([bar(), covered(container)]).toEqual([null, undefined])
    click(container, 4)
    expect(offers()).toEqual(FOR_ONE)
  })

  // A drag's first bucket is a part of what it left open.
  it('picks one of the buckets dragged across', async () => {
    const { container } = await draw()
    drag(container, 3, 4)
    click(container, 3)
    expect(offers()).toEqual(FOR_ONE)
    expect(dates(container)).toBe('May 3')
  })

  // The press closes the bar and no click comes of it.
  it('opens the bar after a press on the same point that let go elsewhere', async () => {
    const { container } = await draw()
    click(container, 3)
    fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
    fireEvent.mouseDown(plotOf(container), dayAt(container, 3))
    fireEvent.mouseUp(document.body)
    fireEvent.mouseLeave(plotOf(container))
    expect(bar()).toBeNull()
    click(container, 3)
    expect(offers()).toEqual(FOR_ONE)
  })

  it('can be a tap', async () => {
    const { container } = await draw()
    const at = dayAt(container, 2)
    fireEvent.pointerDown(plotOf(container), { pointerType: 'touch' })
    fireEvent.touchStart(plotOf(container), { touches: [at] })
    fireEvent.touchEnd(plotOf(container))
    fireEvent.mouseDown(plotOf(container), at)
    letGo(container, at)
    expect(offers()).toEqual(FOR_ONE)
    expect(dates(container)).toBe('May 2')
  })

  // On a Mac that opens the browser's menu.
  it('is not one with Ctrl held down', async () => {
    const { container } = await draw()
    fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse', ctrlKey: true })
    fireEvent.click(plotOf(container), { ...dayAt(container, 3), ctrlKey: true })
    expect(bar()).toBeNull()
  })

  it("leaves a note's marker its own", async () => {
    const { container } = await renderChart(
      OrgRole.MEMBER,
      [personNote('Launch', '2026-05-03T00:00:00Z')],
      LINES,
      may(1, 6),
      { onZoom },
    )
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
    const [chip] = await findChips()
    fireEvent.pointerDown(hitOf(chip), { pointerType: 'mouse' })
    fireEvent.click(hitOf(chip), dayAt(container, 3))
    // The note's drawer would hide the bar from a query by its role, and not the mark.
    expect([bar(), covered(container), capture.mock.calls]).toEqual([null, undefined, []])
  })

  it('offers a viewer to say why it moved', async () => {
    const { container } = await draw(OrgRole.VIEWER)
    click(container, 3)
    expect(offers()).toEqual([WHY])
  })

  it('leads to nothing on a chart without notes', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, undefined, LINES)
    click(container, 3)
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })
})

it.each<[string, (container: HTMLElement) => void, string[]]>([
  ['one bucket', container => click(container, 2), [WHY, SEE_EVENTS, SEE_PEOPLE, 'Add note']],
  ['several', container => drag(container, 2, 4), [WHY, 'Zoom in', SEE_EVENTS, SEE_PEOPLE, 'Add note for this range']],
])('marks the text of what it offers about %s', async (_name, pick, offered) => {
  speakTestLanguage()
  const { container } = await draw(OrgRole.MEMBER, onZoom, linked(LINES))
  pick(container)
  const texts = Array.from(screen.getByRole('group').querySelectorAll('a, button'), each => each.textContent)
  expect(texts).toEqual(offered.map(wide))
})

describe('See events and See people', () => {
  // Signups and purchases, a flat line or a bar of each a day.
  const TWO = daily([4, 10], [4, 10], [4, 10], [4, 10], [4, 10])
  const PARTS: ChartPart[] = [{ events: [0] }, { events: [1] }]
  const two = {
    data: TWO,
    seriesNames: ['Signups', 'Purchases'],
    seriesColors: [COLORS[0], { ...COLORS[1], line: '#e5484d', dot: '#e5484d' }],
    seriesParts: PARTS,
    granularity: Granularity.DAY,
    timeZone: 'UTC',
  }
  const drawTwo = (chart = <LineChart {...two} />, range = may(1, 6)) =>
    draw(OrgRole.MEMBER, onZoom, linked(chart, trendsOf('signup', 'purchase'), range), range)

  const link = (name: string) => screen.queryByRole<HTMLAnchorElement>('link', { name })
  const asked = () => eventsAsked(link(SEE_EVENTS))
  const who = () => peopleAsked(link(SEE_PEOPLE))
  const lastOf = (day: number) => new Date(may(1, day + 1).to.getTime() - 1)
  const wholeDay = (day: number) => ({ from: may(day, day + 1).from, to: lastOf(day) })

  // The middle of a series on a day, as the chart draws it: a line by its path, a bar by its box.
  const seriesAt = (container: HTMLElement, index: number, day: number) => {
    const color = two.seriesColors[index].line
    const bars = container.querySelectorAll(`.series-bar rect[fill="${color}"]`)
    if (bars.length > 0) return middleOf(container, bars[day - 1])
    const path = container.querySelector(`path[stroke="${color}"]`)?.getAttribute('d') ?? ''
    const y = Number(path.match(/^M[\d.]+,([\d.]+)/)?.[1])
    return { ...dayAt(container, day), clientY: plotBox(container).top + y }
  }
  const clickOn = (container: HTMLElement, at: { clientX: number; clientY: number }) => {
    fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
    fireEvent.mouseDown(plotOf(container), at)
    letGo(container, at)
  }
  const between = (container: HTMLElement, day: number) => {
    const [first, second] = [0, 1].map(index => seriesAt(container, index, day))
    return { ...first, clientY: (first.clientY + second.clientY) / 2 }
  }
  const named = () => within(bar() as HTMLElement).queryByRole('group')?.textContent

  it("are for a chart's only line wherever it is clicked, or for the days of a drag, and name no line", async () => {
    const one = <LineChart {...series} seriesParts={[{ events: [0] }]} />
    const { container } = await draw(OrgRole.MEMBER, onZoom, linked(one))
    click(container, 3)
    expect(asked()).toEqual({ events: ['purchase'], filters: [], range: wholeDay(3) })
    expect(who()).toEqual({ did: [['purchase']], range: wholeDay(3) })
    expect(within(bar() as HTMLElement).queryByRole('group')).toBeNull()
    escape()
    drag(container, 2, 4)
    expect([asked(), who()].map(({ range }) => range)).toEqual(Array(2).fill({ from: may(2, 3).from, to: lastOf(4) }))
    expect(within(bar() as HTMLElement).queryByRole('group')).toBeNull()
  })

  it.each([
    ['a line', <LineChart {...two} />],
    ['an area', <AreaChart {...two} />],
    ['a bar beside others', <BarChart {...two} />],
    ['a piece of a stack', <BarChart {...two} stacked />],
  ])('are for %s that was clicked, under its name', async (_name, chart) => {
    const { container } = await drawTwo(chart)
    clickOn(container, seriesAt(container, 0, 2))
    expect(asked()).toEqual({ events: ['signup'], filters: [], range: wholeDay(2) })
    expect(who()).toEqual({ did: [['signup']], range: wholeDay(2) })
    expect(named()).toBe(`Signups${SEE_EVENTS}${SEE_PEOPLE}`)
    escape()
    clickOn(container, seriesAt(container, 1, 4))
    expect(asked()).toEqual({ events: ['purchase'], filters: [], range: wholeDay(4) })
    expect(who()).toEqual({ did: [['purchase']], range: wholeDay(4) })
    expect(named()).toBe(`Purchases${SEE_EVENTS}${SEE_PEOPLE}`)
  })

  it.each([
    ['30 narrow days', 400, 30, 4],
    ['10 wide ones', 800, 10, 6],
  ])("are a day's last bar over %s", async (_name, width, days, count) => {
    Object.assign(size, { width })
    const kinds = NAMES.slice(0, count)
    const bars = {
      ...two,
      data: daily(...Array.from({ length: days }, () => kinds.map(() => 10))),
      seriesNames: kinds,
      seriesColors: COLORS,
      seriesParts: kinds.map((_, i) => ({ events: [i] })),
    }
    const range = may(1, days + 1)
    const chart = linked(<BarChart {...bars} />, trendsOf(...kinds), range)
    const { container } = await draw(OrgRole.MEMBER, onZoom, chart, range)
    const last = container.querySelectorAll('.series-bar')[count - 1]
    clickOn(container, middleOf(container, last.querySelectorAll('rect')[4]))
    expect(asked()).toEqual({ events: [kinds[count - 1]], filters: [], range: wholeDay(5) })
    expect(who()).toEqual({ did: [[kinds[count - 1]]], range: wholeDay(5) })
  })

  it('are the events of every line and no people where a click is on none, and over the days of a drag', async () => {
    const { container } = await drawTwo()
    clickOn(container, between(container, 2))
    expect(asked()).toEqual({ events: ['signup', 'purchase'], filters: [], range: wholeDay(2) })
    expect([link(SEE_PEOPLE), named()]).toEqual([null, undefined])
    escape()
    drag(container, 2, 4)
    expect(asked()).toEqual({
      events: ['signup', 'purchase'],
      filters: [],
      range: { from: may(2, 3).from, to: lastOf(4) },
    })
    expect([link(SEE_PEOPLE), named()]).toEqual([null, undefined])
  })

  it("ask for a split's value, and are missing for what is outside the top ones and for all of it", async () => {
    const parts = [
      { events: [0], values: { $os: 'iOS' } },
      { events: [0], values: { $os: '$others' } },
    ]
    const split = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'signup' } }],
      breakdowns: [{ property: '$os' }],
    })
    const chart = <LineChart {...two} seriesNames={['iOS', '(others)']} seriesParts={parts} />
    const { container } = await draw(OrgRole.MEMBER, onZoom, linked(chart, split))
    clickOn(container, seriesAt(container, 0, 2))
    expect(asked()).toEqual({ events: ['signup'], filters: [['$os', 'iOS']], range: wholeDay(2) })
    expect(who()).toEqual({ did: [['signup', ['$os', 'iOS']]], range: wholeDay(2) })
    escape()
    clickOn(container, seriesAt(container, 1, 2))
    expect(offers()).toEqual(FOR_ONE)
    expect([link(SEE_EVENTS), link(SEE_PEOPLE), named()]).toEqual([null, null, undefined])
    escape()
    // Its people are those of one event, and still not of one split.
    clickOn(container, between(container, 2))
    expect(asked()).toEqual({ events: ['signup'], filters: [], range: wholeDay(2) })
    expect(link(SEE_PEOPLE)).toBeNull()
  })

  it("cover only what the chart's window has of a day", async () => {
    const range = { from: new Date('2026-05-01T06:00:00Z'), to: new Date('2026-05-05T09:30:00Z') }
    const { container } = await drawTwo(undefined, range)
    clickOn(container, seriesAt(container, 0, 5))
    expect([asked(), who()].map(({ range }) => range)).toEqual(Array(2).fill({ from: may(5, 6).from, to: range.to }))
    escape()
    clickOn(container, seriesAt(container, 0, 1))
    expect([asked(), who()].map(({ range }) => range)).toEqual(Array(2).fill({ from: range.from, to: lastOf(1) }))
  })

  it('move to another line of the same day, and close on the same one or on none', async () => {
    const { container } = await drawTwo()
    clickOn(container, seriesAt(container, 0, 3))
    clickOn(container, seriesAt(container, 1, 3))
    expect(asked().events).toEqual(['purchase'])
    clickOn(container, seriesAt(container, 1, 3))
    expect(bar()).toBeNull()
    clickOn(container, seriesAt(container, 1, 3))
    clickOn(container, between(container, 3))
    expect(bar()).toBeNull()
  })

  it('follow a line to another answer, and are the events of all of them once the line is gone', async () => {
    const { container, redraw } = await drawTwo()
    clickOn(container, seriesAt(container, 0, 3))
    const answer = trendsOf('signup', 'purchase')
    const turned = {
      ...two,
      seriesNames: [...two.seriesNames].reverse(),
      seriesParts: [...PARTS].reverse(),
    }
    await redraw(linked(<LineChart {...turned} />, answer))
    expect([named(), asked().events]).toEqual([`Signups${SEE_EVENTS}${SEE_PEOPLE}`, ['signup']])
    expect(who().did).toEqual([['signup']])

    const others = { ...two, seriesNames: ['Refunds', 'Purchases'] }
    await redraw(linked(<LineChart {...others} />, trendsOf('refund', 'purchase')))
    expect([named(), asked().events]).toEqual([undefined, ['refund', 'purchase']])
    expect(link(SEE_PEOPLE)).toBeNull()
  })

  it('are the people alone where the chart has a filter too many for Events', async () => {
    const { insightType, events } = trendsOf('purchase')
    const filters = manyFilters((QUERY_LIMITS.explorerFilters ?? 0) + 1)
    const spec = create(InsightQuerySpecSchema, { insightType, events, ...filters })
    const { container } = await draw(OrgRole.MEMBER, onZoom, linked(LINES, spec))
    click(container, 3)
    expect([link(SEE_EVENTS), who().range]).toEqual([null, wholeDay(3)])
  })

  it('count their use, by what was picked, and tell nothing of the chart', async () => {
    onTestFinished(() => window.history.replaceState(null, '', '/'))
    const { container } = await draw(OrgRole.MEMBER, onZoom, linked(LINES))
    const events = { featureId: 'chart.see_events', featureName: 'See events' }
    const people = { featureId: 'chart.see_people', featureName: 'See people' }
    for (const [name, page] of [
      [SEE_EVENTS, '/p/p1/events'],
      [SEE_PEOPLE, '/p/p1/profiles'],
    ]) {
      click(container, 3)
      fireEvent.click(link(name) as HTMLElement)
      escape()
      drag(container, 2, 4)
      fireEvent.click(link(name) as HTMLElement)
      expect(window.location.pathname).toBe(page)
      escape()
    }
    expect(vi.mocked(trackFeature).mock.calls).toEqual([
      [events, { openedFrom: 'bucket' }],
      [events, { openedFrom: 'range' }],
      [people, { openedFrom: 'bucket' }],
      [people, { openedFrom: 'range' }],
    ])
  })

  it('are missing without a query to ask, as on a chart that is still to be answered', async () => {
    const { container } = await draw(
      OrgRole.MEMBER,
      onZoom,
      <PartLinksProvider spec={undefined} range={may(1, 6)}>
        {LINES}
      </PartLinksProvider>,
    )
    click(container, 3)
    expect([offers(), link(SEE_EVENTS), link(SEE_PEOPLE)]).toEqual([FOR_ONE, null, null])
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

  it('offers the funnel of one day of a funnel over time, and of no more than one', async () => {
    const onShowFunnel = vi.fn()
    const { container } = await renderChart(OrgRole.MEMBER, [], LINES, may(1, 6), { onZoom, onShowFunnel })
    drag(container, 2, 4)
    expect(offers()).not.toContain("This day's funnel")
    escape()
    click(container, 2)
    expect(offers()).toEqual([WHY, "This day's funnel", 'Add note'])
    press("This day's funnel")
    expect(onShowFunnel.mock.calls).toEqual([
      [{ from: new Date('2026-05-02T00:00:00Z'), to: new Date('2026-05-02T23:59:59.999Z') }],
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
    for (const label of FOR_RANGE.map(name => screen.getByText(name))) {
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
    expect([offers(), heard.mock.calls.length]).toEqual([FOR_RANGE, 1])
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
    expect(offers()).toEqual(FOR_RANGE)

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
    expect([offers(), covered(container)]).toEqual([FOR_RANGE, [0, 0.5]])
  })

  it('keeps a press on it from the chart', async () => {
    const { container } = await draw()
    drag(container, 2, 4)
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Zoom in' }), dayAt(container, 3))
    moveTo(container, 5)
    expect([offers(), covered(container)]).toEqual([FOR_RANGE, [0.25, 1]])
    fireEvent.mouseUp(plotOf(container))
  })

  it("stays as the chart's notes and values change", async () => {
    const { container, store, redraw } = await draw()
    drag(container, 2, 4)
    await act(async () =>
      store.set(createAnnotationAtom, { ...emptyNote(new Date('2026-05-01T09:00:00Z')), text: 'Launch' }),
    )
    await findChips()
    expect([offers(), covered(container)]).toEqual([FOR_RANGE, [0.25, 1]])

    await redraw(lineChart(daily([5], [4], [3], [2], [1])))
    expect([offers(), covered(container)]).toEqual([FOR_RANGE, [0.25, 1]])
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

describe('asking why it moved', () => {
  const panel = () => screen.queryByRole('dialog')
  const answer = (more?: FindingParts['more']) =>
    findings.explain.mockResolvedValue(
      create(ExplainResponseSchema, {
        finding: findingOf({
          ...may(3, 4),
          kind: 'purchase',
          aggregation: AggregationType.TOTAL,
          granularity: Granularity.DAY,
          timeZone: 'UTC',
          count: 30,
          weeks: [10, 10, 10, 10],
          more,
        }),
      }),
    )
  // Opens the panel on May 3, past its answer.
  const ask = async (container: HTMLElement, pressOn = (why: HTMLElement) => clickWith(why, 'mouse')) => {
    click(container, 3)
    pressOn(screen.getByRole('button', { name: WHY }))
    await screen.findByText('More than usual: 30 events.')
  }

  it.each([
    ['the days dragged across', (container: HTMLElement) => drag(container, 2, 4), [2, 5], [0.25, 1]],
    ['the day clicked', (container: HTMLElement) => click(container, 3), [3, 4], [0.5, 0.5]],
  ])('opens on %s in place of the bar, and leaves them marked', async (_name, pick, [from, to], marked) => {
    answer()
    const { container } = await draw()
    pick(container)
    const named = dates(container)
    press(WHY)

    await screen.findByText('More than usual: 30 events.')
    expect([bar(), covered(container), dates(container)]).toEqual([null, marked, named])
    expect(findings.explain).toHaveBeenCalledOnce()
    const { timeRange, spec } = findings.explain.mock.calls[0][0]
    expect([timestampDate(timeRange.from), timestampDate(timeRange.to)]).toEqual([may(from, to).from, may(from, to).to])
    expect(spec.events[0].event.kind).toBe('purchase')
  })

  it('is counted each time it opens, by nothing of the chart', async () => {
    answer()
    const { container } = await draw()
    click(container, 3)
    expect(trackFeature).not.toHaveBeenCalled()
    press(WHY)
    await screen.findByText('More than usual: 30 events.')
    moveTo(container, 4)
    expect(vi.mocked(trackFeature).mock.calls).toEqual([
      [{ featureId: 'chart.explain', featureName: 'Why did this move?' }, { openedFrom: 'chart' }],
    ])
  })

  it('is greyed out with its reason where the server has no answer', async () => {
    const chartQuery = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
    })
    const { container } = await renderChart(OrgRole.VIEWER, [], LINES, may(1, 6), { chartQuery })
    click(container, 3)
    const button = screen.getByRole('button', { name: WHY, description: 'Works on event counts and unique users' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    // A button that is disabled outright can't have the focus, nor the pointer.
    expect(button.hasAttribute('disabled')).toBe(false)

    fireEvent.click(button)
    await settle()
    expect([offers(), panel()]).toEqual([[WHY], null])
    expect([findings.explain, trackFeature].map(each => vi.mocked(each).mock.calls)).toEqual([[], []])
  })

  it.each([
    ['in Insights', undefined, 'Works on event counts and unique users'],
    ['on the Overview', { name: 'Bounce rate' }, 'Works on Visitors and Pageviews'],
  ])('says %s which charts it works on, under one of sessions', async (_, figure, description) => {
    const chartQuery = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      session: { metric: SessionMetric.BOUNCE_RATE },
    })
    const { container } = await renderChart(OrgRole.VIEWER, [], LINES, may(1, 6), { chartQuery, figure })
    click(container, 3)
    expect(screen.getByRole('button', { name: WHY, description })).toBeTruthy()
  })

  // On a page opened seconds after midnight.
  it('is greyed out on a day that has only just begun', async () => {
    const range = { from: may(1, 6).from, to: new Date('2026-05-05T00:00:30Z') }
    const { container } = await draw(OrgRole.MEMBER, onZoom, LINES, range)
    click(container, 5)
    expect(screen.getByRole('button', { name: WHY, description: 'Pick a span of at least a minute' })).toBeTruthy()
  })

  it('goes with its mark on Escape, which nothing else on the page then hears', async () => {
    answer()
    const { container } = await draw()
    await ask(container)
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    escape()
    window.removeEventListener('keydown', heard)
    await waitFor(() => expect(panel()).toBeNull())
    expect([bar(), covered(container), heard.mock.calls]).toEqual([null, undefined, []])
  })

  it('stays on a press on itself, and goes on one elsewhere', async () => {
    answer()
    const { container } = await draw()
    await ask(container)
    const popup = panel() as HTMLElement
    fireEvent.pointerDown(popup)
    fireEvent.pointerDown(within(popup).getByText('More than usual: 30 events.'))
    expect([panel(), covered(container)]).toEqual([popup, [0.5, 0.5]])

    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(panel()).toBeNull())
    expect([bar(), covered(container)]).toEqual([null, undefined])
  })

  it('gives way to the bar of another day, and of the same one later', async () => {
    answer()
    const { container } = await draw()
    await ask(container)
    click(container, 4)
    await waitFor(() => expect(panel()).toBeNull())
    expect([offers(), dates(container)]).toEqual([FOR_ONE, 'May 4'])

    click(container, 3)
    expect([offers(), panel()]).toEqual([FOR_ONE, null])
  })

  it('goes once its day is gone from under it', async () => {
    answer()
    const { container, redraw } = await draw()
    await ask(container)
    await redraw(lineChart(startingOn(4, 5)))
    await waitFor(() => expect(panel()).toBeNull())
    expect(covered(container)).toBeUndefined()
  })

  it('has what it had until it has faded out', async () => {
    answer()
    const { container } = await draw()
    await ask(container)
    keepFading()
    escape()
    await settle()
    expect(covered(container)).toBeUndefined()
    expect(screen.getByText('More than usual: 30 events.')).toBeTruthy()
  })

  // React has what is in a portal inside what draws it, and the chart would take a press there for its own.
  it('keeps the pointer from the chart', async () => {
    answer()
    const { container } = await draw()
    await ask(container)
    moveTo(container, 3)
    await settle()
    const popup = panel() as HTMLElement
    fireEvent.pointerEnter(popup)
    fireEvent.mouseDown(popup, dayAt(container, 1))
    fireEvent.mouseMove(popup, dayAt(container, 4))
    await settle()
    expect(covered(container)).toEqual([0.5, 0.5])

    escape()
    await waitFor(() => expect(panel()).toBeNull())
    await settle()
    expect(pill(container)).toBeNull()
  })

  describe('and saving the answer as a note', () => {
    const SAVE = 'Save as note'
    const WORDS = 'More purchase events than usual: 30\nThe 4 Sundays before had 10 on average.'
    const HINT = 'If you know why, write it in the first line. It becomes the title.'
    const box = (description = HINT) => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Note', description })
    // Opens the form with the answer about May 3.
    const drawForm = async () => {
      answer()
      const { container } = await draw()
      await ask(container)
      press(SAVE)
      return { container, form: await box() }
    }

    it('opens it as a new note in place of the panel, with the caret where the reason goes', async () => {
      const select = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange')
      const { container, form } = await drawForm()
      expect([form.value, document.activeElement]).toEqual([`\n${WORDS}`, form])
      expect(select).toHaveBeenLastCalledWith(0, 0)
      await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))
      expect([bar(), covered(container), rpc.create.mock.calls]).toEqual([null, undefined, []])
    })

    it('saves it over the same time, and with the event alone that it is about', async () => {
      answer()
      const chartQuery = trendsOf('signup', 'purchase')
      const { container } = await renderChart(OrgRole.MEMBER, [], LINES, may(1, 6), { chartQuery })
      click(container, 3)
      press(WHY)
      fireEvent.click(await screen.findByRole('button', { name: 'purchase' }))
      await screen.findByText('More than usual: 30 events.')
      press(SAVE)
      const form = await box()
      fireEvent.change(form, { target: { value: `Sale${form.value}` } })
      press('Save')

      await waitFor(() => expect(rpc.create).toHaveBeenCalledOnce())
      const { startTime, endTime, ...saved } = rpc.create.mock.calls[0][0]
      expect([timestampDate(startTime), timestampDate(endTime)]).toEqual([may(3, 4).from, may(3, 4).to])
      expect(saved).toEqual({
        text: `Sale\n${WORDS}`,
        ongoing: false,
        emoji: '\u{1f4c8}',
        category: Category.UNSPECIFIED,
        uri: '',
        chartQuery: trendsOf('purchase'),
      })
    })

    it('needs no reason, and comes back as it was from a failed save', async () => {
      await drawForm()
      rpc.create.mockRejectedValueOnce(new Error('unavailable'))
      press('Save')
      expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the note.")
      expect((await box()).value).toBe(`\n${WORDS}`)

      press('Save')
      await waitFor(() => expect(rpc.create).toHaveBeenCalledTimes(2))
      expect(rpc.create.mock.calls.map(([{ text }]) => text)).toEqual([WORDS, WORDS])
    })

    it('asks for a reason in no other new note', async () => {
      const { container } = await draw()
      click(container, 3)
      press('Add note')
      expect((await box('')).value).toBe('')
    })

    it('is for whoever may write a note', async () => {
      answer()
      const { container } = await draw(OrgRole.VIEWER)
      await ask(container)
      expect(screen.queryByRole('button', { name: SAVE })).toBeNull()
    })

    it('is counted, by nothing of the chart', async () => {
      await drawForm()
      expect(vi.mocked(trackFeature).mock.calls.slice(1)).toEqual([
        [{ featureId: 'chart.save_as_note', featureName: SAVE }],
      ])
    })

    it('has its hint in the language of the page', async () => {
      answer()
      speakTestLanguage()
      const { container } = await draw()
      click(container, 3)
      press(wide(WHY))
      fireEvent.click(await screen.findByRole('button', { name: wide(SAVE) }))
      expect(await screen.findByRole('textbox', { name: wide('Note'), description: wide(HINT) })).toBeTruthy()
    })
  })

  describe('with a note nearby', () => {
    const drawWithNotes = async (notes = [personNote('Launch', '2026-05-03T09:00:00Z')], chart = LINES) => {
      const [{ id: annotationId, text: title, startTime }] = notes
      answer({ nearby: [{ annotationId, title, startTime }] })
      const chartQuery = trendsOf('purchase')
      const { container } = await renderChart(OrgRole.MEMBER, notes, chart, may(1, 6), { onZoom, chartQuery })
      await findChips()
      return container
    }

    it("opens the note in the page's notes drawer, in its own place", async () => {
      const container = await drawWithNotes()
      await ask(container)
      fireEvent.click(within(panel() as HTMLElement).getByRole('button', { name: /Launch/ }))
      await waitFor(() => expect(screen.queryByText('More than usual: 30 events.')).toBeNull())
      expect(await screen.findByRole('button', { name: 'Edit' })).toBeTruthy()
      expect([bar(), covered(container)]).toEqual([null, undefined])
    })

    // A chart of bars has a note's marker at its day's bar. The next day's is nearer to the time of this one.
    it("opens it at the note's own marker, which gets the focus back", async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
        return Number.parseFloat(this.style.left) || 0
      })
      const notes = [personNote('Launch', '2026-05-03T18:00:00Z'), personNote('Sale', '2026-05-04T00:00:00Z')]
      await ask(await drawWithNotes(notes, <BarChart {...series} />))
      fireEvent.click(within(panel() as HTMLElement).getByRole('button', { name: /Launch/ }))
      await screen.findByRole('button', { name: 'Edit' })
      escape()
      await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Launch/))
    })

    it("leaves out one that the page's notes control hides", async () => {
      const { startTime } = personNote('', '2026-05-03T09:00:00Z')
      const nearby = [Category.RELEASE, Category.INCIDENT].map(category => ({
        annotationId: Category[category],
        title: Category[category],
        category,
        startTime,
      }))
      answer({ nearby })
      const { container, store } = await draw()
      act(() => store.set(activeNotesPrefsAtom, { categories: [Category.INCIDENT] }))
      await ask(container)
      const listed = within(panel() as HTMLElement).getAllByRole('listitem')
      expect(listed.map(({ textContent }) => textContent)).toEqual([expect.stringMatching(/^INCIDENT/)])
    })

    const closeWithEscape = async () => {
      await waitFor(() => expect(panel()?.contains(document.activeElement)).toBe(true))
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
      await waitFor(() => expect(panel()).toBeNull())
    }

    it.each([
      ['the keyboard', (why: HTMLElement) => fireEvent.click(why)],
      ['a screen reader', (why: HTMLElement) => clickWith(why, '')],
    ])('gives the focus to the nearest note once Escape closes it, opened by %s', async (_name, pressOn) => {
      await ask(await drawWithNotes(), pressOn)
      const [chip] = await findChips()
      await closeWithEscape()
      await waitFor(() => expect(document.activeElement).toBe(chip))
    })

    // With the focus, a note's button would show its card and the chart's hover.
    it.each([
      ['a mouse', (why: HTMLElement) => clickWith(why, 'mouse')],
      // Whose clicks name no pointer.
      ['a mouse in Safari before 18.2', (why: HTMLElement) => fireEvent.click(why, { detail: 1 })],
    ])('leaves the notes alone once Escape closes it, opened by %s', async (_name, pressOn) => {
      const container = await drawWithNotes()
      await ask(container, pressOn)
      await closeWithEscape()
      await settle()
      expect([document.activeElement, pill(container)]).toEqual([document.body, null])
    })
  })
})
