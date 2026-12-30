import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { noteNeededWidths } from '@/lib/print-width'
import { CHANNELS, nested, REFUNDS } from '@/test/nested-answers'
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

const chart = (rows: typeof CHANNELS) => <SunburstChart rows={rows} breakdowns={['channel', 'campaign']} />
const draw = (rows = CHANNELS) =>
  render(chart(rows), { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> })

const path = () => screen.getByRole('navigation', { name: 'Opened part' })
const trail = () => [...path().children].map(({ textContent }) => textContent).filter(Boolean)
const table = () => screen.getAllByRole('row').map(row => [...row.children].slice(0, 3).map(cell => cell.textContent))
const names = () => table().map(([name]) => name)
const openers = () =>
  screen.queryAllByRole('button', { name: /^Show the parts of/ }).map(({ textContent }) => textContent)
const open = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Show the parts of ${name}` }))
// By place: 0 is the first channel, and 0.1 the second campaign in it.
const slice = (key: string) => document.querySelector(`[data-slice="${key}"]`) as Element
const inTheHole = () => [...document.querySelectorAll('svg[role=img] > text')].map(({ textContent }) => textContent)
const card = () => document.querySelector<HTMLElement>('[data-keeps-width] > .pointer-events-none')
const breaks = (text: string) =>
  !within(card() as HTMLElement)
    .getByText(text)
    .closest('.whitespace-nowrap')
const lit = () =>
  [...document.querySelectorAll('.pointer-events-none > [data-slice]')].map(each => each.getAttribute('data-slice'))

const EMAIL = [
  ['campaign', 'Value', 'Share'],
  ['spring', '300', '60.0%'],
  ['winter', '150', '30.0%'],
  ['(others)', '50', '10.0%'],
]

it('has its parts in a table, each with its share of what is in the middle', () => {
  draw()
  expect(screen.getByRole('img', { name: 'Sunburst chart' })).toBeTruthy()
  expect(trail()).toEqual(['All'])
  expect(inTheHole()).toEqual(['1K', 'total'])
  expect(table()).toEqual([
    ['channel', 'Value', 'Share'],
    ['Email', '500', '50.0%'],
    ['Direct', '300', '30.0%'],
    ['Social', '150', '15.0%'],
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
  // Neither the rest nor a channel without a campaign has more to show.
  expect(openers()).toEqual(['Email', 'Social'])
  open('Email')
  expect(trail()).toEqual(['All', 'Email'])
  expect(inTheHole()).toEqual(['500', 'Email'])
  expect(table()).toEqual(EMAIL)
  // The button that was pressed is gone.
  expect(document.activeElement).toBe(path())
  fireEvent.click(within(path()).getByRole('button', { name: 'All' }))
  expect(trail()).toEqual(['All'])
  expect(names()).toEqual(['channel', 'Email', 'Direct', 'Social', '(others)'])
})

it.each([
  ['a channel', '0', ['All', 'Email']],
  ['a campaign in it', '0.1', ['All', 'Email']],
  ['a channel without one', '1', ['All']],
  ['the rest', '3', ['All']],
])('opens the channel under a click on %s', (_, key, opened) => {
  draw()
  fireEvent.click(slice(key))
  expect(trail()).toEqual(opened)
})

it('says what is under the pointer, in a card and in the table', async () => {
  draw()
  fireEvent.mouseMove(slice('0.1'), { clientX: 40, clientY: 60 })
  await waitFor(() => expect(card()).toBeTruthy())
  const said = ['winter', 'Email', 'Value', '150', 'Share', '15.0%']
  expect(said.filter(text => !within(card() as HTMLElement).queryByText(text))).toEqual([])
  // Only a name can break, not a number.
  expect(['winter', '150', '15.0%'].map(breaks)).toEqual([true, false, false])
  expect(lit()).toEqual(['0', '0.1'])
  const [, email, direct] = screen.getAllByRole('row')
  expect([email, direct].map(row => row.classList.contains('bg-muted/40'))).toEqual([true, false])
  // A row lights its own slice and those around it, without a card, and goes on doing so when it is pressed.
  fireEvent.mouseEnter(email)
  fireEvent.pointerDown(email, { pointerType: 'mouse' })
  expect(lit()).toEqual(['0', '0.0', '0.1', '0.2'])
  fireEvent.mouseLeave(email)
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
    ['Email', '130', '–'],
    ['Direct', '-30', '–'],
  ])
  open('Email')
  expect(screen.getByText(reason)).toBeTruthy()
  expect(table().slice(1)).toEqual([
    ['spring', '160', '–'],
    ['winter', '-30', '–'],
  ])
})

it('stays open through a new answer for as long as that has the part', () => {
  const { rerender } = draw()
  open('Email')
  rerender(chart([nested([], 60), ...CHANNELS.slice(1, 4).map(row => ({ ...row, total: row.total / 10 }))]))
  expect(trail()).toEqual(['All', 'Email'])
  expect(table().slice(1)).toEqual([
    ['spring', '30', '60.0%'],
    ['winter', '15', '30.0%'],
  ])
  rerender(chart([nested([], 7), nested(['Direct'], 7), nested(['Direct', ''], 7)]))
  expect(trail()).toEqual(['All'])
  expect(names()).toEqual(['channel', 'Direct'])
})

it('goes three levels down, one by one', () => {
  const rows = [
    nested([], 10),
    nested(['Email'], 10),
    nested(['Email', 'spring'], 10),
    nested(['Email', 'spring', 'phone'], 6),
    nested(['Email', 'spring', 'desktop'], 4),
  ]
  render(<SunburstChart rows={rows} breakdowns={['channel', 'campaign', 'device']} />)
  open('Email')
  open('spring')
  expect(trail()).toEqual(['All', 'Email', 'spring'])
  expect(table()).toEqual([
    ['device', 'Value', 'Share'],
    ['phone', '6', '60.0%'],
    ['desktop', '4', '40.0%'],
  ])
  fireEvent.click(within(path()).getByRole('button', { name: 'Email' }))
  expect(trail()).toEqual(['All', 'Email'])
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
  open('Email')
  expect(translated()).toEqual(['All', 'Value', 'Share'])
})

it('works on a page that a translator has been over', () => {
  const { container } = draw()
  translatePage(container)
  open('Email')
  expect(table()).toEqual(EMAIL)
  fireEvent.click(within(path()).getByRole('button', { name: 'All' }))
  expect(names()).toEqual(['channel', 'Email', 'Direct', 'Social', '(others)'])
})

it("fits its names again once a theme's font has loaded", async ({ onTestFinished }) => {
  const fonts = { ready: Promise.resolve() }
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
  draw()
  await act(async () => {})
  expect(slice('1').textContent).toBe('Direct30.0%')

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
  render(<main data-fits-paper>{chart(CHANNELS)}</main>)
  noteNeededWidths()
  expect(screen.getByRole('main').style.getPropertyValue('--needed-width')).toBe('900px')
})
