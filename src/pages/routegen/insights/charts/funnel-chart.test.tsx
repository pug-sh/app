import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { compiledThemeAtom, installedThemesAtom, themeModeAtom, themeSelectionAtom } from '@/data/theme.atoms'
import { setSeriesPalette } from '@/lib/event-colors'
import { FunnelBreakdownView, FunnelChart } from './funnel-chart'

const EMBER = {
  id: 'installed-ember' as const,
  text: JSON.stringify({
    version: 1,
    name: 'Ember',
    variants: { dark: { data: { events: { page_view: '#ff5f5f' } } } },
  }),
  hash: 'ember',
  installedAt: 0,
  source: 'file' as const,
}

const series = [
  {
    label: 'All',
    color: '#888888',
    steps: [
      { name: 'page_view', count: 100 },
      { name: 'click', count: 40 },
    ],
  },
]

// happy-dom lays everything out at 0x0, and the vendored funnel measures itself and draws nothing
// until it has a size.
const giveSize = () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
}

// Two dark themes share a polarity, so step colours cached on anything but the theme revision stay
// on the first theme's palette.
it('re-colours its steps when switching between two dark themes', () => {
  giveSize()
  const store = createStore()
  store.set(themeModeAtom, 'dark')
  setSeriesPalette(store.get(compiledThemeAtom).data)
  const { container } = render(
    <Provider store={store}>
      <FunnelChart series={series} colorByStep />
    </Provider>,
  )
  const pugDark = store.get(compiledThemeAtom).data.events.page_view.line
  expect(container.innerHTML).toContain(pugDark)

  act(() => {
    store.set(installedThemesAtom, [EMBER])
    store.set(themeSelectionAtom, { light: 'pug', dark: EMBER.id })
    setSeriesPalette(store.get(compiledThemeAtom).data)
  })

  const ember = store.get(compiledThemeAtom).data.events.page_view.line
  expect(ember).not.toBe(pugDark)
  expect(container.innerHTML).toContain(ember)
})

const stepsOf = (...counts: number[]) => counts.map((count, i) => ({ name: `step ${i + 1}`, count }))

it('prints the shares of a step to a tenth', () => {
  giveSize()
  const { container } = render(
    <FunnelChart series={[{ label: 'All', color: '#888888', steps: stepsOf(300, 200, 100) }]} />,
  )
  fireEvent.mouseEnter(container.querySelectorAll('.cursor-pointer.absolute')[2])
  const share = (name: string) => screen.getByText(name).nextElementSibling?.textContent
  expect([share('From start'), share('From previous')]).toEqual(['33.3%', '50.0%'])
})

it('prints the conversion of a split to a tenth', () => {
  const split = (label: string, last: number) => ({ label, color: '#888888', steps: stepsOf(300, last) })
  render(<FunnelBreakdownView series={[split('x', 100), split('y', 50)]} />)
  // The highest first, then each row's own.
  expect(screen.getAllByText(/^[\d.]+%$/).map(share => share.textContent)).toEqual(['33.3%', '33.3%', '16.7%'])
})
