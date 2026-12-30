import { act, fireEvent, render, screen } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { noteNeededWidths } from '@/lib/print-width'
import { valuesAddUp } from './range-series-values'
import Treemap from './treemap-chart'

const { TOTAL, PERCENTILE } = AggregationType
const series = (...values: number[]) =>
  values.map((value, index) => ({ name: `split ${index}`, value, color: `#2563e${index % 10}` }))

beforeEach(({ onTestFinished }) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  onTestFinished(() => void vi.restoreAllMocks())
  // Its cells and names are there at once, and don't grow in.
  const { device } = (window as unknown as HappyDOMWindow).happyDOM.settings
  device.prefersReducedMotion = 'reduce'
  onTestFinished(() => void (device.prefersReducedMotion = 'no-preference'))
  if (document.fonts) return
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
  onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
})

// It draws once the fonts are there to measure names in.
const draw = async (values: number[], aggregation: AggregationType) => {
  const all = series(...values)
  const aggregations = all.map(() => aggregation)
  const drawn = all.filter(({ value }) => value > 0)
  const chart = render(<Treemap values={drawn} addsUp={valuesAddUp(all, aggregations)} className="h-70" />)
  await vi.waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(drawn.length))
  return chart
}
const cells = () => screen.getAllByRole('img').map(cell => cell.getAttribute('aria-label'))
const point = (name: string) =>
  act(async () => void fireEvent.pointerMove(screen.getByRole('img', { name }), { clientX: 10, clientY: 10 }))

it("names its cells and heads its table in the app's words", async () => {
  await draw([30, 10], TOTAL)
  expect(cells()).toEqual(['split 0: 30 (75.0%)', 'split 1: 10 (25.0%)'])
  expect(screen.getAllByRole('columnheader').map(head => head.textContent)).toEqual(['Series', 'Value'])
  expect(screen.getAllByRole('row').map(row => row.textContent)).toEqual(['SeriesValue', 'split 030', 'split 110'])
  expect(document.body.innerHTML).not.toContain('of Series')

  await point('split 1: 10 (25.0%)')
  expect(screen.getByText('split 1', { selector: '[translate=no]' })).toBeTruthy()
  expect(screen.getByText('Share of chart')).toBeTruthy()
  expect(screen.getByText('25.0%')).toBeTruthy()
})

it.each([
  ['two splits', [30, 10], ['split 0: 30', 'split 1: 10']],
  ['a split of 0 beside one that is drawn', [30, 0], ['split 0: 30']],
])('has no shares where only the server can total a measure: %s', async (_, values, names) => {
  await draw(values, PERCENTILE)
  expect(cells()).toEqual(names)
  await point(names[0])
  expect(screen.getAllByText('Value').length).toBeGreaterThan(1)
  expect(screen.queryByText('Share of chart')).toBeNull()
  expect(document.body.textContent).not.toContain('%')
})

it('has all of its cells in the table', async () => {
  await draw(Array(101).fill(10), TOTAL)
  expect(screen.getAllByRole('row')).toHaveLength(1 + 101)
  expect(document.body.textContent).not.toContain('Showing')
})

it('writes nothing smaller than 12px', async () => {
  const { container } = await draw(Array(32).fill(10), TOTAL)
  const names = [...container.querySelectorAll('text[font-size]')].filter(text => text.textContent.startsWith('split'))
  expect(names).toHaveLength(32)
  expect(new Set(names.map(name => name.getAttribute('font-size')))).toEqual(new Set(['12.00']))
})

// A letter is 6.6px wide here, and a cell keeps 4px clear on each side.
it.each([
  ['/category/grooming', 90, ['/category/', 'grooming', '5']],
  ['new-arrivals', 90, ['new-', 'arrivals', '5']],
  ['user_signed_up', 90, ['user_', 'signed_up', '5']],
  ['collections', 60, ['collec…', '5']],
  ['/category/treats-for-puppies', 90, ['/category/', 'treats-for-…', '5']],
  ['collections', 40, []],
  ['/cart', 40, []],
])('breaks or cuts a name to fit its cell: %s in %ipx', async (name, width, lines) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
  const { container } = render(<Treemap values={[{ name, value: 5, color: '#2563eb' }]} addsUp className="h-70" />)
  await screen.findByRole('img', { name: `${name}: 5 (100.0%)` })
  const texts = [...container.querySelectorAll('text[font-size]')].map(text => text.textContent)
  expect(texts.filter(Boolean)).toEqual(lines)
})

it('has its page scaled to the paper, since its cells are placed in pixels', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
  render(
    <main data-fits-paper>
      <Treemap values={series(30, 10)} addsUp className="h-70" />
    </main>,
  )
  noteNeededWidths()
  expect(screen.getByRole('main').style.getPropertyValue('--needed-width')).toBe('900px')
})
