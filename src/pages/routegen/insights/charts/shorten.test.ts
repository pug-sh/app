import { expect, it, vi } from 'vitest'
import { shorten } from './helpers'

// A px for each character, so a room is a number of them.
const widthOf = vi.fn((text: string) => text.length)

it('keeps as much of a label as has room beside the ellipsis', () => {
  expect(shorten('Sign up now', 11, widthOf)).toBe('Sign up now')
  expect(shorten('Sign up now', 10, widthOf)).toBe('Sign up n…')
  // No space before the ellipsis.
  expect(shorten('Sign up now', 9, widthOf)).toBe('Sign up…')
  expect(shorten('Sign up now', 1, widthOf)).toBe('')
})

it('never cuts through a flag', () => {
  expect(shorten('🇩🇪🇫🇷', 6, widthOf)).toBe('🇩🇪…')
  expect(shorten('🇩🇪🇫🇷', 4, widthOf)).toBe('')
})

it('measures no more of an address with a thousand letters than has room', () => {
  widthOf.mockClear()
  expect(shorten(`/checkout?id=${'1'.repeat(1000)}`, 12, widthOf)).toBe('/checkout?i…')
  expect(widthOf.mock.calls.length).toBeLessThan(20)
})
