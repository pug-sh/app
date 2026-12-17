import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { EmojiButton } from './emoji-button'

const { resolvePugEmojiData, reportError } = vi.hoisted(() => ({ resolvePugEmojiData: vi.fn(), reportError: vi.fn() }))
vi.mock('./emoji-data', async importOriginal => ({
  ...(await importOriginal<typeof import('./emoji-data')>()),
  resolvePugEmojiData,
}))
vi.mock('@/analytics/sentry', () => ({ reportError }))

// A chunk is gone from the server once the next release is out, while a tab opened before it stays open.
it('says so when the emoji fail to load, and tries again once reopened', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const gone = new TypeError('Failed to fetch dynamically imported module')
  resolvePugEmojiData.mockRejectedValueOnce(gone)
  resolvePugEmojiData.mockResolvedValue({ locale: 'en', emojis: [], categories: [], skinTones: {} })
  render(<EmojiButton value={String.fromCodePoint(0x1f680)} category={Category.RELEASE} onSelect={() => {}} />)
  const button = screen.getByRole('button', { name: /^Emoji/ })

  fireEvent.click(button)
  expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load the emoji.")
  expect(logged).toHaveBeenCalled()
  expect(reportError).toHaveBeenCalledExactlyOnceWith(gone)

  fireEvent.click(button)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  fireEvent.click(button)
  expect(await screen.findByRole('textbox', { name: 'Search emoji' })).toBeTruthy()
})
