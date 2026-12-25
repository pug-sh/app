import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { chooseLanguage } from '@/lib/languages'
import { speak } from '@/test/speak'
import { LanguageSelect } from './language-select'

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('@/lib/languages', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/languages')>()),
  chooseLanguage: vi.fn(),
}))

const choose = async (name: string) => {
  render(<LanguageSelect />)
  const trigger = screen.getByRole('combobox')
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  const option = await screen.findByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.click(option)
}

beforeEach(() => vi.mocked(chooseLanguage).mockReset().mockReturnValue(true))

it('offers each language in its own words, and hands over the one picked', async () => {
  await choose('Русский (beta)')
  expect(screen.getByRole('combobox', { name: 'Language' }).textContent).toContain('English')
  expect(chooseLanguage).toHaveBeenCalledExactlyOnceWith('ru')
  expect(toastError).not.toHaveBeenCalled()
})

it('leads back to English from another language', async () => {
  speak('ru')
  await choose('English')
  expect(screen.getByRole('combobox').textContent).toContain('Русский (beta)')
  expect(chooseLanguage).toHaveBeenCalledExactlyOnceWith('en')
})

it('says so where the browser refuses to keep it', async () => {
  vi.mocked(chooseLanguage).mockReturnValue(false)
  await choose('Русский (beta)')
  expect(toastError).toHaveBeenCalledOnce()
})
