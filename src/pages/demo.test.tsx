import { render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

vi.mock('@/auth/auth.atoms', async () => {
  const { atom } = await import('jotai')
  return { demoSignInAtom: atom(null, async () => ({ ok: false, error: 'down' })) }
})

const Demo = (await import('./demo')).default

it('marks its own text', async () => {
  speakTestLanguage()
  render(<Demo />, { wrapper: Provider })
  expect(screen.getByText(wide('Starting the demo…'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])

  expect(await screen.findByText(wide('Demo unavailable'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['down'])
})
