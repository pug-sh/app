import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { categoryColor } from '@/lib/note-categories'
import { size } from '@/test/annotations-rpc'
import {
  burstNote,
  findChips,
  hitOf,
  hover,
  lineChart,
  marker,
  markerOf,
  may,
  openNotes,
  personNote,
  pointAt,
  RISING,
  rangeNote,
  renderChart,
  trendsOf,
} from '@/test/note-charts'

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
  vi.useRealTimers()
})

const PURCHASES = { chartQuery: trendsOf('purchase') }
const SIGNUPS = { chartQuery: trendsOf('signup') }

// On a chart of purchases, unless it is given another query.
const draw = (notes: Annotation[], chartQuery: InsightQuerySpec | undefined = PURCHASES.chartQuery) =>
  renderChart(OrgRole.VIEWER, notes, lineChart(RISING), may(1, 4), { chartQuery })

const bands = () =>
  [...document.querySelectorAll<SVGGElement>('[data-note-band]')].map(band => [
    band.dataset.noteBand?.replace('id-', ''),
    band.getAttribute('opacity') ?? 'full',
  ])
const barOf = (text: string) => document.querySelector(`[data-note-bar="id-${text}"]`) as HTMLElement
const isFaint = (element: Element | null) => element?.matches('.opacity-60, .text-muted-foreground')
// Whether each face in a marker, or in the fan of the one pointed at, is drawn faintly.
const facesOf = (drawn: Element | null) =>
  [...(drawn?.querySelectorAll('[data-chip-face] img') ?? [])].map(icon => (isFaint(icon) ? 'muted' : 'full'))

describe('a chart', () => {
  it('draws a note from a chart of its event in full, and one from another chart muted, without its band', async () => {
    await draw([
      rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T00:00:00Z', { chartQuery: trendsOf('refund', 'purchase') }),
      rangeNote('Rollout', '2026-05-02T06:00:00Z', '2026-05-03T12:00:00Z', SIGNUPS),
    ])

    expect(facesOf(markerOf(await marker(/^Sale/)))).toEqual(['full'])
    expect(barOf('Sale').style.opacity).toBe('')
    expect(facesOf(markerOf(await marker(/^Rollout/)))).toEqual(['muted'])
    expect(barOf('Rollout').style.opacity).toBe('0.6')
    expect(bands()).toEqual([['Sale', 'full']])
  })

  it.each([
    ['no chart', undefined, PURCHASES.chartQuery],
    ['a chart, where nobody says what is charted', SIGNUPS.chartQuery, undefined],
  ])('draws a note with %s in full', async (_name, chartQuery, charted) => {
    const sale = rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T06:00:00Z', { chartQuery })
    await renderChart(OrgRole.VIEWER, [sale, burstNote('Bots', '2026-05-03T09:00:00Z')], undefined, undefined, {
      chartQuery: charted,
    })

    expect((await findChips()).flatMap(chip => facesOf(markerOf(chip)))).toEqual(['full', 'full'])
    expect(barOf('Sale').style.opacity).toBe('')
    expect(bands()).toEqual([['Sale', 'full']])
  })
})

describe('a muted range', () => {
  const SALE = rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T12:00:00Z', PURCHASES)
  const ROLLOUT = rangeNote('Rollout', '2026-05-02T00:00:00Z', '2026-05-03T12:00:00Z', SIGNUPS)

  // Two bands would mix into a tint of neither, so ranges that overlap have none.
  it('takes no band from one it overlaps', async () => {
    await draw([SALE, ROLLOUT])
    await marker(/^Sale/)

    expect(bands()).toEqual([['Sale', 'full']])
  })

  it('shows when it was while its marker is pointed at, and not from the plot', async () => {
    const { container } = await draw([SALE, ROLLOUT])
    const rollout = await marker(/^Rollout/)

    const opacities = () => [barOf('Sale').style.opacity, barOf('Rollout').style.opacity]

    pointAt(rollout)
    await waitFor(() =>
      expect(bands()).toEqual([
        ['Sale', '0.35'],
        ['Rollout', 'full'],
      ]),
    )
    expect(opacities()).toEqual(['0.35', '0.6'])
    // Off the chart, whose hover would otherwise be on the day the marker is on.
    fireEvent.mouseLeave(hitOf(rollout), { relatedTarget: document.body })
    await waitFor(() => expect(bands()).toEqual([['Sale', 'full']]))
    expect(opacities()).toEqual(['', '0.6'])

    // Only the muted one is on then.
    hover(container, 3)
    await screen.findByText('Sun, May 3')
    expect(bands()).toEqual([['Sale', 'full']])
    expect(opacities()).toEqual(['', '0.6'])
  })

  it('has a faint rim, and a fainter line', async () => {
    const drawn = async (name: RegExp) => {
      const { style, classList } = markerOf(await marker(name))
      return [style.getPropertyValue('--chart-marker-border'), classList.contains('[&_line]:opacity-40')]
    }
    const range = (text: string, day: number, fields: typeof SIGNUPS) =>
      rangeNote(text, `2026-05-0${day}T00:00:00Z`, `2026-05-0${day + 1}T00:00:00Z`, {
        category: Category.EXPERIMENT,
        ...fields,
      })
    await draw([range('Sale', 1, PURCHASES), range('Rollout', 2, SIGNUPS)])

    const color = categoryColor(Category.EXPERIMENT)
    expect(await drawn(/^Sale/)).toEqual([color, false])
    expect(await drawn(/^Rollout/)).toEqual([`${color}99`, true])
  })

  it('recedes as far as the rest while another is pointed at', async () => {
    await draw([SALE, ROLLOUT])

    pointAt(await marker(/^Sale/))

    await waitFor(() => expect(barOf('Rollout').style.opacity).toBe('0.35'))
  })

  it('has its live dot muted when it is shorter than a bucket', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-03T12:00:00Z'))
    await draw([
      personNote('Fix', '2026-05-02T13:00:00Z', { ...PURCHASES, ongoing: true, category: Category.INCIDENT }),
      personNote('Test', '2026-05-03T09:00:00Z', { ...SIGNUPS, ongoing: true, category: Category.EXPERIMENT }),
    ])

    const dots = (await findChips()).map(chip => chip.querySelector<HTMLElement>('[data-note-live]')?.style.color)
    expect(dots).toEqual([categoryColor(Category.INCIDENT), `${categoryColor(Category.EXPERIMENT)}99`])
  })
})

describe("the chart's own notes", () => {
  // Minutes apart, so that they share a marker.
  const at = (text: string, minute: number, fields = SIGNUPS) => personNote(text, `2026-05-02T10:${minute}:00Z`, fields)
  const OTHERS = ['One', 'Two', 'Three'].map((text, i) => at(text, 20 + i))
  const countIsFaint = (chip: HTMLElement) => markerOf(chip).style.getPropertyValue('--chart-marker-badge-background')
  const fan = () => document.querySelector('[data-note-fan]')

  it('are on top of their marker, and first in its fan and its list', async () => {
    await draw([...OTHERS, at('Own', 10, PURCHASES)])

    const stack = await marker(/^4 notes/)
    expect(facesOf(markerOf(stack))).toEqual(['full'])
    expect(countIsFaint(stack)).toBe('')
    pointAt(stack)
    expect(facesOf(fan())).toEqual(['full', 'muted', 'muted'])
    const rows = within(await openNotes(/^4 notes/)).getAllByRole('listitem')
    expect(rows.map(row => row.textContent?.match(/^\D+?(?=May)/)?.[0])).toEqual(['Own', 'Three', 'Two', 'One'])
  })

  it('leave nothing of a marker in full when it has none of them', async () => {
    await draw([...OTHERS, at('Four', 30)])

    const stack = await marker(/^4 notes/)
    expect(facesOf(markerOf(stack))).toEqual(['muted'])
    expect(countIsFaint(stack)).toBe('var(--muted-foreground)')
    pointAt(stack)
    expect(facesOf(fan())).toEqual(['muted', 'muted', 'muted'])
  })

  // The box has room for six lines, and each note takes two.
  it('come first under the values of their day, where there is room for few', async () => {
    const during = (text: string, fields: typeof SIGNUPS) =>
      rangeNote(text, '2026-05-01T00:00:00Z', '2026-05-03T00:00:00Z', fields)
    const { container } = await draw([
      at('Other', 10),
      at('Own', 20, PURCHASES),
      during('Rollout', SIGNUPS),
      during('Sale', PURCHASES),
    ])
    await findChips()

    hover(container, 2)
    const box = (await screen.findByText('Sat, May 2')).closest('.z-50')
    const said = box?.querySelector('[style*="--lines"]')
    expect(said?.textContent).toMatch(/^Own.*Other.*During: Sale, Rollout$/)
    expect([...(said?.querySelectorAll('img') ?? [])].map(isFaint)).toEqual([false, true, false, true])
  })
})

describe('the pill for what covers all of the window', () => {
  const whole = (text: string, fields: typeof SIGNUPS) =>
    rangeNote(text, '2026-04-20T00:00:00Z', '2026-06-20T00:00:00Z', { category: Category.CAMPAIGN, ...fields })
  const pill = () => screen.findByRole('button', { name: /all of this window$/ })

  it.each([
    ['full for a range of its own', PURCHASES, categoryColor(Category.CAMPAIGN), false],
    ["faint for another chart's", SIGNUPS, `${categoryColor(Category.CAMPAIGN)}99`, true],
  ])('is %s', async (_name, fields, ring, faint) => {
    await draw([whole('Sale', fields)])

    const button = await pill()
    expect(button.style.borderColor).toBe(ring)
    expect(isFaint(button.querySelector('img'))).toBe(faint)
    expect(isFaint(button)).toBe(faint)
  })

  it('is in full for several when one is its own', async () => {
    await draw([whole('Rollout', SIGNUPS), whole('Sale', PURCHASES)])
    expect(isFaint(await pill())).toBe(false)
  })
})
