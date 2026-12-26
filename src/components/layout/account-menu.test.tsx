import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { describe, expect, it, vi } from 'vitest'
import { LANGUAGES, type Language } from '@/lib/languages'
import { twemojiFlagSrc } from '@/lib/twemoji'
import { jwtFor } from '@/test/jwt'
import { speak } from '@/test/speak'

const { getMe, chooseLanguage, toastError } = vi.hoisted(() => ({
  getMe: vi.fn(),
  chooseLanguage: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('@/lib/languages', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/languages')>()),
  chooseLanguage,
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { customersRPCAtom: atom({ getMe }) }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { SidebarProvider } = await import('@/components/ui/sidebar')
const { AccountMenu } = await import('./account-menu')
const { jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')

const me = { customerId: 'cust-1', email: 'me@example.com', emailVerified: true }

const mount = () => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  render(
    <Provider store={store}>
      <SidebarProvider>
        <AccountMenu />
      </SidebarProvider>
    </Provider>,
  )
}

describe('the account menu', () => {
  // The trigger sits outside <main>, so only its own marker keeps the address out of click capture.
  it('shows the signed-in address, kept out of autocapture', async () => {
    getMe.mockResolvedValue(me)
    mount()

    const trigger = await screen.findByRole('button', { name: 'Account, me@example.com' })
    expect(trigger.textContent).toContain('me@example.com')
    expect(trigger.closest('[data-pug-no-capture]')).not.toBeNull()
    expect(getMe).toHaveBeenCalledTimes(1)
  })

  it('reads Account only once the address could not be had, and asks again when the menu opens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getMe.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(me)
    mount()
    expect(screen.queryByText('Account')).toBeNull()

    await screen.findByText('Account')
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))

    expect(await screen.findByRole('button', { name: 'Account, me@example.com' })).toBeTruthy()
    expect(getMe).toHaveBeenCalledTimes(2)
  })

  it.each<[Language, string[], Language, string, string]>([
    ['en', ['Español', 'Português (Brasil)', 'Русский', '简体中文'], 'zh', 'CN', 'Sign out'],
    ['es', ['English', 'Português (Brasil)', 'Русский', '简体中文'], 'pt', 'BR', 'Cerrar sesión'],
    ['pt', ['English', 'Español', 'Русский', '简体中文'], 'ru', 'RU', 'Sair'],
    ['ru', ['English', 'Español', 'Português (Brasil)', '简体中文'], 'en', 'GB', 'Выйти'],
    ['zh', ['English', 'Español', 'Português (Brasil)', 'Русский'], 'es', 'ES', '退出登录'],
  ])('offers the other languages to a page in %s, in their own words', async (current, names, other, flag, signOut) => {
    const name = LANGUAGES[other]
    getMe.mockResolvedValue(me)
    chooseLanguage.mockReset().mockReturnValueOnce(true).mockReturnValueOnce(false)
    speak(current)
    mount()
    const open = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /me@example\.com/ }))
      return screen.findByRole('menuitem', { name })
    }

    const item = await open()
    const items = screen.getAllByRole('menuitem').map(({ textContent }) => textContent)
    expect(items.slice(-5)).toEqual([...names, signOut])
    expect(item.querySelector('img')?.getAttribute('src')).toBe(twemojiFlagSrc(flag))
    fireEvent.click(item)
    expect(chooseLanguage).toHaveBeenCalledExactlyOnceWith(other)
    expect(toastError).not.toHaveBeenCalled()

    // The browser refuses to keep it.
    fireEvent.click(await open())
    expect(toastError).toHaveBeenCalledOnce()
  })
})
