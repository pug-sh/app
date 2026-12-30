import { act, fireEvent, render, screen } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { noteNeededWidths } from '@/lib/print-width'
import { wearTheme } from '@/test/wear-theme'
import { TEXT_FONTS } from '@/theme/fonts'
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
const texts = () => [...document.querySelectorAll('text[font-size]')].map(text => text.textContent).filter(Boolean)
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
  render(<Treemap values={[{ name, value: 5, color: '#2563eb' }]} addsUp className="h-70" />)
  await screen.findByRole('img', { name: `${name}: 5 (100.0%)` })
  expect(texts()).toEqual(lines)
})

it('fits its names again when a theme brings another font', async ({ onTestFinished }) => {
  onTestFinished(() => document.body.removeAttribute('style'))
  const widths = { font: '', measureText: (text: string) => ({ width: text.length * letter() }) }
  const letter = () => (widths.font.includes(TEXT_FONTS.figtree) ? 12 : 6)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(widths as never)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(90)
  const store = createStore()
  render(<Treemap values={[{ name: 'collections', value: 5, color: '#2563eb' }]} addsUp className="h-70" />, {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  await vi.waitFor(() => expect(texts()).toEqual(['collections', '5']))

  await act(async () => {
    document.body.style.fontFamily = TEXT_FONTS.figtree
    wearTheme(store, {}, {}, { text: 'figtree' })
  })
  expect(texts()).toEqual(['colle…', '5'])
})

it('follows a new name, also one that upstream had given a second series of the old name', async () => {
  const [first, second] = series(30, 10).map(split => ({ ...split, name: 'sign_up' }))
  const { rerender } = render(<Treemap values={[first, second]} addsUp className="h-70" />)
  await vi.waitFor(() => expect(cells()).toEqual(['sign_up: 30 (75.0%)', 'sign_up: 10 (25.0%)']))
  rerender(<Treemap values={[first, { ...second, name: 'sign_up (2)' }]} addsUp className="h-70" />)
  await vi.waitFor(() => expect(cells()).toEqual(['sign_up: 30 (75.0%)', 'sign_up (2): 10 (25.0%)']))
  expect(texts()).toEqual(['sign_up', '30', 'sign_up (2)', '10'])
})

it('says no share any more once its values stop adding up, though its cells stay', async () => {
  const { rerender } = render(<Treemap values={series(30)} addsUp className="h-70" />)
  await vi.waitFor(() => expect(cells()).toEqual(['split 0: 30 (100.0%)']))
  rerender(<Treemap values={series(30)} addsUp={false} className="h-70" />)
  await vi.waitFor(() => expect(cells()).toEqual(['split 0: 30']))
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
