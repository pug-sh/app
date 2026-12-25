import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AuthProviderConfigSchema, AuthProviderType } from '@/api/genproto/public/auth/v1/auth_pb'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { SavedAccountRows, savedAccountKey } from './saved-account-rows'
import type { SavedAccount } from './saved-accounts'

const google = create(AuthProviderConfigSchema, {
  id: 'google',
  type: AuthProviderType.OIDC,
  displayName: 'Google',
  issuerUrl: 'https://accounts.google.com',
})
const okta = create(AuthProviderConfigSchema, {
  id: 'okta',
  type: AuthProviderType.OIDC,
  displayName: 'Okta',
  issuerUrl: 'https://acme.okta.com',
})
const accounts: SavedAccount[] = [
  { customerId: 'c1', email: 'ana@acme.com', method: 'oidc', providerId: 'google', usedAt: 6 },
  { customerId: 'c2', email: 'bo@acme.com', method: 'oidc', providerId: 'okta', usedAt: 5 },
  { customerId: 'c3', email: 'cy@acme.com', method: 'oidc', connectionId: 'conn-1', usedAt: 4 },
  { customerId: 'c4', email: 'di@acme.com', method: 'magic_link', usedAt: 3 },
  { customerId: 'c5', email: 'ed@acme.com', method: 'password', usedAt: 2 },
  { customerId: 'c6', email: 'fi@acme.com', method: 'oidc', providerId: 'removed', usedAt: 1 },
]
const renderRows = (props: Partial<Parameters<typeof SavedAccountRows>[0]> = {}) =>
  render(
    <SavedAccountRows
      accounts={accounts}
      providers={[google, okta]}
      pending={null}
      onUse={vi.fn()}
      onForget={vi.fn()}
      {...props}
    />,
  )
const rows = () => screen.getAllByRole('button', { name: /^Continue as/ })
const mark = (row: HTMLElement) =>
  row.querySelector('img')?.getAttribute('src') ??
  row
    .querySelector('svg')
    ?.getAttribute('class')
    ?.match(/lucide-[a-z-]+/)?.[0]

describe('SavedAccountRows', () => {
  it('names each row by its account and method, and marks only the first as last used', () => {
    renderRows()
    expect(rows().map(row => row.getAttribute('aria-label'))).toEqual([
      'Continue as ana@acme.com with Google, last used',
      'Continue as bo@acme.com with Okta',
      'Continue as cy@acme.com with SSO',
      'Continue as di@acme.com with an email link',
      'Continue as ed@acme.com with a password',
      'Continue as fi@acme.com',
    ])
    expect(screen.getAllByText('Last used')).toHaveLength(1)
  })

  it("draws each method's mark", () => {
    renderRows()
    expect(rows().map(mark)).toEqual([
      '/google.svg',
      'lucide-key-round',
      'lucide-key-round',
      'lucide-mail',
      'lucide-lock',
      'lucide-key-round',
    ])
  })

  it('uses a row on click, and forgets it from its own button', () => {
    const onUse = vi.fn()
    const onForget = vi.fn()
    renderRows({ onUse, onForget })
    fireEvent.click(screen.getByRole('button', { name: 'Continue as bo@acme.com with Okta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Forget bo@acme.com' }))
    expect(onUse).toHaveBeenCalledExactlyOnceWith(accounts[1])
    expect(onForget).toHaveBeenCalledExactlyOnceWith(accounts[1])
  })

  it('spins the pending row and holds every control', () => {
    renderRows({ pending: savedAccountKey(accounts[1]) })
    expect(rows()[1].querySelector('.animate-spin')).not.toBeNull()
    expect(rows()[0].querySelector('.animate-spin')).toBeNull()
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps a long address whole in its title, with the forget button beside it', () => {
    const email = 'a.very.long.address.for.someone@subsidiary.example-company.co.uk'
    renderRows({ accounts: [{ customerId: 'c7', email, method: 'password', usedAt: 1 }] })
    // happy-dom lays nothing out, so this pins the classes that do. Without the row's min-w-0 it can't shrink below
    // its address, which pushes the × off the row in Chrome; truncate's hidden overflow lets the address shrink.
    expect(screen.getByTitle(email).className).toContain('truncate')
    expect(screen.getByRole('button', { name: /^Continue as a\.very/ }).classList).toContain('min-w-0')
    expect(screen.getByRole('button', { name: `Forget ${email}` })).toBeTruthy()
  })
})

it('marks its own text', () => {
  speakTestLanguage()
  renderRows()
  expect(screen.getAllByText(wide('Last used'))).toHaveLength(1)
  // The addresses and the providers, in the buttons' names.
  const names = accounts.map(({ email }) => email)
  expect(unmarkedTexts().filter(text => !names.includes(text))).toEqual(['Google,', 'Okta'])
})
