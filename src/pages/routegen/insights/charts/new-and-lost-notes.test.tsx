import { create } from '@bufbuild/protobuf'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { NewAndLostResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { size } from '@/test/annotations-rpc'
import { WEEKS } from '@/test/new-and-lost-answers'
import { findChips, markerOf, personNote, rangeNote, renderChart } from '@/test/note-charts'
import { NewAndLostChart } from './new-and-lost-chart'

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

const drawWith = async (note: Annotation) => {
  const { container } = await renderChart(
    OrgRole.VIEWER,
    [note],
    <NewAndLostChart result={create(NewAndLostResultSchema, WEEKS)} name="" ofAnyEvent timeZone="UTC" />,
    { from: new Date('2026-11-29T00:00:00Z'), to: new Date('2026-12-23T12:00:00Z') },
  )
  return { container, chips: await findChips() }
}
// The new people of each week that is over, from left to right.
const barsIn = (container: HTMLElement) =>
  [...container.querySelectorAll('.series-bar')[0].querySelectorAll('rect')].map(bar => {
    const [x, width] = ['x', 'width'].map(name => Number.parseFloat(bar.getAttribute(name) ?? ''))
    return { left: x, middle: x + width / 2, right: x + width }
  })

it('has a note over the week it was made in', async () => {
  const { container, chips } = await drawWith(personNote('New pricing', '2026-12-09T10:00:00Z'))
  expect(chips).toHaveLength(1)
  const at = markerOf(chips[0]).querySelector('g')?.getAttribute('transform')
  expect(Number(at?.match(/-?[\d.]+/)?.[0])).toBeCloseTo(barsIn(container)[1].middle, 0)
})

it('has a note of several weeks behind the bars of all of them', async () => {
  const { container } = await drawWith(rangeNote('Winter sale', '2026-12-07T00:00:00Z', '2026-12-16T00:00:00Z'))
  const band = container.querySelector('[data-note-band]') as SVGGElement
  const [bars] = container.querySelectorAll('.series-bar')
  expect(band.compareDocumentPosition(bars) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  const path = band.querySelector('path[fill-opacity]')?.getAttribute('d') ?? ''
  const across = [...path.matchAll(/(-?[\d.]+),-?[\d.]+/g)].map(([, x]) => Number(x))
  const [before, first, last] = barsIn(container)
  expect(Math.min(...across)).toBeGreaterThan(before.right)
  expect(Math.min(...across)).toBeLessThanOrEqual(first.left)
  expect(Math.max(...across)).toBeGreaterThanOrEqual(last.right)
})
