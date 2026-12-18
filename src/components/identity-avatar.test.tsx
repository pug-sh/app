import { Avatar, Style } from '@dicebear/core'
import notionists from '@dicebear/styles/notionists.json'
import { render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it } from 'vitest'
import { avatarPaletteAtom, installedThemesAtom, themeModeAtom, themeSelectionAtom } from '@/data/theme.atoms'
import IdentityAvatar from './identity-avatar'

const srcFor = (store: ReturnType<typeof createStore>, id: string) => {
  const { container, unmount } = render(
    <Provider store={store}>
      <IdentityAvatar id={id} />
    </Provider>,
  )
  const src = (container.querySelector('img') as HTMLImageElement).getAttribute('src') ?? ''
  unmount()
  return decodeURIComponent(src)
}

it('paints the disc from the active theme', () => {
  const store = createStore()
  store.set(themeModeAtom, 'light')
  expect(srcFor(store, 'visitor-1')).toMatch(/#(da8282|d38b59|b99b46|86ac62|51b48d|2cb2bf|73a0e2|a68fdb|cc83b4)/i)

  const lime = {
    id: 'installed-lime' as const,
    text: JSON.stringify({ version: 1, name: 'Lime', variants: { light: { data: { avatars: ['#d4f5a0'] } } } }),
    hash: 'lime',
    installedAt: 0,
    source: 'file' as const,
  }
  store.set(installedThemesAtom, [lime])
  store.set(themeSelectionAtom, { light: lime.id, dark: 'pug' })
  expect(srcFor(store, 'visitor-1')).toMatch(/d4f5a0/i)
})

// DiceBear refuses a seed longer than 1024 characters, and an anonymous person's id is the distinct
// id their SDK sent, which nothing caps.
it("draws a face for an id past DiceBear's seed limit", () => {
  expect(srcFor(createStore(), 'x'.repeat(2000))).toMatch(/^data:image\/svg\+xml/)
})

// A character outside the Basic Multilingual Plane is two UTF-16 units but one character to DiceBear.
const astral = String.fromCodePoint(0x1d4b3)

it.each([
  ['a short id', 'visitor-1'],
  ['an id at the limit', 'x'.repeat(1024)],
  ['an id past the limit in UTF-16 units but not in characters', astral.repeat(600)],
])('keeps the face DiceBear draws for %s', (_, id) => {
  const store = createStore()
  const face = new Avatar(new Style(notionists), { seed: id, backgroundColor: store.get(avatarPaletteAtom) })
  expect(srcFor(store, id)).toBe(decodeURIComponent(face.toDataUri()))
})
