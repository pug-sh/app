import { render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it } from 'vitest'
import { compiledThemeAtom, themeContrastAtom, themeModeAtom, themeVisionAtom } from '@/data/theme.atoms'
import { setSeriesPalette } from '@/lib/event-colors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { builtinRoots } from '@/theme/builtin'
import { compileDataPalette } from '@/theme/data-palette'
import { PUG_CANVAS } from '@/theme/fit'
import { AuthWall } from './auth-wall'

// The sign-in pages stay Pug whatever theme someone picked: the CSS tokens reset under .auth-surface,
// and the wall's data colours have to follow, or a colourblind or custom palette is drawn on Pug's
// surface, fitted to a canvas that isn't there.
it("draws its cards in Pug's colours whatever theme is active", () => {
  const store = createStore()
  store.set(themeVisionAtom, 'colourblind')
  // What App does on every render: the active theme's palette goes into the colour module.
  setSeriesPalette(store.get(compiledThemeAtom).data)
  render(
    <Provider store={store}>
      <AuthWall />
    </Provider>,
  )

  const pug = compileDataPalette(undefined, 'light', 'standard', PUG_CANVAS.light).events.payment_failed.line
  expect(store.get(compiledThemeAtom).data.events.payment_failed.line).not.toBe(pug)
  const drawn = new Set(screen.getAllByText('payment_failed').map(el => el.style.color))
  expect([...drawn]).toEqual([pug])
})

// Someone who needs high contrast meets the sign-in wall first, and every other colour on it is Pug High Contrast's.
it('draws its cards in Pug High Contrast’s colours in high contrast', () => {
  const store = createStore()
  store.set(themeContrastAtom, 'high')
  // On white, high contrast draws payment_failed exactly as standard does.
  store.set(themeModeAtom, 'dark')
  render(
    <Provider store={store}>
      <AuthWall />
    </Provider>,
  )

  const canvas = builtinRoots('dark', 'high').background
  const high = compileDataPalette(undefined, 'dark', 'high', canvas).events.payment_failed.line
  const standard = compileDataPalette(undefined, 'dark', 'standard', PUG_CANVAS.dark).events.payment_failed.line
  expect(high).not.toBe(standard)
  const drawn = new Set(screen.getAllByText('payment_failed').map(el => el.style.color))
  expect([...drawn]).toEqual([high])
})

it('marks its own text', () => {
  speakTestLanguage()
  render(<AuthWall />)
  expect(screen.getAllByText(wide('Weekly cohorts')).length).toBeGreaterThan(0)
  // A made-up amount.
  expect(unmarkedTexts()).toEqual(['$21.7k'])
})
