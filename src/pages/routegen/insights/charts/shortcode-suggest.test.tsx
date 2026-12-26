import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jwtAtom } from '@/auth/jwt.atoms'
import { resolvePugEmojiData } from '@/components/emoji-picker/emoji-data'
import { emojiPrefsAtom } from '@/data/emoji-prefs.atoms'
import { jwtFor } from '@/test/jwt'
import { ShortcodeTextarea, shortcodeMatches } from './shortcode-suggest'

const { failure, reportError } = vi.hoisted(() => ({ failure: vi.fn(), reportError: vi.fn() }))
// Answers as the module does, unless the test has it fail first.
vi.mock('@/components/emoji-picker/emoji-data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/emoji-picker/emoji-data')>()
  return {
    ...actual,
    resolvePugEmojiData: async (...args: Parameters<typeof actual.resolvePugEmojiData>) => {
      failure()
      return actual.resolvePugEmojiData(...args)
    },
  }
})
vi.mock('@/analytics/sentry', () => ({ reportError }))

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const ROCKET = e(0x1f680)
const ROCK = e(0x1faa8)
const THUMBS_UP = e(0x1f44d)

describe('shortcodeMatches', () => {
  const find = async (query: string, limit?: number) =>
    shortcodeMatches(query, await resolvePugEmojiData('en', {}), limit).map(({ emoji }) => emoji)

  it('puts what Pug suggests for notes before the rest, and short names before long ones', async () => {
    expect(await find('roc')).toEqual([ROCKET, ROCK])
    // Bug, bulb, two silhouettes and one, then the bus.
    expect(await find('bu', 5)).toEqual([e(0x1f41b), e(0x1f4a1), e(0x1f464), e(0x1f465), e(0x1f68c)])
  })

  it('finds at most six, by the start of any shortcode', async () => {
    expect(await find('st')).toHaveLength(6)
    expect(await find('+1')).toEqual([THUMBS_UP])
    expect(await find('thumbsup')).toEqual([THUMBS_UP])
    expect(await find('ocket')).toEqual([])
  })
})

// As a browser types over the selection: happy-dom has no execCommand.
const insertText: typeof document.execCommand = (_command, _showUi, text = '') => {
  const { value, selectionStart, selectionEnd } = document.activeElement as HTMLTextAreaElement
  type(value.slice(0, selectionStart) + text + value.slice(selectionEnd), selectionStart + text.length)
  return true
}

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
const type = (value: string, caret = value.length) =>
  fireEvent.change(box(), { target: { value, selectionStart: caret, selectionEnd: caret } })
const press = (key: string, init?: object) => fireEvent.keyDown(box(), { key, ...init })
const options = () => screen.queryAllByRole('option')
const selected = () => screen.queryByRole('option', { selected: true })?.textContent
// The list, once the emoji have loaded.
const suggestions = async () => {
  await waitFor(() => expect(options()).not.toHaveLength(0))
  return options().map(option => option.textContent)
}
const nothingComes = async () => {
  await act(() => resolvePugEmojiData('en', {}))
  await act(async () => {})
  expect(screen.queryByRole('listbox')).toBeNull()
}

const renderBox = () => {
  const store = createStore()
  store.set(jwtAtom, jwtFor('ada'))
  const Box = ({ readOnly }: { readOnly: boolean }) => {
    const [text, setText] = useState('')
    const ref = useRef<HTMLTextAreaElement>(null)
    return <ShortcodeTextarea ref={ref} aria-label="Note" value={text} onChange={setText} readOnly={readOnly} />
  }
  const draw = (readOnly: boolean) => (
    <Provider store={store}>
      <Box readOnly={readOnly} />
    </Provider>
  )
  const { rerender } = render(draw(false))
  act(() => box().focus())
  return { store, lock: () => rerender(draw(true)) }
}

beforeEach(() => {
  vi.resetAllMocks()
  document.execCommand = insertText
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('typing :roc suggests the rocket first, and Enter puts it in', async () => {
  renderBox()
  type('Ship :roc today', 'Ship :roc'.length)

  expect(await suggestions()).toEqual([':rocket:', ':rock:'])
  expect(selected()).toBe(':rocket:')
  expect(options()[0].querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f680.svg')
  expect(press('Enter')).toBe(false)

  expect(box().value).toBe(`Ship ${ROCKET} today`)
  expect(box().selectionStart).toBe(`Ship ${ROCKET}`.length)
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('goes through the list with the arrow keys, and Tab puts one in', async () => {
  renderBox()
  type(':roc')
  await suggestions()
  expect(document.getElementById(box().getAttribute('aria-activedescendant') ?? '')?.textContent).toBe(':rocket:')
  expect(box().getAttribute('aria-controls')).toBe(screen.getByRole('listbox', { name: 'Emoji' }).id)

  expect(press('ArrowDown')).toBe(false)
  expect(selected()).toBe(':rock:')
  expect(document.getElementById(box().getAttribute('aria-activedescendant') ?? '')?.textContent).toBe(':rock:')
  press('ArrowDown')
  expect(selected()).toBe(':rocket:')
  press('ArrowUp')
  expect(selected()).toBe(':rock:')
  expect(press('Tab')).toBe(false)

  expect(box().value).toBe(ROCK)
  // With no list they are the browser's again.
  expect(press('Tab')).toBe(true)
  expect(press('Enter')).toBe(true)
})

it('puts in the one that is clicked, and keeps the focus', async () => {
  renderBox()
  type(':roc')
  await suggestions()

  // The press would take the focus, and close the list before the click.
  expect(fireEvent.mouseDown(options()[1])).toBe(false)
  fireEvent.mouseUp(options()[1])
  fireEvent.click(options()[1])

  expect(box().value).toBe(ROCK)
})

it('starts over at the first once more is typed', async () => {
  renderBox()
  type(':par')
  await suggestions()
  press('ArrowUp')
  expect(selected()).toBe(':partying_face:')

  type(':parr')

  expect(await suggestions()).toEqual([':parrot:'])
  expect(selected()).toBe(':parrot:')
})

it('selects what the pointer moves to', async () => {
  renderBox()
  type(':roc')
  await suggestions()

  fireEvent.mouseMove(options()[1])

  expect(selected()).toBe(':rock:')
})

it('puts in a name typed whole at its closing colon', async () => {
  renderBox()
  type(':rock')
  // The rocket stays first, as what a note more often means.
  expect(await suggestions()).toEqual([':rocket:', ':rock:'])

  // It takes Shift on most keyboards.
  expect(press(':', { shiftKey: true })).toBe(false)

  expect(box().value).toBe(ROCK)
  type(':roc')
  await suggestions()
  expect(press(':')).toBe(true)
})

it('closes on Esc, and stays closed until more is typed', async () => {
  renderBox()
  type(':roc')
  await suggestions()

  press('Escape')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(press('Enter')).toBe(true)

  type(':rock')
  expect(await suggestions()).toHaveLength(2)
})

it.each<[string, () => void]>([
  [
    'the caret leaves the name',
    () => {
      box().setSelectionRange(0, 0)
      fireEvent.select(box())
    },
  ],
  ['the focus leaves the text', () => act(() => box().blur())],
])('closes once %s', async (_name, leave) => {
  renderBox()
  type(':roc')
  await suggestions()

  leave()

  expect(screen.queryByRole('listbox')).toBeNull()
})

it('closes while the text is read-only, as a note being saved is', async () => {
  const { lock } = renderBox()
  type(':roc')
  await suggestions()

  lock()

  expect(screen.queryByRole('listbox')).toBeNull()
})

it.each([
  ['one letter', ':r'],
  ['a time', 'Down since 9:10'],
  ['an address', 'https://x.dev/a:roc'],
  ['a name in code', 'std::rocket'],
  ['a name already closed', ':rocket: '],
  ['a name nothing has', ':rocketeer'],
])('suggests nothing for %s', async (_name, text) => {
  renderBox()
  type(text)
  await nothingComes()
})

it('finds a name in capitals, as a phone starts a sentence', async () => {
  renderBox()
  type(':Roc')
  expect(await suggestions()).toEqual([':rocket:', ':rock:'])
})

it.each([
  // It would commit the word being composed.
  ['an input method that is composing', 'Enter', { isComposing: true }],
  ['an input method in Safari, which has ended the composing by then', 'Enter', { keyCode: 229 }],
  ['a new line', 'Enter', { shiftKey: true }],
  ['a save', 'Enter', { ctrlKey: true }],
  ['a save on a Mac', 'Enter', { metaKey: true }],
  ['a way back through the form', 'Tab', { shiftKey: true }],
])('leaves the key to %s', async (_name, key, init) => {
  renderBox()
  type(':roc')
  await suggestions()

  expect(press(key, init)).toBe(true)

  expect(box().value).toBe(':roc')
})

it("puts in the person's own skin tone, as the picker does", async () => {
  const { store } = renderBox()
  act(() => store.set(emojiPrefsAtom('ada'), { skinTone: 'dark' }))
  type(':+1')
  await suggestions()

  press('Enter')

  expect(box().value).toBe(e(0x1f44d, 0x1f3ff))
})

it('suggests nothing when the emoji fail to load, and tries again at the next name', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const gone = new TypeError('Failed to fetch dynamically imported module')
  failure.mockImplementationOnce(() => {
    throw gone
  })
  renderBox()
  type(':roc')
  await waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(gone))
  expect(logged).toHaveBeenCalled()
  expect(screen.queryByRole('listbox')).toBeNull()

  type('')
  type(':roc')

  expect(await suggestions()).toHaveLength(2)
})
