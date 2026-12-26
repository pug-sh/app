import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { COMPOSING } from '@/test/composing'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { EmojiButton } from './emoji-button'
import { resolvePugEmojiData } from './emoji-data'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const ROCKET = e(0x1f680)
const PACKAGE = e(0x1f4e6)
const PARTY = e(0x1f389)
// As Emojibase 17 spelled it in the grid, so notes and Recent can still hold it.
const PACKAGE_BEFORE = e(0x1f4e6, 0xfe0f)
// What Pug suggests for a release.
const SUGGESTED = [ROCKET, PACKAGE, e(0x1f3f7, 0xfe0f), e(0x2728), PARTY, e(0x1f6e0, 0xfe0f)]

const renderButton = ({ value = ROCKET, person = 'ada' } = {}) => {
  const store = createStore()
  store.set(jwtAtom, jwtFor(person))
  const onSelect = vi.fn()
  const view = render(
    <Provider store={store}>
      <EmojiButton value={value} category={Category.RELEASE} onSelect={onSelect} />
    </Provider>,
  )
  return { ...view, onSelect }
}

const button = () => screen.getByRole('button', { name: /^Emoji/ })
const inGrid = (name: string) => screen.findByRole('gridcell', { name })
// With its list drawn: a row of Frimousse's misses a search that comes in between its drawing and its effects.
const open = async () => {
  fireEvent.click(button())
  await inGrid('Grinning face')
  return screen.getByRole('textbox', { name: 'Search emoji' })
}
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const type = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: text } })
const row = (name: string) => screen.queryByRole('group', { name })
const imgs = (element: HTMLElement | null) => Array.from(element?.querySelectorAll('img') ?? [])
const drawn = (element: HTMLElement | null) => imgs(element).map(({ alt }) => alt)
const fileOf = (element: HTMLElement) => imgs(element)[0].getAttribute('src')

// On a slow machine the first load can take longer than a test waits for what it draws.
beforeAll(() => Promise.all([import('./emoji-picker'), resolvePugEmojiData('en', {})]))
afterEach(() => {
  vi.restoreAllMocks()
})

it('finds an emoji by name or shortcode, and fetches nothing', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch')
  renderButton()
  expect(await open()).toBe(document.activeElement)

  type('launch')
  expect(fileOf(await inGrid('Rocket'))).toBe('/twemoji/1f680.svg')

  type(':tada:')
  expect(fileOf(await inGrid('Party popper'))).toBe('/twemoji/1f389.svg')
  expect(fetcher).not.toHaveBeenCalled()
})

// The focus would bring up the keyboard, over the emoji.
it('leaves the search alone on a touch screen', async () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    query => ({ matches: query === '(pointer: coarse)' }) as MediaQueryList,
  )
  renderButton()

  fireEvent.pointerDown(button(), { pointerType: 'touch' })
  fireEvent.click(button(), { detail: 1 })
  await inGrid('Grinning face')

  expect(document.activeElement).toBe(screen.getByRole('dialog'))
})

// Frimousse finds an astronaut first, and a fire engine: it groups what it finds by category.
it.each([
  ['rocket', 'Rocket', ROCKET],
  ['fire', 'Fire', e(0x1f525)],
  ['car', 'Automobile', e(0x1f697)],
])('picks the best match for "%s" from the keyboard, and closes', async (text, name, emoji) => {
  const { onSelect } = renderButton()
  const search = await open()
  type(text)
  await waitFor(async () => expect((await inGrid(name)).dataset.active).toBe(''))

  fireEvent.keyDown(search, { key: 'Enter' })

  expect(onSelect).toHaveBeenCalledExactlyOnceWith(emoji)
  await closed()
  expect(document.activeElement).toBe(button())
})

// The Enter that ends a word typed as pinyin.
it.each(COMPOSING)('picks nothing with the Enter pressed while %s', async (_, composing) => {
  const { onSelect } = renderButton()
  const search = await open()
  type('rocket')
  await waitFor(async () => expect((await inGrid('Rocket')).dataset.active).toBe(''))

  fireEvent.keyDown(search, { key: 'Enter', ...composing })
  expect(onSelect).not.toHaveBeenCalled()

  fireEvent.keyDown(search, { key: 'Enter' })
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(ROCKET)
})

// As notes are written in one, and it stops the arrow keys pressed in it.
it('moves through the list with the arrow keys in a drawer', async () => {
  const onSelect = vi.fn()
  render(
    <Sheet open>
      <SheetContent>
        <SheetTitle>Add a note</SheetTitle>
        <EmojiButton value={ROCKET} category={Category.RELEASE} onSelect={onSelect} />
      </SheetContent>
    </Sheet>,
  )
  await waitFor(() => expect(document.activeElement).toBe(button()))
  const search = await open()

  // The first arrow of any kind goes to the first emoji, and more of this one stay there. An emoji misses a key pressed
  // between its drawing and its effects.
  await waitFor(async () => {
    fireEvent.keyDown(search, { key: 'ArrowUp' })
    expect((await inGrid('Grinning face')).dataset.active).toBe('')
  })
  fireEvent.keyDown(search, { key: 'ArrowRight' })
  const next = 'Grinning face with big eyes'
  await waitFor(async () => expect((await inGrid(next)).dataset.active).toBe(''))
  fireEvent.keyDown(search, { key: 'Enter' })

  expect(onSelect).toHaveBeenCalledExactlyOnceWith(e(0x1f603))
})

it("shows recent emoji first, then the category's suggestions", async () => {
  localStorage.setItem('pug:emoji:ada', JSON.stringify({ skinTone: 'none', recent: [PARTY, ROCKET] }))
  renderButton()
  await open()

  expect(drawn(row('Recent'))).toEqual([PARTY, ROCKET])
  expect(drawn(row('Suggested'))).toEqual(SUGGESTED)
  expect(row('Recent')?.compareDocumentPosition(row('Suggested') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
})

it('shows only what a search finds', async () => {
  localStorage.setItem('pug:emoji:ada', JSON.stringify({ skinTone: 'none', recent: [PARTY] }))
  renderButton()
  await open()

  type('qqq')

  expect(await screen.findByText('No emoji found')).toBeTruthy()
  expect([row('Recent'), row('Suggested')]).toEqual([null, null])
  // Nothing to look for yet: the first starts a shortcode.
  for (const text of [':', ' ']) {
    type(text)
    expect(drawn(row('Recent'))).toEqual([PARTY])
    await waitFor(() => expect(screen.getAllByRole('gridcell')[0].getAttribute('aria-label')).toBe('Grinning face'))
  }
})

it('puts a pick first in Recent, once, whichever way it is spelled', async () => {
  localStorage.setItem('pug:emoji:ada', JSON.stringify({ recent: [ROCKET, PACKAGE_BEFORE] }))
  const { onSelect } = renderButton()
  await open()
  expect(drawn(row('Recent'))).toEqual([ROCKET, PACKAGE_BEFORE])
  type('package')
  fireEvent.click(await inGrid('Package'))
  expect(onSelect).toHaveBeenLastCalledWith(PACKAGE)
  await closed()

  await open()
  expect(drawn(row('Recent'))).toEqual([PACKAGE, ROCKET])
  fireEvent.click(within(row('Suggested') as HTMLElement).getByRole('button', { name: ROCKET }))
  await closed()
  await open()
  expect(drawn(row('Recent'))).toEqual([ROCKET, PACKAGE])
  fireEvent.click(within(row('Suggested') as HTMLElement).getByRole('button', { name: PACKAGE }))
  expect(onSelect).toHaveBeenLastCalledWith(PACKAGE)
  await closed()

  await open()
  expect(drawn(row('Recent'))).toEqual([PACKAGE, ROCKET])
})

it('marks the emoji the note has, whichever way it is spelled', async () => {
  renderButton({ value: PACKAGE_BEFORE })
  await open()
  const marked = () => drawn(screen.getByRole('dialog').querySelector('[aria-current]'))
  expect(marked()).toEqual([PACKAGE])

  type('package')
  await inGrid('Package')
  expect(marked()).toEqual([PACKAGE])
})

it("keeps each person's skin tone", async () => {
  const thumb = async () => {
    type('thumbs up')
    return fileOf(await inGrid('Thumbs up'))
  }
  const ada = renderButton()
  await open()
  expect(await thumb()).toBe('/twemoji/1f44d.svg')

  fireEvent.click(screen.getByRole('button', { name: 'Skin tone: default' }))
  fireEvent.click(screen.getByRole('button', { name: 'Skin tone: light' }))
  expect(screen.getByRole('button', { name: 'Skin tone: medium-light' })).toBeTruthy()
  await waitFor(async () => expect(await thumb()).toBe('/twemoji/1f44d-1f3fc.svg'))
  fireEvent.click(await inGrid('Thumbs up'))
  expect(ada.onSelect).toHaveBeenLastCalledWith(e(0x1f44d, 0x1f3fc))
  ada.unmount()

  const grace = renderButton({ person: 'grace' })
  await open()
  expect(screen.getByRole('button', { name: 'Skin tone: default' })).toBeTruthy()
  grace.unmount()

  renderButton()
  await open()
  expect(screen.getByRole('button', { name: 'Skin tone: medium-light' })).toBeTruthy()
  expect(await thumb()).toBe('/twemoji/1f44d-1f3fc.svg')
})

it('marks its text', async () => {
  speakTestLanguage()
  renderButton()
  fireEvent.click(screen.getByRole('button', { name: `${wide('Emoji')}: ${ROCKET}` }))
  await inGrid('Grinning face')
  expect(screen.getByRole('button', { name: wide('Skin tone: default') })).toBeTruthy()

  // The test language has no names for emoji or their groups, so these are English. Frimousse measures a hidden
  // heading.
  const { categories, emojis } = await resolvePugEmojiData('en', {})
  const names = new Set(['Category', ...[...categories, ...emojis].map(({ label }) => label)])
  expect(unmarkedTexts().filter(text => !names.has(text))).toEqual([])

  fireEvent.change(screen.getByRole('textbox', { name: wide('Search emoji') }), { target: { value: 'zzzz' } })
  expect(await screen.findByText(wide('No emoji found'))).toBeTruthy()
})
