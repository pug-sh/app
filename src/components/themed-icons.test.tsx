import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Check, Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthSplit } from '@/auth/auth-split'
import { themeContrastAtom } from '@/data/theme.atoms'
import { wearTheme } from '@/test/wear-theme'
import { PugIcons, ThemedIcons } from './themed-icons'

type Store = ReturnType<typeof createStore>

const strokes = (within: HTMLElement) =>
  [...within.querySelectorAll('svg.lucide')].map(svg => svg.getAttribute('stroke-width'))

const draw = (ui: ReactNode, store = createStore()) =>
  strokes(render(<Provider store={store}>{ui}</Provider>).container)

const wearing = (icons: number, prepare: (store: Store) => void = () => {}) => {
  const store = createStore()
  wearTheme(store, { icons })
  prepare(store)
  return store
}

describe('ThemedIcons', () => {
  it('draws an icon as thick as the theme says', () => {
    const drawn = draw(
      <ThemedIcons>
        <Star />
      </ThemedIcons>,
      wearing(1.25),
    )
    expect(drawn).toEqual(['1.25'])
  })

  // A check mark is drawn heavier than the icons around it on purpose, and a thin theme doesn't undo that.
  it('leaves an icon the stroke it sets itself', () => {
    const drawn = draw(
      <ThemedIcons>
        <Check strokeWidth={3} />
        <Star />
      </ThemedIcons>,
      wearing(1.25),
    )
    expect(drawn).toEqual(['3', '1.25'])
  })

  it('draws Pug’s where no theme says', () => {
    const drawn = draw(
      <ThemedIcons>
        <Star />
      </ThemedIcons>,
    )
    expect(drawn).toEqual(['2'])
  })

  // Whoever picks high contrast needs to see them.
  it('draws Pug’s in high contrast, whatever the theme says', () => {
    const drawn = draw(
      <ThemedIcons>
        <Star />
      </ThemedIcons>,
      wearing(1.25, store => store.set(themeContrastAtom, 'high')),
    )
    expect(drawn).toEqual(['2'])
  })

  it('follows the theme as it changes', () => {
    const store = createStore()
    const { container } = render(
      <Provider store={store}>
        <ThemedIcons>
          <Star />
        </ThemedIcons>
      </Provider>,
    )
    expect(strokes(container)).toEqual(['2'])
    act(() => {
      wearTheme(store, { icons: 1.5 })
    })
    expect(strokes(container)).toEqual(['1.5'])
  })
})

describe('PugIcons', () => {
  it('draws Pug’s inside a theme that thins them', () => {
    const drawn = draw(
      <ThemedIcons>
        <Star />
        <PugIcons>
          <Star />
        </PugIcons>
      </ThemedIcons>,
      wearing(1.25),
    )
    expect(drawn).toEqual(['1.25', '2'])
  })
})

// The sign-in pages stay Pug under any theme. Their colours and fonts are reset in CSS, which can't reach a stroke
// that each icon is handed as it draws.
describe('the sign-in pages', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('draw their icons as Pug does, the language menu’s too', () => {
    // A narrow window, which leaves the wall out: it is no part of this, and loads later.
    vi.stubGlobal('matchMedia', (query: string) => ({
      media: query,
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const drawn = draw(
      <ThemedIcons>
        <AuthSplit canReload>
          <Star />
        </AuthSplit>
      </ThemedIcons>,
      wearing(1.25),
    )
    expect(drawn.length).toBeGreaterThan(1)
    expect(new Set(drawn)).toEqual(new Set(['2']))
  })
})
