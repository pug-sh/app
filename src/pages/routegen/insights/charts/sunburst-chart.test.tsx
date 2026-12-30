import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { noteNeededWidths } from '@/lib/print-width'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { COUNTRIES, nested, REFUNDS } from '@/test/nested-answers'
import { translatePage } from '@/test/page-translator'
import { tap } from '@/test/tap'
import { wearTheme } from '@/test/wear-theme'
import { SunburstChart } from './sunburst-chart'

// How wide the font on the page draws a letter.
const { letter } = vi.hoisted(() => ({ letter: { px: 7 } }))
vi.mock('./helpers', async importOriginal => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  labelWidth: (text: string) => text.length * letter.px,
}))

let store = createStore()

beforeEach(({ onTestFinished }) => {
  store = createStore()
  letter.px = 7
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
  onTestFinished(() => void vi.restoreAllMocks())
})

const chart = (rows: typeof COUNTRIES, breakdowns = ['country', 'city']) => (
  <SunburstChart rows={rows} breakdowns={breakdowns} />
)
const draw = (rows = COUNTRIES, breakdowns?: string[]) =>
  render(chart(rows, breakdowns), { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> })

const path = () => screen.getByRole('navigation', { name: 'Opened part' })
const trail = () => [...path().children].map(({ textContent }) => textContent).filter(Boolean)
const table = () => screen.getAllByRole('row').map(row => [...row.children].slice(0, 3).map(cell => cell.textContent))
const names = () => table().map(([name]) => name)
const openers = () =>
  screen.queryAllByRole('button', { name: /^Show the parts of/ }).map(({ textContent }) => textContent)
const open = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Show the parts of ${name}` }))
// By place: 0 is the first country, and 0.1 the second city in it.
const slice = (key: string) => document.querySelector(`[data-slice="${key}"]`) as Element
const inTheHole = () => [...document.querySelectorAll('svg[role=img] > text')].map(({ textContent }) => textContent)
const card = () => document.querySelector<HTMLElement>('[data-keeps-width] > .pointer-events-none')
const breaks = (text: string) =>
  !within(card() as HTMLElement)
    .getByText(text)
    .closest('.whitespace-nowrap')
const lit = () =>
  [...document.querySelectorAll('.pointer-events-none > [data-slice]')].map(each => each.getAttribute('data-slice'))

const ITALY = [
  ['city', 'Value', 'Share'],
  ['Naples', '300', '60.0%'],
  ['Verona', '150', '30.0%'],
  ['(others)', '50', '10.0%'],
]

it('has its parts in a table, each with its share of what is in the middle', () => {
  draw()
  expect(screen.getByRole('img', { name: 'Sunburst chart' })).toBeTruthy()
  expect(trail()).toEqual(['All'])
  expect(inTheHole()).toEqual(['1K', 'total'])
  expect(table()).toEqual([
    ['country', 'Value', 'Share'],
    ['Italy', '500', '50.0%'],
    ['France', '300', '30.0%'],
    ['Norway', '150', '15.0%'],
    ['(others)', '50', '5.0%'],
  ])
  expect(screen.getByRole('table', { name: 'total: 1,000' })).toBeTruthy()
  // It is the legend of the rings.
  const dots = screen.getAllByRole('row').map(row => row.querySelector<HTMLElement>('.rounded-full')?.style.background)
  const fills = ['0', '1', '2', '3'].map(key => slice(key).querySelector('path')?.getAttribute('fill'))
  expect(dots).toEqual([undefined, ...fills])
  expect(new Set(fills).size).toBe(4)
})

it.each([
  [7, ['1K', 'total'], ['All']],
  [26, ['1K'], ['All']],
  [70, [], ['All', '1K']],
])('has in its middle only what fits there whole, in letters %ipx wide', (px, hole, line) => {
  letter.px = px
  draw()
  expect([inTheHole(), trail()]).toEqual([hole, line])
})

it('opens a part from the table by keyboard, and goes back by its path', () => {
  draw()
  // Neither the rest nor a country without a city has more to show.
  expect(openers()).toEqual(['Italy', 'Norway'])
  open('Italy')
  expect(trail()).toEqual(['All', 'Italy'])
  expect(inTheHole()).toEqual(['500', 'Italy'])
  expect(table()).toEqual(ITALY)
  // The button that was pressed is gone.
  expect(document.activeElement).toBe(path())
  fireEvent.click(within(path()).getByRole('button', { name: 'All' }))
  expect(trail()).toEqual(['All'])
  expect(names()).toEqual(['country', 'Italy', 'France', 'Norway', '(others)'])
})

it('keeps the tab from reloading by itself while a part is open', () => {
  draw()
  expect(holdsReloadBack()).toBe(false)
  open('Italy')
  expect(holdsReloadBack()).toBe(true)
  fireEvent.click(within(path()).getByRole('button', { name: 'All' }))
  expect(holdsReloadBack()).toBe(false)
})

it.each([
  ['a country', '0', ['All', 'Italy']],
  ['a city in it', '0.1', ['All', 'Italy']],
  ['a country without one', '1', ['All']],
  ['the rest', '3', ['All']],
])('opens the country under a click on %s', (_, key, opened) => {
  draw()
  fireEvent.click(slice(key))
  expect(trail()).toEqual(opened)
})

it('says what is under the pointer, in a card and in the table', async () => {
  draw()
  fireEvent.mouseMove(slice('0.1'), { clientX: 40, clientY: 60 })
  await waitFor(() => expect(card()).toBeTruthy())
  const said = ['Verona', 'Italy', 'Value', '150', 'Share', '15.0%']
  expect(said.filter(text => !within(card() as HTMLElement).queryByText(text))).toEqual([])
  // Only a name can break, not a number.
  expect(['Verona', '150', '15.0%'].map(breaks)).toEqual([true, false, false])
  expect(lit()).toEqual(['0', '0.1'])
  const [, italy, france] = screen.getAllByRole('row')
  expect([italy, france].map(row => row.classList.contains('bg-muted/40'))).toEqual([true, false])
  // A row lights its own slice and those around it, without a card, and goes on doing so when it is pressed.
  fireEvent.mouseEnter(italy)
  fireEvent.pointerDown(italy, { pointerType: 'mouse' })
  expect(lit()).toEqual(['0', '0.0', '0.1', '0.2'])
  fireEvent.mouseLeave(italy)
  expect(lit()).toEqual([])
})

it('keeps the card inside a narrow tile, which cuts off what stands out', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(233)
  draw()
  fireEvent.mouseMove(slice('0.1'), { clientX: 120, clientY: 60 })
  await waitFor(() => expect(card()?.style.left).toBe('0px'))
})

it('stays on a slice in the gap beside it, and leaves it in the hole and past the rim', () => {
  draw()
  // The rings are 408px wide.
  const after = (clientX: number) => {
    fireEvent.mouseMove(slice('1'))
    fireEvent.mouseMove(screen.getByRole('img'), { clientX, clientY: 204 })
    return lit()
  }
  expect([300, 230, 407].map(after)).toEqual([['1'], [], []])
})

it('puts the card of a tapped slice away with a tap beside it', async () => {
  draw()
  fireEvent.mouseMove(slice('1'), { clientX: 40, clientY: 60 })
  tap(slice('1'))
  expect(lit()).toEqual(['1'])
  tap(document.body)
  expect(lit()).toEqual([])
})

it('says why a level with a number below 0 has no rings, and still has its table', () => {
  draw(REFUNDS)
  const reason = 'Sunburst charts require non-negative values'
  expect(screen.getByText(reason)).toBeTruthy()
  expect(screen.queryByRole('img')).toBeNull()
  expect(trail()).toEqual(['All', '100'])
  expect(table().slice(1)).toEqual([
    ['Italy', '130', '–'],
    ['France', '-30', '–'],
  ])
  open('Italy')
  expect(screen.getByText(reason)).toBeTruthy()
  expect(table().slice(1)).toEqual([
    ['Naples', '160', '–'],
    ['Verona', '-30', '–'],
  ])
})

it('stays open through a new answer for as long as that has the part', () => {
  const { rerender } = draw()
  open('Italy')
  rerender(chart([nested([], 60), ...COUNTRIES.slice(1, 4).map(row => ({ ...row, total: row.total / 10 }))]))
  expect(trail()).toEqual(['All', 'Italy'])
  expect(table().slice(1)).toEqual([
    ['Naples', '30', '60.0%'],
    ['Verona', '15', '30.0%'],
  ])
  rerender(chart([nested([], 7), nested(['France'], 7), nested(['France', ''], 7)]))
  expect(trail()).toEqual(['All'])
  expect(names()).toEqual(['country', 'France'])
})

// Every level has "(not set)" and one more, so the values alone don't tell one breakdown from another.
const halves = (levels: number, path: string[] = []): typeof COUNTRIES => [
  nested(path, 64 / 2 ** path.length),
  ...(path.length < levels ? ['', 'x'].flatMap(value => halves(levels, [...path, value])) : []),
]

it.each([
  ['one added at the end', ['country', 'city', 'device', 'plan'], 2],
  ['the last taken away', ['country', 'city'], 1],
  ['the first taken away', ['city', 'device'], 0],
  ['the last two swapped', ['country', 'device', 'city'], 1],
  ['the first two swapped', ['city', 'country', 'device'], 0],
])('stays open as far as its breakdowns are the same, with %s', (_, breakdowns, levels) => {
  const { rerender } = draw(halves(3), ['country', 'city', 'device'])
  open('(not set)')
  open('(not set)')
  expect(trail()).toEqual(['All', '(not set)', '(not set)'])
  rerender(chart(halves(breakdowns.length), breakdowns))
  expect(trail()).toEqual(['All', ...Array(levels).fill('(not set)')])
})

it('goes three levels down, one by one', () => {
  const rows = [
    nested([], 10),
    nested(['Italy'], 10),
    nested(['Italy', 'Naples'], 10),
    nested(['Italy', 'Naples', 'phone'], 6),
    nested(['Italy', 'Naples', 'desktop'], 4),
  ]
  render(<SunburstChart rows={rows} breakdowns={['country', 'city', 'device']} />)
  open('Italy')
  open('Naples')
  expect(trail()).toEqual(['All', 'Italy', 'Naples'])
  expect(table()).toEqual([
    ['device', 'Value', 'Share'],
    ['phone', '6', '60.0%'],
    ['desktop', '4', '40.0%'],
  ])
  fireEvent.click(within(path()).getByRole('button', { name: 'Italy' }))
  expect(trail()).toEqual(['All', 'Italy'])
})

it('keeps a page translator off its names', () => {
  const { container } = draw()
  const translated = () => {
    const texts = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
    const found = []
    while (texts.nextNode()) {
      const { data, parentElement } = texts.currentNode as Text
      if (/\p{L}/u.test(data) && !parentElement?.closest('[translate=no]')) found.push(data)
    }
    return found
  }
  expect(translated()).toEqual(['All', 'Value', 'Share'])
  open('Italy')
  expect(translated()).toEqual(['All', 'Value', 'Share'])
})

it('works on a page that a translator has been over', () => {
  const { container } = draw()
  translatePage(container)
  open('Italy')
  expect(table()).toEqual(ITALY)
  fireEvent.click(within(path()).getByRole('button', { name: 'All' }))
  expect(names()).toEqual(['country', 'Italy', 'France', 'Norway', '(others)'])
})

it("fits its names again once a theme's font has loaded", async ({ onTestFinished }) => {
  const fonts = { ready: Promise.resolve() }
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
  draw()
  await act(async () => {})
  expect(slice('1').textContent).toBe('France30.0%')

  let loaded = () => {}
  fonts.ready = new Promise(resolve => {
    loaded = resolve
  })
  act(() => void wearTheme(store, {}, {}, { text: 'figtree' }))
  letter.px = 40
  await act(async () => loaded())
  expect(slice('1').textContent).toBe('')
})

it('has its page scaled to the paper, since its rings are drawn in pixels', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
  render(<main data-fits-paper>{chart(COUNTRIES)}</main>)
  noteNeededWidths()
  expect(screen.getByRole('main').style.getPropertyValue('--needed-width')).toBe('900px')
})
