import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, ListResponseSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { annotationsRevisionAtom } from '@/data/annotations.atoms'
import { categoryColor } from '@/lib/note-categories'
import { rpc, size } from '@/test/annotations-rpc'
import {
  burstNote,
  COLORS,
  centerOf,
  chipsDrawn,
  clickWith,
  cornerOf,
  daily,
  findChips,
  hitOf,
  hover,
  lineChart,
  marker,
  markerOf,
  may,
  NAMES,
  openNotes,
  pageNote,
  personNote,
  plotBox,
  plotOf,
  pointAt,
  pointAway,
  pointerAt,
  pugNote,
  RISING,
  rangeNote,
  renderChart,
  renderPage,
  serveNotes,
  settle,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import { siteReleaseNote } from '@/test/pug-notes'
import { sentence } from '@/test/sentence'
import { speak } from '@/test/speak'
import { CARD_GRACE_MS } from './annotation-layer'
import { AnnotationsProvider } from './annotations-context'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { axisLabelWidth } from './helpers'
import { LineChart } from './line-chart'
import { MARKER_SIZE, markerEnd } from './rail-layout'
import type { ChartPoint } from './types'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0; without a real
// size they render nothing, and every assertion that finds no marker would pass vacuously.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const areaChart = (data: ChartPoint[]) => (
  <AreaChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={Granularity.DAY}
    timeZone="UTC"
  />
)

const barChart = (data: ChartPoint[], stacked: boolean) => (
  <BarChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={Granularity.DAY}
    timeZone="UTC"
    stacked={stacked}
  />
)

const rail = () => screen.getByRole('toolbar', { name: 'Notes' })
const hasCrosshair = (container: HTMLElement) => container.querySelector('[id^="tooltip-indicator-gradient"]') !== null
// Whether the hover box on a day can be seen.
const boxShows = (day = 'Sat, May 2') => !screen.getByText(day).closest('.z-50')?.classList.contains('invisible')
const openCard = () => document.querySelector('[data-slot="tooltip-content"][data-open]')
// Longer than a marker's card waits for the pointer.
const pastGrace = () => act(() => new Promise(resolve => setTimeout(resolve, CARD_GRACE_MS + 50)))
const fanned = () => document.querySelectorAll('[data-note-fan] [data-chip-face]')
// The chart's own dots on the hovered bucket.
const hoverDots = (container: HTMLElement) =>
  [...container.querySelectorAll('circle')].filter(circle => !circle.closest('[data-note-marker]'))
const plotHeight = (container: HTMLElement) => Number(plotOf(container).querySelector('rect')?.getAttribute('height'))
const plotTop = (container: HTMLElement) =>
  Number(
    plotOf(container)
      .getAttribute('transform')
      ?.match(/-?[\d.]+/g)?.[1],
  )
// Where the middle of a chip's marker is drawn in the chart.
const drawnAt = (chip: HTMLElement, container: HTMLElement) => {
  const [x, y] = (
    markerOf(chip)
      .querySelector('g')
      ?.getAttribute('transform')
      ?.match(/-?[\d.]+/g) ?? []
  ).map(Number)
  return { x: plotBox(container).left + x, y: plotTop(container) + y }
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the rail', () => {
  it('has no row or rail, and draws no marker, without a provider', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, undefined)
    hover(container, 2)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(plotHeight(container)).toBe(352)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(rpc.list).not.toHaveBeenCalled()
  })

  // The chart is 400 px high: 36 over the plot for the markers, and 10 for the rail and 36 for the axis under it.
  it.each([
    ['a line', lineChart(RISING)],
    ['an area', areaChart(RISING)],
    ['a bar', barChart(RISING, false)],
  ])('puts markers in a row over the plot of %s chart', async (_name, chart) => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-01T09:00:00Z'), burstNote('Bots', '2026-05-03T09:00:00Z')],
      chart,
    )

    const chips = await findChips()
    expect(chips.map(chip => centerOf(chip).y)).toEqual([28, 28])
    expect(plotHeight(container)).toBe(318)
    // Each button is over its marker, for the keyboard's focus ring.
    for (const chip of chips) {
      const { x, y } = drawnAt(chip, container)
      expect([x, y]).toEqual([expect.closeTo(centerOf(chip).x, 5), centerOf(chip).y])
    }
  })

  it('puts each chip at its own time', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T12:00:00Z')])

    const { left, width } = plotBox(container)
    expect(centerOf(await marker(/^Launch/)).x).toBeCloseTo(left + width * 0.75, 1)
  })

  it('gives notes of one day a chip each where there is room, opening its own', async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-02T01:00:00Z'),
      personNote('Sale', '2026-05-02T12:00:00Z'),
    ])

    const note = within(await openNotes(/^Sale, May\s2/))
    expect(note.getByText('Sale')).toBeTruthy()
    expect(note.queryByText('Launch')).toBeNull()
  })

  // A bar stands centred on its bucket's start, so by its own time this note would sit nearer the next day's bar.
  it('puts a chip under its bar on a bar chart', async () => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Late', '2026-05-02T20:00:00Z')],
      barChart(RISING, false),
    )

    const { left, width } = plotBox(container)
    expect(centerOf(await marker(/^Late/)).x).toBeCloseTo(left + width / 2, 1)
  })

  // Nothing on the chart may move when its notes arrive.
  it('keeps the row and the rail while notes load, and after they come', async () => {
    let load = () => {}
    rpc.list.mockReturnValueOnce(
      new Promise(resolve => {
        load = () =>
          resolve(create(ListResponseSchema, { annotations: [personNote('Launch', '2026-05-02T09:00:00Z')] }))
      }),
    )
    const { container } = await renderChart(OrgRole.VIEWER, [])
    expect(plotHeight(container)).toBe(318)
    expect(screen.queryAllByRole('button')).toHaveLength(0)

    load()
    await marker(/^Launch/)
    expect(plotHeight(container)).toBe(318)
  })

  it('keeps the row and the rail after they fail to load', async () => {
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    const { container } = await renderChart(OrgRole.VIEWER, [])

    expect(plotHeight(container)).toBe(318)
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  // Past 1,000 notes the chart draws the earliest 1,000, the ones read, and says the later ones are left out, so a
  // member can still manage the notes of a dense window.
  it('draws the earliest 1,000 notes over 1,000, and says so', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 500 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    const { container } = await renderChart(OrgRole.MEMBER, [])

    // Over the plot's bottom left corner, clear of the rail under it.
    const notice = await screen.findByText('Showing only the earliest notes: pick a shorter range for later ones')
    expect(cornerOf(notice).y).toBeLessThan(plotTop(container) + plotHeight(container))
    expect(await marker(/^500 notes, May\s1/)).toBeTruthy()
    hover(container, 3)
    expect(await marker(/^Add a note, May\s3/)).toBeTruthy()
    // They open in the drawer, where a member manages them.
    expect(within(await openNotes(/^500 notes, May\s2/)).getByText('Note 2.0')).toBeTruthy()
    // A thousand notes and a list of 500 take seconds on a busy machine.
  }, 30_000)

  // A page can hold fewer notes than asked for and still not be the last, when the server leaves out notes it can't
  // show, so the notice names no count it may not have.
  it('says the later notes are left out without a count, when pages run short', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 499 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    await renderChart(OrgRole.MEMBER, [])

    expect(
      await screen.findByText(/^Showing only the earliest notes: pick a shorter range for later ones$/),
    ).toBeTruthy()
    expect(screen.queryByText(/1,000/)).toBeNull()
  }, 30_000)

  it('names a chip by its note, and the bucket it is in the way the chart does', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('**Launch** v2\nOn every plan', '2026-05-02T09:00:00Z')])

    // The year shows once the date falls outside the current one.
    expect(await marker(/^Launch v2, May\s2(,\s2026)?$/)).toBeTruthy()
  })

  it('draws the top note of a marker with a count of them all, and fans out three', async () => {
    const hours = [9, 10, 11, 12, 13].map(hour => `2026-05-02T${`${hour}`.padStart(2, '0')}:00:00Z`)
    await renderChart(
      OrgRole.VIEWER,
      hours.map(start => personNote(start, start)),
      barChart(RISING, false),
    )
    const stack = await marker(/^5 notes, May\s2(,\s2026)?$/)
    expect(markerOf(stack).querySelectorAll('[data-chip-face]')).toHaveLength(1)
    expect(markerOf(stack).querySelector('text')?.textContent).toBe('5')
    expect(fanned()).toHaveLength(0)

    pointAt(stack)

    expect(fanned()).toHaveLength(3)
    // They are drawn outside the page, out of reach of its marker.
    expect(fanned()[0].closest('main')).toBeNull()
    expect(fanned()[0].closest('[data-pug-no-capture]')).not.toBeNull()
  })

  describe('on a chart too dense for them', () => {
    const MONTH = Array.from({ length: 31 }, () => [1])

    it('merges chips into a stack, named by its first day and its last', async () => {
      const notes = [
        personNote('Launch', '2026-05-02T09:00:00Z'),
        personNote('Fix', '2026-05-03T01:00:00Z'),
        personNote('Sale', '2026-05-20T09:00:00Z'),
      ]
      await renderChart(OrgRole.VIEWER, notes, lineChart(daily(...MONTH)), may(1, 32))

      const [stack, single, ...rest] = (await findChips()).map(chip => chip.getAttribute('aria-label'))
      expect(stack).toMatch(/^2 notes, May\s2(,\s2026)? to May\s3(,\s2026)?$/)
      expect(single).toMatch(/^Sale, May\s20/)
      expect(rest).toEqual([])
    })

    // One marker covers the places of the days beside its own, where nothing could be added with a pointer.
    it('puts the + under a marker in its way, and leaves the marker where it is', async () => {
      const { container } = await renderChart(
        OrgRole.MEMBER,
        [personNote('Launch', '2026-05-15T09:00:00Z')],
        lineChart(daily(...MONTH)),
        may(1, 32),
      )
      const chip = await marker(/^Launch/)
      const before = centerOf(chip)

      const { left, width } = plotBox(container)
      fireEvent.mouseMove(plotOf(container), { clientX: left + (width * 15) / 30 })
      const add = centerOf(await marker(/^Add a note, May\s16/))
      expect(Math.abs(add.x - before.x)).toBeLessThan(28)
      expect(add.y).toBe(60)
      expect(centerOf(chip)).toEqual(before)

      fireEvent.mouseMove(plotOf(container), { clientX: left + (width * 19) / 30 })
      expect(centerOf(await marker(/^Add a note, May\s20/)).y).toBe(28)
    })
  })

  // The least that WCAG 2.2 asks of a target (2.5.8).
  it('has 24 px each way for all that it lets a person press', async () => {
    const minutes = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => personNote(`Note ${from + i}`, `2026-05-01T09:0${from + i}:00Z`))
    const { container } = await renderChart(OrgRole.MEMBER, [
      ...minutes(0, 5),
      personNote('Launch', '2026-05-03T09:00:00Z'),
      rangeNote('Sale', '2026-04-20T00:00:00Z', '2026-05-20T00:00:00Z'),
    ])
    hover(container, 2)
    await marker(/^Add a note, May\s2/)

    const sizes = [...container.querySelectorAll<HTMLElement>('[data-chart-notes] button')].map(({ style }) => [
      style.width,
      style.height,
    ])
    // The buttons of a marker of five notes and a marker alone, the "+", and the pill, as wide as its words.
    expect(sizes.sort()).toEqual([
      ['', '24px'],
      ['28px', '28px'],
      ['28px', '28px'],
      ['28px', '28px'],
    ])
  })

  it('shows chips without a pointer, in print and Share too', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    expect((await marker(/^Launch/)).className).not.toMatch(/(^|\s)(invisible|print:hidden)(\s|$)/)
  })

  // A page keeps its last result on screen while the next one loads, so for a moment the notes can be another
  // window's. A note goes on a bucket the chart draws or on none, never onto the last one for being later.
  it("keeps a note off a chart that doesn't draw its bucket", async () => {
    const { container, redraw } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-11T09:00:00Z')],
      lineChart(RISING),
      may(10, 13),
    )
    hover(container, 3)

    await screen.findByText('Sun, May 3')
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByText('Launch')).toBeNull()

    await redraw(lineChart(startingOn(10, 11, 12)))
    expect(await marker(/^Launch, May\s11/)).toBeTruthy()
  })

  // The last bucket runs to its own end, by the chart's granularity.
  it('keeps a note from late in the last week on it', async () => {
    const weekly = lineChart(startingOn(3, 10, 17), undefined, Granularity.WEEK)
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-22T09:00:00Z')], weekly, may(3, 24))

    expect(await marker(/^Launch/)).toBeTruthy()
  })

  // A bar chart's axis ends half a bucket past its last bar.
  it("keeps a note from late in a bar chart's last day", async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Late', '2026-05-03T20:00:00Z')], barChart(RISING, false))

    expect(await marker(/^Late, May\s3/)).toBeTruthy()
  })

  it("draws each note's emoji, or its category's, and asks no site for an icon", async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await renderChart(OrgRole.VIEWER, [
      personNote('Party https://x.com/a', '2026-05-02T08:00:00Z', { emoji: String.fromCodePoint(0x1f389) }),
      personNote('v2', '2026-05-02T09:00:00Z', { category: Category.RELEASE }),
    ])

    const stack = await marker(/^2 notes/)
    expect(markerOf(stack).querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f680.svg')
    pointAt(stack)
    const drawn = [...document.querySelectorAll('[data-note-fan] img')].map(img => img.getAttribute('src'))
    expect(drawn).toEqual(['/twemoji/1f680.svg', '/twemoji/1f389.svg'])
    expect(fetcher).not.toHaveBeenCalled()
  })
})

const barOf = (text: string) => document.querySelector<HTMLElement>(`[data-note-bar="id-${text}"]`) as HTMLElement
const barsDrawn = () => document.querySelectorAll('[data-note-bar]')
const bandOf = (text: string) => document.querySelector(`[data-note-band="id-${text}"]`)
const px = (length: string) => Number.parseFloat(length)

describe('a range in the rail', () => {
  // A day and a quarter from the middle of the first day.
  const SALE = rangeNote('Sale', '2026-05-01T12:00:00Z', '2026-05-02T18:00:00Z')

  it('has its marker at its start, and a bar under the plot to its end', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [SALE])
    const chip = await marker(/^Sale/)

    const { left, width } = plotBox(container)
    expect(centerOf(chip).x).toBeCloseTo(left + width * 0.25, 1)
    const bar = barOf('Sale')
    expect(cornerOf(bar)).toEqual({ x: expect.closeTo(left + width * 0.25, 1), y: 36 + 318 + 4 })
    expect(px(bar.style.width)).toBeCloseTo(width * 0.625, 1)
    expect(plotHeight(container)).toBe(318)
  })

  it('has its bar under whole bars on a bar chart, and its chip under the first', async () => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [rangeNote('Sale', '2026-05-02T20:00:00Z', '2026-05-03T21:00:00Z')],
      barChart(RISING, false),
    )
    const chip = await marker(/^Sale/)

    const { left, width } = plotBox(container)
    expect(centerOf(chip).x).toBeCloseTo(left + width / 2, 1)
    expect(cornerOf(barOf('Sale')).x).toBeCloseTo(left + width / 3, 1)
    expect(px(barOf('Sale').style.width)).toBeCloseTo((width * 2) / 3, 1)
  })

  it('is named by when it runs, not by the bucket it starts in', async () => {
    await renderChart(OrgRole.VIEWER, [SALE])

    expect(await marker(/^Sale, May 1, (2026, )?12:00 to May 2, (2026, )?18:00 UTC, 1\sday\s6\shours$/)).toBeTruthy()
  })

  it('is one stop for the keyboard', async () => {
    await renderChart(OrgRole.VIEWER, [SALE])
    await marker(/^Sale/)

    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(barOf('Sale').tabIndex).toBe(-1)
  })

  describe('from before the window, or past it', () => {
    const tabs = () => ['started', 'continues'].map(tab => screen.queryByText(new RegExp(`^${tab}`))?.textContent)

    it("says when it started, from the plot's left edge", async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T00:00:00Z'),
      ])
      const chip = await marker(/^Sale, Apr 20/)

      const { left, width } = plotBox(container)
      expect(centerOf(chip).x).toBe(left)
      expect(cornerOf(barOf('Sale')).x).toBe(left)
      expect(px(barOf('Sale').style.width)).toBeCloseTo(width / 2, 1)
      const [started, continues] = tabs()
      expect(started).toMatch(/^started Apr 20(, 2026)?$/)
      expect(continues).toBeUndefined()
    })

    // They went out, and didn't start.
    it("says from when a site's new versions are", async () => {
      const endTime = timestampFromDate(new Date('2026-05-02T00:00:00Z'))
      const note = siteReleaseNote('app.example.com', 7, { start: '2026-04-20T09:00:00Z', endTime })
      await renderChart(OrgRole.VIEWER, [note])
      await marker(/^7 new versions/)

      expect(screen.getByText(/^from Apr 20(, 2026)?$/)).toBeTruthy()
      expect(tabs()).toEqual([undefined, undefined])
    })

    it("says that it continues, at the plot's right edge", async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-05-02T00:00:00Z', '2026-05-09T00:00:00Z'),
      ])
      await marker(/^Sale/)

      const { left, width } = plotBox(container)
      expect(cornerOf(barOf('Sale')).x + px(barOf('Sale').style.width)).toBeCloseTo(left + width, 1)
      expect(tabs()).toEqual([undefined, 'continues'])
    })

    // On a line chart the last day starts at the plot's right edge.
    it('has the narrowest bar, inside the plot, when it starts on the last day', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-05-03T06:00:00Z', '2026-05-09T00:00:00Z'),
      ])
      await marker(/^Sale/)

      const { left, width } = plotBox(container)
      expect(barOf('Sale').style.width).toBe('4px')
      expect(cornerOf(barOf('Sale')).x).toBeCloseTo(left + width - 4, 1)
    })

    it('says so of an ongoing one, in a window that is over', async () => {
      await renderChart(OrgRole.VIEWER, [personNote('Sale', '2026-05-02T00:00:00Z', { ongoing: true })])
      await marker(/^Sale/)

      expect(tabs()).toEqual([undefined, 'continues'])
    })

    it('says neither of a range that starts and ends as the window does', async () => {
      await renderChart(OrgRole.VIEWER, [
        rangeNote('First', '2026-05-01T00:00:00Z', '2026-05-02T12:00:00Z'),
        rangeNote('Last', '2026-05-02T12:00:00Z', '2026-05-04T00:00:00Z'),
      ])
      await marker(/^Last/)

      expect(barsDrawn()).toHaveLength(2)
      expect(tabs()).toEqual([undefined, undefined])
    })

    it('says both over the line of its frame, which runs along the middle of the markers', async () => {
      await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T00:00:00Z'),
        rangeNote('Trial', '2026-05-02T00:00:00Z', '2026-05-09T00:00:00Z'),
      ])
      const middle = centerOf(await marker(/^Sale/)).y

      for (const word of [screen.getByText(/^started/), screen.getByText('continues')]) {
        expect(cornerOf(word).y + px(word.style.height)).toBeLessThan(middle)
      }
    })

    it.each([
      ['before it on a line chart', lineChart(RISING), may(1, 4), true],
      ['before it among many bars', barChart(daily(...Array.from({ length: 31 }, () => [1])), false), may(1, 32), true],
      ['after it on a wide last bar', barChart(RISING, false), may(1, 4), false],
    ])('says that it continues clear of the "+" that rests there: %s', async (_name, chart, range, before) => {
      const { container } = await renderChart(
        OrgRole.MEMBER,
        [rangeNote('Sale', '2026-05-02T00:00:00Z', '2026-06-09T00:00:00Z')],
        chart,
        range,
      )
      const plus = cornerOf(await marker(/^Add a note/)).x

      const { left, width } = plotBox(container)
      const word = screen.getByText('continues')
      const end = left + width - (px(word.style.right) || 0)
      if (before) expect(end).toBeCloseTo(plus)
      else {
        expect(end).toBeCloseTo(left + width)
        expect(end - axisLabelWidth('continues')).toBeGreaterThan(plus + MARKER_SIZE)
      }
    })

    // The word would run into the next chip, whose card says the same.
    it('says neither where a chip is in the way', async () => {
      await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T00:00:00Z'),
        personNote('Launch', '2026-05-01T03:00:00Z'),
        rangeNote('Trial', '2026-05-02T00:00:00Z', '2026-05-09T00:00:00Z'),
        personNote('Fix', '2026-05-03T00:00:00Z'),
      ])
      await marker(/^Launch/)

      expect(tabs()).toEqual([undefined, undefined])
    })

    // It would be one note's day beside all of theirs.
    it('leaves the day out of a stack', async () => {
      await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T00:00:00Z'),
        rangeNote('Trial', '2026-04-25T09:00:00Z', '2026-05-02T12:00:00Z'),
      ])
      await marker(/^2 notes/)

      expect(tabs()).toEqual([undefined, undefined])
    })
  })

  describe('that is still going', () => {
    const SINCE = (start: string) => personNote('Outage', start, { ongoing: true })
    const DEPLOY = rangeNote('Deploy', '2026-05-01T09:00:00Z', '2026-05-01T10:00:00Z')
    const liveDots = () => [...document.querySelectorAll<HTMLElement>('[data-note-live]')]

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-05-03T12:00:00Z'))
    })

    it('has a live dot where its bar ends', async () => {
      await renderChart(OrgRole.VIEWER, [SALE, SINCE('2026-05-01T06:00:00Z')])
      await marker(/^Outage.* to now, 2\sdays\s6\shours$/)

      expect(liveDots()).toHaveLength(1)
      expect(barOf('Outage').contains(liveDots()[0])).toBe(true)
      expect(screen.queryByText('continues')).toBeNull()
    })

    // As an incident of the last few hours is, on a chart of days.
    it('has it on its marker while it is shorter than a bucket', async () => {
      await renderChart(OrgRole.VIEWER, [SINCE('2026-05-03T09:00:00Z'), DEPLOY])
      const chip = await marker(/^Outage/)

      expect(barsDrawn()).toHaveLength(0)
      expect(liveDots()).toHaveLength(1)
      expect([...chip.children]).toEqual(liveDots())
      // As long as its marker, the second, waits to come in.
      expect(liveDots()[0].style.animationDelay).toBe('0.1s')
    })

    it.each([
      ['while the first ones come in', 1_500, '0.1s'],
      ['once the first ones are in', 2_000, '0s'],
    ])('has it with its marker when that comes %s', async (_, after, delay) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      vi.setSystemTime(new Date('2026-05-03T12:00:00Z'))
      const { store } = await renderChart(OrgRole.VIEWER, [DEPLOY])
      await act(() => vi.advanceTimersByTimeAsync(after))

      serveNotes([DEPLOY, SINCE('2026-05-03T09:00:00Z')])
      await act(async () => store.set(annotationsRevisionAtom, n => n + 1))
      await act(() => vi.advanceTimersByTimeAsync(200))

      expect(liveDots()[0].style.animationDelay).toBe(delay)
    })

    it('has none in a window that is over', async () => {
      vi.setSystemTime(new Date('2026-05-04T00:00:00Z'))
      await renderChart(OrgRole.VIEWER, [SINCE('2026-05-01T06:00:00Z')])
      await marker(/^Outage/)

      expect(screen.getByText('continues')).toBeTruthy()
      expect(liveDots()).toEqual([])
    })
  })

  describe('that overlaps another', () => {
    // Two days each, from every six hours.
    const overlapping = (count: number) =>
      Array.from({ length: count }, (_, i) => {
        const hour = `${6 * i}`.padStart(2, '0')
        return rangeNote(`Range ${i + 1}`, `2026-05-01T${hour}:00:00Z`, `2026-05-03T${hour}:00:00Z`)
      })

    it('gets a lane of its own, 6 px under the last', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, overlapping(3))
      await marker(/^Range 1/)

      const under = (text: string) => cornerOf(barOf(text)).y - plotTop(container) - plotHeight(container)
      expect(['Range 1', 'Range 2', 'Range 3'].map(under)).toEqual([4, 10, 16])
      expect(plotHeight(container)).toBe(306)
      expect(screen.queryByText('+1')).toBeNull()
    })

    it('is counted on a fourth lane once three are taken', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, overlapping(4))
      await marker(/^Range 1/)

      // 28 px of rail.
      expect(plotHeight(container)).toBe(300)
      expect(cornerOf(barOf('Range 4')).y).toBe(36 + 300 + 4 + 18)
      expect(screen.getByText('+1')).toBeTruthy()
      // That lane is no one range's, so it is in no category's color.
      expect(['Range 3', 'Range 4'].map(text => barOf(text).style.backgroundColor !== '')).toEqual([true, false])
    })

    // Four lanes, the last of which two ranges share.
    it('takes the rail no further', async () => {
      const others = overlapping(4)
      const { container } = await renderChart(OrgRole.VIEWER, [
        ...others,
        rangeNote('Range 5', '2026-05-01T20:00:00Z', '2026-05-03T20:00:00Z'),
      ])
      await marker(/^Range 1/)

      expect(plotHeight(container)).toBe(300)
      expect(cornerOf(barOf('Range 5'))).toMatchObject({ y: 36 + 300 + 4 + 18 })
      expect(screen.getByText('+2')).toBeTruthy()
    })
  })

  describe('pointed at on its bar', () => {
    const TRIAL = rangeNote('Trial', '2026-05-02T00:00:00Z', '2026-05-03T12:00:00Z')

    it('shows its card and its band, and dims the other bars', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL])
      await marker(/^Trial/)
      expect([bandOf('Sale'), bandOf('Trial')]).toEqual([null, null])

      fireEvent.mouseEnter(barOf('Trial'))

      await waitFor(() => expect(openCard()?.textContent).toContain('Trial'))
      expect(bandOf('Sale')).toBeNull()
      expect(bandOf('Trial')).not.toBeNull()
      expect(['Sale', 'Trial'].map(text => Number(barOf(text).style.opacity || 1) < 1)).toEqual([true, false])

      fireEvent.mouseLeave(barOf('Trial'), { relatedTarget: plotOf(container) })
      await waitFor(() => expect(bandOf('Trial')).toBeNull())
    })

    it('opens with a click, whose chip has the focus once it closes', async () => {
      await renderChart(OrgRole.VIEWER, [SALE, TRIAL])
      const chip = await marker(/^Trial/)

      fireEvent.pointerDown(barOf('Trial'), { pointerType: 'mouse' })
      clickWith(barOf('Trial'), 'mouse')

      const drawer = await screen.findByRole('dialog')
      expect(within(drawer).getByText('Trial')).toBeTruthy()
      expect(within(drawer).queryByText('Sale')).toBeNull()
      fireEvent.keyDown(drawer, { key: 'Escape' })
      await waitFor(() => expect(document.activeElement).toBe(chip))
    })

    it('opens alone when its chip is one of a stack', async () => {
      await renderChart(OrgRole.VIEWER, [SALE, personNote('Launch', '2026-05-01T12:10:00Z')])
      const stack = await marker(/^2 notes/)

      fireEvent.pointerDown(barOf('Sale'), { pointerType: 'mouse' })
      clickWith(barOf('Sale'), 'mouse')

      const drawer = await screen.findByRole('dialog')
      expect(within(drawer).getByText('Sale')).toBeTruthy()
      expect(within(drawer).queryByText('Launch')).toBeNull()
      fireEvent.keyDown(drawer, { key: 'Escape' })
      await waitFor(() => expect(document.activeElement).toBe(stack))
    })
  })

  describe('over the whole window', () => {
    const WINTER = rangeNote('**Winter** sale', '2026-04-20T09:00:00Z', '2026-05-20T00:00:00Z')

    it('is a pill over the plot, in place of a marker and a band', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [WINTER])

      const pill = await marker(/^Winter sale: all of this window$/)
      expect(pill.textContent).toBe('Winter sale: all of this window')
      expect(pill.querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f4cc.svg')
      expect(cornerOf(pill)).toEqual({ x: plotBox(container).left, y: 0 })
      // It has 28 px of its own over the row of markers.
      expect(plotHeight(container)).toBe(290)
      expect([chipsDrawn(), [...barsDrawn()], bandOf('**Winter** sale')]).toEqual([[], [], null])
    })

    // A burst's is dashed too: pug wrote it, and nobody can edit it.
    it.each([
      ["a person's", WINTER, false],
      [
        'one pug wrote',
        pugNote('Traffic from one source', '2026-04-20T09:00:00Z', Origin.TRAFFIC_SOURCE, {
          endTime: timestampFromDate(new Date('2026-05-20T00:00:00Z')),
        }),
        true,
      ],
    ])('has a dashed border only for a note pug wrote: %s', async (_name, note, dashed) => {
      await renderChart(OrgRole.VIEWER, [note])

      expect((await marker(/: all of this window$/)).classList.contains('border-dashed')).toBe(dashed)
    })

    it('keeps a page translator off the name of a site that has a new version', async () => {
      const endTime = timestampFromDate(new Date('2026-05-20T00:00:00Z'))
      const note = siteReleaseNote('app.example.com', 7, { start: '2026-04-20T09:00:00Z', endTime })
      await renderChart(OrgRole.VIEWER, [note])

      const pill = await marker(/^7 new versions of app\.example\.com: all of this window$/)
      expect(pill.querySelector('[translate="no"]')?.textContent).toBe('app.example.com')
    })

    // Beside the words, nothing of it would be left to read there.
    it('has only its title on a narrow plot', async () => {
      size.width = 240
      await renderChart(OrgRole.VIEWER, [WINTER])

      expect((await marker(/^Winter sale: all of this window$/)).textContent).toBe('Winter sale')
    })

    it('opens its note', async () => {
      await renderChart(OrgRole.VIEWER, [WINTER])
      const pill = await marker(/^Winter sale: all of this window$/)

      fireEvent.click(pill)

      const drawer = await screen.findByRole('dialog')
      expect(within(drawer).getByText(/^Apr 20/)).toBeTruthy()
      fireEvent.keyDown(drawer, { key: 'Escape' })
      await waitFor(() => expect(document.activeElement).toBe(pill))
    })

    // As a campaign is on a chart of its own dates.
    it('leaves the day it starts on to a new note, by pointer and by keyboard', async () => {
      const { container } = await renderChart(OrgRole.MEMBER, [
        rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-04T00:00:00Z'),
      ])
      await marker(/^Sale: all of this window$/)

      hover(container, 1)
      expect(await marker(/^Add a note, May\s1/)).toBeTruthy()

      hover(container, 2)
      const second = await marker(/^Add a note, May\s2/)
      act(() => second.focus())
      fireEvent.keyDown(second, { key: 'ArrowLeft' })
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Add a note, May\s1/)
    })

    // React takes the pill for a part of the plot, so the chart hears of nothing leaving it.
    it('ends the hover of the plot when the pointer goes on to it', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [WINTER])
      const pill = await marker(/^Winter sale/)
      hover(container, 2)
      await waitFor(() => expect(hasCrosshair(container)).toBe(true))

      fireEvent.mouseLeave(plotOf(container), { relatedTarget: pill })
      fireEvent.pointerEnter(pill)

      await waitFor(() => expect(hasCrosshair(container)).toBe(false))
    })

    it('shares one pill with the others', async () => {
      await renderChart(OrgRole.VIEWER, [WINTER, rangeNote('Beta', '2026-05-01T00:00:00Z', '2026-05-04T00:00:00Z')])

      fireEvent.click(await marker(/^2 notes: all of this window$/))

      const drawer = within(await screen.findByRole('dialog'))
      expect(drawer.getByRole('button', { name: /Winter sale/ })).toBeTruthy()
      expect(drawer.getByRole('button', { name: /Beta/ })).toBeTruthy()
    })
  })

  it('is its marker alone when it is shorter than a bucket', async () => {
    await renderChart(OrgRole.VIEWER, [
      rangeNote('Outage', '2026-05-01T09:00:00Z', '2026-05-01T12:00:00Z'),
      rangeNote('Sale', '2026-05-02T18:00:00Z', '2026-05-03T18:00:00Z'),
    ])

    const outage = await marker(/^Outage, May 1, (2026, )?09:00 to 12:00 UTC, 3\shours$/)
    expect(outage.childElementCount).toBe(0)
    expect([...barsDrawn()]).toEqual([barOf('Sale')])
  })

  // Its chip is in the place of the first bucket's "+".
  it('from before the window leaves the keyboard a way to add a note on its first day', async () => {
    await renderChart(OrgRole.MEMBER, [rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T00:00:00Z')])
    const add = await marker(/^Add a note, May\s3/)
    const reached = [add]
    add.focus()
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
      reached.push(document.activeElement as HTMLElement)
    }

    expect(reached.map(button => button.getAttribute('aria-label')?.slice(0, 17))).toEqual([
      expect.stringMatching(/^Add a note, May\s3/),
      expect.stringMatching(/^Add a note, May\s2/),
      expect.stringMatching(/^Add a note, May\s1/),
      expect.stringMatching(/^Sale, Apr 20/),
    ])
  })
})

describe("a marker's rim, and its line down the plot", () => {
  const CAMPAIGN = categoryColor(Category.CAMPAIGN)
  const campaign = (text: string, start: string, end?: string) => {
    const fields = { category: Category.CAMPAIGN }
    return end ? rangeNote(text, start, end, fields) : personNote(text, start, fields)
  }
  const SALE = campaign('Sale', '2026-05-01T12:00:00Z', '2026-05-02T18:00:00Z')
  const CUT = campaign('Sale', '2026-04-20T00:00:00Z', '2026-05-02T18:00:00Z')
  const LAUNCH = campaign('Launch', '2026-05-01T12:00:00Z')
  const outage = (start: string) => rangeNote('Outage', start, '2026-05-03T00:00:00Z', { category: Category.INCIDENT })

  const drawn = async () =>
    (await findChips()).map(chip => {
      const drawing = markerOf(chip)
      const solid = drawing.getAttribute('class')?.includes('stroke-dasharray:none') ? 'solid' : 'dashed'
      return [
        drawing.style.getPropertyValue('--chart-marker-border'),
        drawing.querySelector('line') ? solid : 'no line',
      ]
    })

  it.each<[string, Annotation[], string[][], ReactElement?]>([
    ['a moment', [LAUNCH], [['', 'dashed']]],
    [
      'a range shorter than a bucket',
      [campaign('Sale', '2026-05-01T12:00:00Z', '2026-05-01T18:00:00Z')],
      [['', 'dashed']],
    ],
    ['a range, whose frame has its side there', [SALE], [[CAMPAIGN, 'no line']]],
    ['a range cut by the window', [CUT], [[CAMPAIGN, 'no line']]],
    ['a range on a bar chart', [SALE], [[CAMPAIGN, 'no line']], barChart(RISING, false)],
    // On a line chart the last day starts at the plot's right edge.
    [
      'a range with no room for a frame',
      [campaign('Sale', '2026-05-03T06:00:00Z', '2026-05-09T00:00:00Z')],
      [[CAMPAIGN, 'solid']],
    ],
    [
      'ranges that overlap, which have no frames',
      [SALE, outage('2026-05-02T00:00:00Z')],
      [
        [CAMPAIGN, 'solid'],
        [categoryColor(Category.INCIDENT), 'solid'],
      ],
    ],
    [
      'two ranges of a category',
      [SALE, campaign('Trial', '2026-05-01T12:10:00Z', '2026-05-03T00:00:00Z')],
      [[CAMPAIGN, 'solid']],
    ],
    ['two ranges of two', [SALE, outage('2026-05-01T12:10:00Z')], [['', 'solid']]],
    ['a moment where a frame has its side', [LAUNCH, SALE], [['', 'no line']]],
    ['a moment before a frame', [campaign('Launch', '2026-05-01T11:00:00Z'), SALE], [['', 'dashed']]],
    ['a moment where the window cuts a frame', [campaign('Launch', '2026-05-01T00:00:00Z'), CUT], [['', 'dashed']]],
    // Its marker is over the middle of a bar, and the frame's side at the bar's edge.
    ['a moment and a range on a bar chart', [LAUNCH, SALE], [['', 'dashed']], barChart(RISING, false)],
  ])('are right for %s', async (_name, notes, expected, chart) => {
    await renderChart(OrgRole.VIEWER, notes, chart)

    expect(await drawn()).toEqual(expected)
  })

  // The one frame there starts at the second range, a day after the marker's place.
  it('keep the line of a first range that has no frame when the next one has', async () => {
    await renderChart(
      OrgRole.VIEWER,
      [
        campaign('Sale', '2026-05-02T00:00:00Z', '2026-05-06T00:00:00Z'),
        campaign('Flash sale', '2026-05-05T00:00:00Z', '2026-05-06T00:00:00Z'),
        campaign('Trial', '2026-05-06T00:00:00Z', '2026-05-20T00:00:00Z'),
      ],
      lineChart(daily(...Array.from({ length: 31 }, () => [1]))),
      may(1, 32),
    )
    await marker(/^2 notes/)

    expect(document.querySelectorAll('[data-note-band]')).toHaveLength(1)
    expect(await drawn()).toEqual([
      [CAMPAIGN, 'solid'],
      [CAMPAIGN, 'solid'],
    ])
  })
})

describe('pointing at a marker', () => {
  // By its time this note is nearer the next day's point, which is where a pointer on the plot would land.
  const LATE = personNote('Late', '2026-05-02T20:00:00Z')

  it.each([
    ['hovering', pointAt],
    ['focusing its button', (chip: HTMLElement) => act(() => chip.focus())],
  ])('%s opens its card, and hovers its bucket', async (_name, point) => {
    await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)

    point(chip)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    await waitFor(() => expect(openCard()?.textContent).toContain('Late'))
  })

  // The crosshair would read as a second line beside the marker's, and the box as a second card.
  it('puts its card in place of the crosshair and the hover box', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    hover(container, 2)
    await screen.findByText('Sat, May 2')
    expect([hasCrosshair(container), boxShows()]).toEqual([true, true])

    pointAt(chip)
    expect([hasCrosshair(container), boxShows()]).toEqual([false, false])
    expect(hoverDots(container)).not.toHaveLength(0)

    pointAway(chip, container)
    await waitFor(() => expect([hasCrosshair(container), boxShows()]).toEqual([true, true]))
  })

  // Across the gap between them, so a person can read the card with the pointer, and back.
  it('keeps its card while the pointer is on the card or the marker', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    pointAt(chip)
    const card = await waitFor(() => openCard() as Element)

    pointAway(chip, container)
    fireEvent.mouseOver(card, { relatedTarget: plotOf(container) })
    await pastGrace()
    expect(openCard()).toBe(card)

    fireEvent.mouseOut(card, { relatedTarget: hitOf(chip) })
    await pastGrace()
    expect(openCard()).toBe(card)

    pointAway(chip, container)
    await waitFor(() => expect(openCard()).toBeNull())
  })

  // Esc in the drawer gives a chip the focus back, and a browser takes that for the keyboard's.
  it('gives way to a pointer on the chart while a chip has the focus', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    act(() => chip.focus())
    await screen.findByText('Sat, May 2')
    const card = openCard() as Element
    expect(card.textContent).toContain('Late')

    // Someone who magnifies the page reads the card with the pointer.
    fireEvent.pointerMove(card, pointerAt(3))
    fireEvent.pointerMove(chip, { clientX: centerOf(chip).x })
    expect(openCard()).toBe(card)
    expect([hasCrosshair(container), boxShows()]).toEqual([false, false])

    fireEvent.pointerMove(plotOf(container), pointerAt(3))
    hover(container, 3)
    await screen.findByText('Sun, May 3')
    expect([hasCrosshair(container), boxShows('Sun, May 3')]).toEqual([true, true])
    expect(openCard()).toBeNull()
    expect(document.activeElement).toBe(chip)

    // The pointer keeps the hover as the focus goes elsewhere.
    act(() => chip.blur())
    await settle()
    expect([hasCrosshair(container), boxShows('Sun, May 3')]).toEqual([true, true])
  })

  // A note read since, from earlier in the same bucket, gets a marker of its own before this one.
  it('keeps its focus and card on its note when another marker comes before it', async () => {
    const MORNING = personNote('Morning', '2026-05-02T08:00:00Z')
    const { store } = await renderChart(OrgRole.VIEWER, [MORNING, LATE])
    const chip = await marker(/^Late/)
    act(() => chip.focus())
    await screen.findByText('Sat, May 2')

    serveNotes([personNote('Dawn', '2026-05-02T01:00:00Z'), MORNING, LATE])
    await act(async () => store.set(annotationsRevisionAtom, n => n + 1))
    await waitFor(() => expect(chipsDrawn()).toHaveLength(3))

    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Late/)
    expect(openCard()?.textContent).toContain('Late')
  })

  it('gives them back once Esc closes its card', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    act(() => chip.focus())
    await screen.findByText('Sat, May 2')

    fireEvent.keyDown(chip, { key: 'Escape' })

    expect(openCard()).toBeNull()
    expect([hasCrosshair(container), boxShows()]).toEqual([true, true])
  })

  it('gives them back when its notes go while it is pointed at', async () => {
    const page = (range?: { from: Date; to: Date }) => (
      <AnnotationsProvider range={range} granularity={Granularity.DAY}>
        {lineChart(RISING)}
      </AnnotationsProvider>
    )
    const { container, redraw } = await renderPage(OrgRole.VIEWER, [LATE], page(may(1, 4)))
    pointAt(await marker(/^Late/))
    await screen.findByText('Sat, May 2')
    expect([hasCrosshair(container), boxShows()]).toEqual([false, false])

    await redraw(page())
    hover(container, 2)
    await waitFor(() => expect([hasCrosshair(container), boxShows()]).toEqual([true, true]))
  })

  it('opens no card for a marker that goes while it is pointed at, and comes back', async () => {
    const page = (from: number) => withNotes(lineChart(RISING), may(from, 4))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LATE], page(1))
    pointAt(await marker(/^Late/))
    await waitFor(() => expect(openCard()).not.toBeNull())

    await redraw(page(3))
    await waitFor(() => expect(chipsDrawn()).toHaveLength(0))
    await redraw(page(1))

    await marker(/^Late/)
    expect(openCard()).toBeNull()
  })

  // The first card waits for the pointer a moment after the pointer has gone on.
  it('goes from marker to marker', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Early', '2026-05-01T09:00:00Z'), LATE])
    const early = await marker(/^Early/)
    const late = await marker(/^Late/)
    pointAt(early)
    await screen.findByText('Fri, May 1')

    fireEvent.mouseLeave(hitOf(early), { relatedTarget: hitOf(late) })
    await pastGrace()

    expect(openCard()?.textContent).toContain('Late')
    expect(screen.getByText('Sat, May 2')).toBeTruthy()
  })

  it('goes with the pointer, a moment after it', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    pointAt(chip)
    await waitFor(() => expect(openCard()).not.toBeNull())

    pointAway(chip, container)

    expect(openCard()).not.toBeNull()
    await waitFor(() => expect(openCard()).toBeNull())
  })

  it('goes with the focus, and takes the hover with it', async () => {
    await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    act(() => chip.focus())
    await screen.findByText('Sat, May 2')

    act(() => chip.blur())

    await waitFor(() => expect(openCard()).toBeNull())
    await waitFor(() => expect(screen.queryByText('Sat, May 2')).toBeNull())
  })

  // A click leaves a chip focused, though not :focus-visible, which happy-dom says of any focus.
  it('leaves the hover to the pointer when the focus is from a click', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [LATE])
    const chip = await marker(/^Late/)
    vi.spyOn(chip, 'matches').mockReturnValue(false)

    act(() => chip.focus())
    await settle()
    expect(screen.queryByText('Sat, May 2')).toBeNull()

    hover(container, 3)
    const add = await marker(/^Add a note, May\s3/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))
    act(() => chip.blur())
    await settle()
    expect(add.dataset.hovered).toBe('true')
  })

  it('shows its card, which takes no focus', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('**Launch** v2\nOn every plan', '2026-05-02T09:00:00Z')])
    const focused = document.activeElement

    pointAt(await marker(/^Launch v2/))

    const card = (await screen.findByText(/^May 2, (2026, )?09:00 UTC/)).closest('[data-slot="tooltip-content"]')
    expect(card?.textContent).toContain('Launch v2')
    expect(card?.textContent).toContain('Ada')
    expect(document.activeElement).toBe(focused)
  })

  // React bubbles its events to the toolbar, though it is drawn at the end of the page.
  it('hovers its bucket from its card, whatever the pointer crossed to get there', async () => {
    await renderChart(OrgRole.MEMBER, [LATE])
    const hoveredAdd = () => document.querySelector('[data-note-add][data-hovered]')
    pointAt(await marker(/^Late/))
    await screen.findByText('Sat, May 2')
    const card = openCard() as Element

    fireEvent.pointerMove(rail(), { ...pointerAt(3), buttons: 0 })
    await waitFor(() => expect(hoveredAdd()).not.toBeNull())
    fireEvent.pointerMove(card, { ...pointerAt(3), buttons: 0 })

    await waitFor(() => expect(hoveredAdd()).toBeNull())
    expect(screen.queryByText('Sat, May 2')).not.toBeNull()
    expect(openCard()).toBe(card)
  })

  // A tooltip follows the pointer by the moves that reach the document, and a made-up one closes it.
  it('moves the hover without a word to the rest of the page', async () => {
    await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    const heard = vi.fn()
    for (const type of ['mousemove', 'mouseout']) document.addEventListener(type, heard)
    try {
      fireEvent.pointerMove(chip, { clientX: centerOf(chip).x, buttons: 0 })
      await screen.findByText('Sat, May 2')
      fireEvent.pointerLeave(rail(), { pointerType: 'touch' })
      await waitFor(() => expect(screen.queryByText('Sat, May 2')).toBeNull())
      expect(heard).not.toHaveBeenCalled()

      fireEvent.mouseMove(chip)
      fireEvent.mouseOut(chip)
      expect(heard).toHaveBeenCalledTimes(2)
    } finally {
      for (const type of ['mousemove', 'mouseout']) document.removeEventListener(type, heard)
    }
  })

  // As in the app, where the sidebar sits left of the chart and a browser sends a mousemove after each pointermove.
  it('keeps its bucket hovered from anywhere on it', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 800, 400))
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const chip = await marker(/^Launch/)
    const pointer = { clientX: 300 + pointerAt(3).clientX, buttons: 0 }

    pointAt(chip)
    fireEvent.pointerMove(hitOf(chip), pointer)
    fireEvent.mouseMove(hitOf(chip), pointer)
    await settle()

    expect(screen.getByText('Sat, May 2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Add a note/ })).toBeNull()
  })
})

describe("a bucket's notes", () => {
  const TWO = [
    burstNote('Bots', '2026-05-02T10:00:00Z', { newVisitorCount: 222n, pageViewCount: 230n }),
    personNote('Launch', '2026-05-02T11:00:00Z'),
  ]

  it("show in the chart's hover box, with who wrote each", async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      ...TWO,
      personNote('Old', '2026-05-02T12:00:00Z', { authorDisplayName: '' }),
      personNote('Asked for', '2026-05-02T11:30:00Z', { clientHost: 'assistant.example' }),
    ])
    await marker(/^4 notes/)

    hover(container, 2)

    // The rows come last: the box cuts what doesn't fit.
    const box = (await screen.findByText(sentence(/^10:00 . 30 minutes . pug$/))).closest('.z-50')
    expect(box?.textContent).toMatch(/222 new visitors, likely automated10:00 .* pugUsual: at most 3 in half an hour/)
    expect(screen.getByText(sentence(/^11:00 . Ada$/))).toBeTruthy()
    expect(screen.getByText(sentence(/^12:00 . Former member$/))).toBeTruthy()
    expect(screen.getByText(sentence(/^11:30 . Ada via assistant\.example$/))).toBeTruthy()
  })

  // The box cuts by counting lines, and the browser counts none in a grid.
  it("have pug's rows there as lines of text, and nothing in them as Markdown", async () => {
    const page = pageNote('New page drew 24 visitors.', '2026-05-02T00:00:00Z', '/**a**/[b](https://x.dev)')
    const { container } = await renderChart(OrgRole.VIEWER, [page])
    await marker(/^New page/)

    hover(container, 2)

    const row = (await screen.findByText(/^Visitors:/)).closest('p')
    expect(row?.textContent).toBe('Visitors: 24')
    const box = row?.closest('[style*="--lines"]')
    expect(box?.textContent).toMatch(/^New page \/\*\*a\*\*\/\[b\]\(https:\/\/x\.dev\)/)
    expect(box?.querySelector('dl, strong, a')).toBeNull()
  })

  it('keep a page translator off the name of a site that has a new version', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      siteReleaseNote('app.example.com', 1, { start: '2026-05-02T10:00:00Z' }),
    ])
    await marker(/^New version of app\.example\.com/)

    hover(container, 2)

    const box = (await screen.findByText(sentence(/^10:00 . pug$/))).closest('[style*="--lines"]')
    expect(box?.textContent).toMatch(/^New version of app\.example\.com/)
    expect(box?.querySelector('[translate="no"]')?.textContent).toBe('app.example.com')
  })

  it('have their emoji there too', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, TWO)
    await marker(/^2 notes/)

    hover(container, 2)

    const box = (await screen.findByText(/^222 new visitors/)).closest('.z-50') as HTMLElement
    const drawn = [...box.querySelectorAll('img')].map(img => img.getAttribute('src'))
    expect(drawn).toEqual(['/twemoji/1f916.svg', '/twemoji/1f4cc.svg'])
  })

  it('leave nothing under the values of a bucket without any', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, TWO)
    await marker(/^2 notes/)
    const under = (title: string) => screen.getByText(title).closest('.z-50')?.querySelector('[style*="--lines"]')

    hover(container, 2)
    await screen.findByText('Sat, May 2')
    expect(under('Sat, May 2')).not.toBeNull()

    hover(container, 3)
    await screen.findByText('Sun, May 3')
    expect(under('Sun, May 3')).toBeNull()
  })

  it.each([
    ['no time at the start of their bucket', Granularity.DAY, '2026-05-02T00:00:00Z', /^Ada$/],
    ['the hour in a day', Granularity.DAY, '2026-05-02T09:00:00Z', /^09:00 . Ada$/],
    ['the day too in a week', Granularity.WEEK, '2026-05-02T09:00:00Z', /^May 2(, 2026)?, 09:00 . Ada$/],
    ['the day too in a month', Granularity.MONTH, '2026-05-02T09:00:00Z', /^May 2(, 2026)?, 09:00 . Ada$/],
  ])("give %s there, since the box's heading names the bucket", async (_name, granularity, start, line) => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', start)],
      lineChart(RISING, undefined, granularity),
    )
    await marker(/^Launch/)

    hover(container, 2)

    expect(await screen.findByText(sentence(line))).toBeTruthy()
  })

  // CI runs in UTC, so a chart in UTC can't tell the project's zone from the browser's.
  it("give their hour in the project's zone", async () => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-02T09:30:00Z')],
      <LineChart
        data={RISING.map(({ date, values }) => ({ date: new Date(date.getTime() - 14 * 3_600_000), values }))}
        seriesNames={['page_view']}
        seriesColors={COLORS}
        granularity={Granularity.DAY}
        timeZone="Pacific/Kiritimati"
      />,
    )

    await marker(/^Launch/)

    hover(container, 2)

    expect(await screen.findByText(sentence(/^23:30 . Ada$/))).toBeTruthy()
  })

  describe('name the ranges that are on', () => {
    const during = () => screen.queryByText(/^During:/)?.closest('p')
    const DAY_LONG = ['2026-05-01T06:00:00Z', '2026-05-02T09:00:00Z'] as const

    it('at some time in the bucket, with their emoji', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('**Winter** sale', '2026-04-20T09:00:00Z', '2026-05-03T12:00:00Z', { category: Category.CAMPAIGN }),
        rangeNote('New checkout', ...DAY_LONG, { emoji: String.fromCodePoint(0x1f389) }),
        // Over as the second day starts.
        rangeNote('Outage', '2026-04-29T00:00:00Z', '2026-05-02T00:00:00Z'),
      ])
      await findChips()

      hover(container, 2)
      await screen.findByText('Sat, May 2')
      expect(during()?.textContent).toBe('During: Winter sale, New checkout')
      const drawn = [...(during()?.querySelectorAll('img') ?? [])].map(img => img.getAttribute('src'))
      expect(drawn).toEqual(['/twemoji/1f4e3.svg', '/twemoji/1f389.svg'])

      hover(container, 3)
      await screen.findByText('Sun, May 3')
      expect(during()?.textContent).toBe('During: Winter sale')
    })

    it('with the punctuation of Chinese, which brings its own space', async () => {
      speak('zh')
      const ranges = ['冬季促销', '新结账'].map(text => rangeNote(text, ...DAY_LONG))
      const { container } = await renderChart(OrgRole.VIEWER, ranges)
      await findChips()

      hover(container, 2)
      expect((await screen.findByText(/^期间：/)).closest('p')?.textContent).toBe('期间：冬季促销、新结账')
    })

    it('with a page translator kept off the name of a site that has a new version', async () => {
      const [start, end] = DAY_LONG
      const note = siteReleaseNote('app.example.com', 7, { start, endTime: timestampFromDate(new Date(end)) })
      const { container } = await renderChart(OrgRole.VIEWER, [note])
      await findChips()

      hover(container, 2)
      await screen.findByText('Sat, May 2')
      expect(during()?.textContent).toBe('During: 7 new versions of app.example.com')
      expect(during()?.querySelector('[translate="no"]')?.textContent).toBe('app.example.com')
    })

    it.each([
      [3, 'During: Sale, Trial, Outage'],
      [4, 'During: Sale, Trial, Outage and 1 more'],
      [5, 'During: Sale, Trial, Outage and 2 more'],
    ])('up to three of %i, and count the rest', async (count, line) => {
      const ranges = ['Sale', 'Trial', 'Outage', 'Strike', 'Holiday'].map(text => rangeNote(text, ...DAY_LONG))
      const { container } = await renderChart(OrgRole.VIEWER, ranges.slice(0, count))
      await findChips()

      hover(container, 2)

      await screen.findByText('Sat, May 2')
      expect(during()?.textContent).toBe(line)
    })

    // Its own two lines come first: a box this low has room for no more.
    it('after the notes of the bucket itself', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', ...DAY_LONG),
        personNote('Launch', '2026-05-02T09:00:00Z'),
      ])
      await findChips()

      hover(container, 2)

      const note = await screen.findByText('Launch')
      expect(note.compareDocumentPosition(during()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })

    it('in what room those leave', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        ...['Sale', 'Trial', 'Outage'].map(text => rangeNote(text, ...DAY_LONG)),
        ...['Launch', 'Talk'].map(text => personNote(text, '2026-05-02T09:00:00Z')),
      ])
      await findChips()

      hover(container, 2)

      await screen.findByText('Talk')
      expect(during()?.textContent).toBe('During: Sale and 2 more')
    })

    // Out of sight under them, it would still put an ellipsis after the note's time, as though the note said more.
    it('but not under notes that fill the box', async () => {
      Object.assign(size, { width: 800, height: 160 })
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', ...DAY_LONG),
        personNote('Launch', '2026-05-02T09:00:00Z'),
      ])
      await findChips()

      hover(container, 2)

      await screen.findByText('Launch')
      expect(during()).toBeUndefined()
    })

    // A line for each, and one for the count.
    it.each([
      [2, 'During: Sale, Trial'],
      [3, 'During: Sale and 2 more'],
      [4, 'During: Sale and 3 more'],
    ])('with room for two lines, as many of %i as fit', async (count, line) => {
      Object.assign(size, { width: 800, height: 160 })
      const ranges = ['Sale', 'Trial', 'Outage', 'Strike'].map(text => rangeNote(text, ...DAY_LONG))
      const { container } = await renderChart(OrgRole.VIEWER, ranges.slice(0, count))
      await findChips()

      hover(container, 2)

      await screen.findByText('Sat, May 2')
      expect(during()?.textContent).toBe(line)
    })

    // It is in the box already, with all it says.
    it('but for one that starts in it', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        rangeNote('Sale', '2026-05-02T06:00:00Z', '2026-05-03T12:00:00Z'),
      ])
      await findChips()

      hover(container, 2)
      await screen.findByText('Sat, May 2')
      expect(screen.getByText('Sale')).toBeTruthy()
      expect(during()).toBeUndefined()

      hover(container, 3)
      await screen.findByText('Sun, May 3')
      expect(during()?.textContent).toBe('During: Sale')
    })

    it('to the end of the window too, as one that goes on', async () => {
      const { container } = await renderChart(OrgRole.VIEWER, [
        personNote('Sale', '2026-04-20T09:00:00Z', { ongoing: true }),
      ])
      await marker(/^Sale: all of this window$/)

      hover(container, 3)
      await screen.findByText('Sun, May 3')
      expect(during()?.textContent).toBe('During: Sale')
    })
  })

  // A dashboard tile cuts the box off below the chart, and the values come first.
  it('stay out of a hover box the values fill', async () => {
    Object.assign(size, { width: 800, height: 200 })
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [...TWO, rangeNote('Sale', '2026-04-20T09:00:00Z', '2026-05-02T09:00:00Z')],
      lineChart(daily([1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3])),
    )
    await marker(/^2 notes/)

    hover(container, 2)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(screen.queryByText('Launch')).toBeNull()
    expect(screen.queryByText(/^During/)).toBeNull()
  })

  // The hover and the card would stay on the chart behind the drawer, where no pointer can end them.
  it('end the hover as they open', async () => {
    await renderChart(OrgRole.VIEWER, TWO)
    const stack = await marker(/^2 notes/)
    pointAt(stack)
    await screen.findByText('Sat, May 2')
    await waitFor(() => expect(openCard()).not.toBeNull())

    fireEvent.click(hitOf(stack))
    await screen.findByRole('dialog')

    await waitFor(() => expect(screen.queryByText('Sat, May 2')).toBeNull())
    expect(openCard()).toBeNull()
  })

  // A press the chart held on to for a drag would take its click to the plot, which opens nothing.
  it('open from a press on their marker, which starts no drag', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, TWO)
    const stack = await marker(/^2 notes/)
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})

    fireEvent.pointerDown(hitOf(stack), { pointerType: 'mouse' })
    fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })

    expect(capture.mock.contexts).toEqual([plotOf(container)])
  })
})

describe('adding a note', () => {
  it('is offered on the hovered bucket, to a member only', async () => {
    const member = await renderChart(OrgRole.MEMBER, [])
    hover(member.container, 2)
    const button = await marker(/^Add a note, May\s2/)
    // The class print and the Share export leave a control out by.
    expect(button.classList.contains('print:hidden')).toBe(true)
    // It is invisible without this, which happy-dom can't tell.
    expect(button.hasAttribute('data-hovered')).toBe(true)
    member.unmount()

    const viewer = await renderChart(OrgRole.VIEWER, [])
    hover(viewer.container, 2)
    await screen.findByText('Sat, May 2')
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('is offered in the row over the plot, for the bucket under a pointer in the rail too', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { left, width } = plotBox(container)
    hover(container, 2)
    const add = centerOf(await marker(/^Add a note, May\s2/))
    expect(add.x).toBeCloseTo(left + width / 2, 1)
    expect(add.y).toBe(28)

    fireEvent.pointerMove(rail(), { ...pointerAt(3), buttons: 0 })
    expect(centerOf(await marker(/^Add a note, May\s3/)).x).toBeCloseTo(left + markerEnd(width) - MARKER_SIZE / 2, 1)
  })

  // A "+" that shows only under the pointer is one a person has to know to look for.
  it("rests at the row's end, where it shows, while a mouse is off the chart", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { left, width } = plotBox(container)
    const atEnd = await marker(/^Add a note, May\s3/)
    expect(atEnd.dataset.end).toBe('true')
    // Short of its bucket, so the chart's edge doesn't cut it.
    expect(centerOf(atEnd).x).toBeCloseTo(left + markerEnd(width) - MARKER_SIZE / 2, 1)

    hover(container, 2)
    expect((await marker(/^Add a note, May\s2/)).dataset.end).toBeUndefined()

    fireEvent.mouseLeave(plotOf(container), { relatedTarget: document.body })
    expect((await marker(/^Add a note, May\s3/)).dataset.end).toBe('true')
  })

  // Or the chart's box would fade in again each time the pointer crossed from the rail to the plot.
  it('stays, with the hover, as a mouse leaves the rail for the plot', async () => {
    await renderChart(OrgRole.MEMBER, [])
    fireEvent.pointerMove(rail(), { ...pointerAt(2), buttons: 0 })
    const add = await marker(/^Add a note, May\s2/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))

    fireEvent.pointerLeave(rail(), { pointerType: 'mouse' })
    await settle()

    expect(add.dataset.hovered).toBe('true')
  })

  it('follows a finger along the rail, and leaves no hover when it lifts', async () => {
    await renderChart(OrgRole.MEMBER, [])
    const finger = { pointerType: 'touch', buttons: 1 }

    fireEvent.pointerMove(rail(), { ...pointerAt(2), ...finger })
    const add = await marker(/^Add a note, May\s2/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))

    fireEvent.pointerLeave(rail(), finger)
    await waitFor(() => expect(add.dataset.hovered).toBeUndefined())
    expect(add.dataset.last).toBe('true')
  })

  // To the one under the pointer, which hasn't moved: the chart keeps its hover there across new data.
  it('moves to a bucket the chart draws when its own goes', async () => {
    const { container, redraw } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    await marker(/^Add a note, May\s2/)

    await redraw(lineChart(startingOn(10, 11, 12)))

    expect(await marker(/^Add a note, May\s11/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /May\s2/ })).toBeNull()
  })

  // A chart with no notes still needs a place for the keyboard to add its first, and a tab stop on every bucket
  // would put dozens in each chart's way.
  it('takes the keyboard to any bucket, from one tab stop', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-01T09:00:00Z')])
    const button = await marker(/^Add a note, May\s3/)
    // A button that isn't drawn can't be focused, which happy-dom doesn't know.
    expect(button.className).not.toMatch(/(^|\s)(invisible|hidden)(\s|$)/)
    expect(screen.getAllByRole('button').filter(b => b.tabIndex === 0)).toHaveLength(2)

    button.focus()
    fireEvent.keyDown(button, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s2/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Launch, May\s1/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s2/ }))
  })

  it("takes a viewer's keyboard from chip to chip", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Ship', '2026-05-03T09:00:00Z'),
    ])
    const launch = await marker(/^Launch/)

    launch.focus()
    fireEvent.keyDown(launch, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Ship/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Ship/ }))
  })

  it('takes the keyboard along the chart with the pointer at rest on it', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    await screen.findByText('Sat, May 2')
    const button = await marker(/^Add a note, May\s2/)

    button.focus()
    fireEvent.keyDown(button, { key: 'ArrowRight' })

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s3/ }))
  })

  // In a dense chart the icon is wider than its bucket, so it has to pass the pointer on, but never mid-click.
  it('follows the pointer across the icon, except while it is pressed', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 1 })
    await settle()
    expect(button.isConnected).toBe(true)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 0 })
    expect(await marker(/^Add a note, May\s3/)).toBeTruthy()
  })

  // The chart hovers a frame after the pointer moves, so a press can come before the marker it moves to.
  it('keeps its bucket when pressed while the pointer still moves', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 0 })
    fireEvent.pointerDown(button, { ...pointerAt(3), buttons: 1 })
    await settle()
    expect(button.isConnected).toBe(true)
    clickWith(button, 'mouse')

    expect((await screen.findByRole('dialog')).textContent).toMatch(/May 2, (2026, )?00:00 UTC/)
  })

  // A tap on the chart brings a marker up under the finger, and the browser sends the tap's click to whatever is
  // there once it lifts.
  it("opens on a press of its own, not on a tap's click that lands on it", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const tapTheChart = async () => {
      fireEvent.touchStart(plotOf(container), { touches: [pointerAt(2)] })
      const button = await marker(/^Add a note, May\s2/)
      fireEvent.touchEnd(plotOf(container), { touches: [] })
      clickWith(button, 'touch')
      await settle()
      return button
    }
    const button = await tapTheChart()
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.pointerDown(button, { pointerType: 'touch' })
    clickWith(button, 'touch')
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await tapTheChart()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // Firefox sends a screen reader's click with no pointerdown before it.
  it('opens for a screen reader', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    clickWith(await marker(/^Launch/), '')

    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  // A finger that slides off the marker sends no click, which is what ends the hover.
  it('leaves the chart unhovered under a finger', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.pointerDown(await marker(/^Launch/), { pointerType: 'touch' })
    await settle()

    expect(screen.queryByText('Sat, May 2')).toBeNull()
  })

  // Until the chart hears that a drag is over, it hovers nothing.
  it('lets a drag over the chart end on it', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.mouseDown(plotOf(container), pointerAt(1))
    fireEvent.mouseUp(await marker(/^Launch/), pointerAt(2))
    hover(container, 3)

    expect(await screen.findByText('Sun, May 3')).toBeTruthy()
  })
})
