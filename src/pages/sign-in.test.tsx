import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  type AuthProviderConfig,
  AuthProviderConfigSchema,
  AuthProviderType,
  type DiscoverSignInResponse,
  DiscoverSignInResponseSchema,
  type GetAuthConfigResponse,
  GetAuthConfigResponseSchema,
  SSORequiredSchema,
} from '@/api/genproto/public/auth/v1/auth_pb'
import type { AuthResult } from '@/auth/auth.atoms'
import type { OIDCSignInOptions } from '@/auth/oidc'
import { ssoBlockAtom } from '@/auth/sso-required'
import type { Turnstile } from '@/auth/turnstile'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const state = vi.hoisted(() => ({
  providers: null as AuthProviderConfig[] | null,
  siteKey: '',
  reloadedConfig: null as GetAuthConfigResponse | null,
  linkResult: { ok: true } as AuthResult,
  passwordResult: { ok: true } as AuthResult,
  discovery: null as DiscoverSignInResponse | null,
}))
const requestMagicLink = vi.hoisted(() => vi.fn())
const signIn = vi.hoisted(() => vi.fn())
const reloadConfig = vi.hoisted(() => vi.fn(async () => state.reloadedConfig))
const discover = vi.hoisted(() => vi.fn(async () => state.discovery))
const renderedButton = vi.hoisted(() => vi.fn())
const startOIDC = vi.hoisted(() => vi.fn(async () => {}))
const trackFeature = vi.hoisted(() => vi.fn())

vi.mock('@/auth/auth.atoms', async () => {
  const { atom } = await import('jotai')
  return {
    // A failed config fetch has no site key either.
    authConfigAtom: atom(() => state.providers && { providers: state.providers, turnstileSiteKey: state.siteKey }),
    demoEnabledAtom: atom(false),
    discoverSignInAtom: atom(null, () => discover()),
    reloadAuthConfigAtom: atom(null, () => reloadConfig()),
    requestMagicLinkAtom: atom(null, async (_get, _set, input: { email: string; turnstileToken: string }) => {
      requestMagicLink(input)
      return state.linkResult
    }),
    signInAtom: atom(null, async (_get, _set, input: { email: string; password: string; turnstileToken: string }) => {
      signIn(input)
      return state.passwordResult
    }),
  }
})

const turnstile = vi.hoisted(() => {
  const fake = {
    params: undefined as Parameters<Turnstile['render']>[1] | undefined,
    resets: 0,
    render: (_container: HTMLElement, params: Parameters<Turnstile['render']>[1]) => {
      fake.params = params
      return 'widget-1'
    },
    reset: () => {
      fake.resets++
    },
    remove: () => {
      fake.params = undefined
    },
  }
  return fake
})

vi.mock('@/auth/turnstile', () => ({ loadTurnstile: async () => turnstile }))

beforeEach(() => {
  state.siteKey = ''
  state.reloadedConfig = null
  state.passwordResult = { ok: true }
  turnstile.params = undefined
  turnstile.resets = 0
})

vi.mock('@/auth/oidc-sign-in-button', () => ({
  OIDCSignInButton: (props: {
    provider: AuthProviderConfig
    options?: OIDCSignInOptions
    disabled?: boolean
    loading?: boolean
    onError: (message: string) => void
  }) => {
    renderedButton(props)
    // Disabled when the real one is, since a disabled button can't take focus.
    return (
      <button type="button" data-testid="oidc-provider" disabled={props.disabled || props.loading}>
        {props.provider.displayName}
      </button>
    )
  },
}))

vi.mock('@/auth/oidc', async importOriginal => ({
  ...(await importOriginal<typeof import('@/auth/oidc')>()),
  startOIDCSignIn: startOIDC,
}))

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))

const SignIn = (await import('./sign-in')).default

const renderSignIn = (store = createStore()) =>
  render(
    <Provider store={store}>
      <Router hook={memoryLocation({ path: '/' }).hook}>
        <SignIn />
      </Router>
    </Provider>,
  )

const acmeRequiresSSO = create(SSORequiredSchema, {
  domain: 'acme.com',
  providers: [
    create(AuthProviderConfigSchema, {
      id: 'google',
      type: AuthProviderType.OIDC,
      displayName: 'Google',
      issuerUrl: 'https://accounts.google.com',
    }),
    // A type this build can't drive, so the SSO screen drops it as the provider list does.
    create(AuthProviderConfigSchema, { id: 'mystery', type: AuthProviderType.UNSPECIFIED, displayName: 'Mystery' }),
  ],
})

const acmeSSO = create(AuthProviderConfigSchema, {
  connectionId: 'd3uqa6s1m7j9b2c4e5f0',
  type: AuthProviderType.OIDC,
  displayName: 'Acme SSO',
  issuerUrl: 'https://acme.okta.com',
})
const google = create(AuthProviderConfigSchema, {
  id: 'google',
  type: AuthProviderType.OIDC,
  displayName: 'Google',
  issuerUrl: 'https://accounts.google.com',
})

const continueAs = async (email: string) => {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

describe('configured external provider buttons', () => {
  beforeEach(() => {
    state.providers = null
  })

  it('renders Google and every other provider through the OIDC flow', async () => {
    state.providers = [
      {
        id: 'google',
        type: AuthProviderType.OIDC,
        displayName: 'Google',
        clientId: 'google-client',
        issuerUrl: 'https://accounts.google.com',
        scopes: ['openid', 'profile', 'email'],
      } as AuthProviderConfig,
      {
        id: 'company_sso',
        type: AuthProviderType.OIDC,
        displayName: 'Company SSO',
        clientId: 'pug',
        issuerUrl: 'https://login.example.com',
        scopes: ['openid'],
      } as AuthProviderConfig,
    ]

    renderSignIn()

    expect(await screen.findAllByTestId('oidc-provider')).toHaveLength(2)
    expect(screen.getAllByTestId('oidc-provider').map(button => button.textContent)).toEqual(['Google', 'Company SSO'])
  })

  // The gate has to count the providers it will actually render, or a type this build can't drive
  // leaves an empty block under a divider dividing nothing.
  it('renders no provider block when nothing is drivable', async () => {
    state.providers = [
      {
        id: 'mystery',
        type: AuthProviderType.UNSPECIFIED,
        displayName: 'Mystery',
        clientId: 'pug',
        issuerUrl: 'https://login.example.com',
        scopes: ['openid'],
      } as AuthProviderConfig,
    ]

    renderSignIn()

    await screen.findByText('Sign in to Pug')
    expect(screen.queryByTestId('oidc-provider')).toBeNull()
    expect(screen.queryByText('or continue with email')).toBeNull()
  })

  // A failed GetAuthConfig must not take email sign-in down with it.
  it('still offers email sign-in when provider config could not be loaded', async () => {
    renderSignIn()

    await screen.findByText('Sign in to Pug')
    expect(screen.queryByTestId('oidc-provider')).toBeNull()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy()
  })
})

describe('a domain that requires SSO', () => {
  beforeEach(() => {
    state.providers = []
    state.linkResult = { ok: true }
  })

  it('offers its providers instead of sending a link', async () => {
    state.linkResult = { ok: false, error: 'acme.com accounts sign in through SSO.', ssoRequired: acmeRequiresSSO }
    renderSignIn()

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'bob@acme.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText(sentence('acme.com accounts sign in with Google'))).toBeTruthy()
    expect(screen.getByText(sentence('Passwords and email links are turned off for acme.com.'))).toBeTruthy()
    expect(screen.getAllByTestId('oidc-provider').map(button => button.textContent)).toEqual(['Google'])
    expect(screen.queryByText('Check your inbox')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeTruthy()
  })

  // The transport sets this when RefreshSession refuses a session that didn't start through SSO.
  it('says why a session ended', async () => {
    const store = createStore()
    store.set(ssoBlockAtom, { detail: acmeRequiresSSO, sessionEnded: true })
    renderSignIn(store)

    expect(
      await screen.findByText(sentence('SSO is now required for acme.com. Sign in again to continue.')),
    ).toBeTruthy()
  })

  // What had focus went with the app.
  it('takes focus to its heading when a session ends for SSO', async () => {
    const store = createStore()
    store.set(ssoBlockAtom, { detail: acmeRequiresSSO, sessionEnded: true })
    renderSignIn(store)

    const heading = await screen.findByRole('heading', { name: 'acme.com accounts sign in with Google' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })

  it('takes focus to its heading when the link is refused for SSO', async () => {
    state.linkResult = { ok: false, error: 'acme.com accounts sign in through SSO.', ssoRequired: acmeRequiresSSO }
    renderSignIn()

    await continueAs('bob@acme.com')

    const heading = await screen.findByRole('heading', { name: 'acme.com accounts sign in with Google' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })

  it('takes focus to its heading when the password is refused for SSO', async () => {
    state.passwordResult = { ok: false, error: 'acme.com accounts sign in through SSO.', ssoRequired: acmeRequiresSSO }
    renderSignIn()

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@acme.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    const heading = await screen.findByRole('heading', { name: 'acme.com accounts sign in with Google' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })
})

describe('email-first sign-in', () => {
  beforeEach(() => {
    state.providers = []
    state.linkResult = { ok: true }
    state.discovery = null
    requestMagicLink.mockReset()
    renderedButton.mockReset()
  })

  it('sends a domain with a connection to it, and keeps the link as the other way in', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()

    await continueAs('bob@acme.com')

    expect((await screen.findByTestId('oidc-provider')).textContent).toBe('Acme SSO')
    expect(renderedButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { loginHint: 'bob@acme.com', domain: 'acme.com' } }),
    )
    expect(screen.getByText(sentence('acme.com accounts sign in through SSO.'))).toBeTruthy()
    expect(requestMagicLink).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Email me a link instead' }))
    expect(await screen.findByText('Check your inbox')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'bob@acme.com', turnstileToken: '' })
  })

  // The SSO_REQUIRED refusal stays as the server's backstop, but the page needn't wait for it.
  it('goes straight to SSO when the domain requires it', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, {
      domain: 'acme.com',
      providers: [google],
      requireSso: true,
    })
    renderSignIn()

    await continueAs('bob@acme.com')

    expect((await screen.findByTestId('oidc-provider')).textContent).toBe('Google')
    expect(screen.queryByRole('button', { name: 'Email me a link instead' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign in with password' })).toBeNull()
    expect(requestMagicLink).not.toHaveBeenCalled()
  })

  // Google is listed for every domain without a provider of its own, gmail.com included.
  it('sends the link when the domain has neither', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'gmail.com', providers: [google] })
    renderSignIn()

    await continueAs('jane@gmail.com')

    expect(await screen.findByText('Check your inbox')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'jane@gmail.com', turnstileToken: '' })
  })

  it("sends the link when the server can't say", async () => {
    renderSignIn()

    await continueAs('bob@acme.com')

    expect(await screen.findByText('Check your inbox')).toBeTruthy()
  })

  it('takes focus to "Check your inbox" once the link is sent', async () => {
    renderSignIn()

    await continueAs('bob@acme.com')

    const heading = await screen.findByRole('heading', { name: 'Check your inbox' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    // happy-dom focuses any element, and a browser only one that can take focus, as a heading can with this.
    expect(heading.getAttribute('tabindex')).toBe('-1')
  })

  it("sends an address the backend takes that zod's own check refused", async () => {
    renderSignIn()

    await continueAs('bo&co@acme.com')

    expect(await screen.findByText('Check your inbox')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'bo&co@acme.com', turnstileToken: '' })
  })

  // Forgot? sends without submitting the form, so the browser's own check for type="email" never runs.
  it('refuses an address the backend would, without asking it', async () => {
    renderSignIn()

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bo@acme-.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Forgot?' }))

    expect(await screen.findByText('Invalid email address')).toBeTruthy()
    expect(requestMagicLink).not.toHaveBeenCalled()
  })

  it('drops the SSO step when the email changes', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()

    await continueAs('bob@acme.com')
    await screen.findByTestId('oidc-provider')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@globex.com' } })

    expect(screen.queryByTestId('oidc-provider')).toBeNull()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy()
  })

  // Chrome drops focus from the button the request disables. A browser that keeps it there loses it when the step
  // takes the button's place.
  it.each([
    ['dropped when the request disabled it', true],
    ['kept on it until the step replaced it', false],
  ])("takes focus to the SSO step's first button from Continue, with focus %s", async (_, dropped) => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'bob@acme.com' } })
    const continueButton = screen.getByRole('button', { name: 'Continue' })
    continueButton.focus()
    fireEvent.click(continueButton)
    if (dropped) continueButton.blur()

    const sso = await screen.findByTestId('oidc-provider')
    await waitFor(() => expect(document.activeElement).toBe(sso))
  })

  it('keeps focus in the email field when Enter there leads to the SSO step', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()

    const field = await screen.findByLabelText('Email')
    fireEvent.change(field, { target: { value: 'bob@acme.com' } })
    field.focus()
    fireEvent.submit(field.closest('form') as HTMLFormElement)

    await screen.findByTestId('oidc-provider')
    await act(async () => {})
    expect(document.activeElement).toBe(field)
  })

  it('drops the answer for an email edited while it was asked', async () => {
    let answer: (discovery: DiscoverSignInResponse) => void = () => {}
    discover.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    renderSignIn()

    await continueAs('bob@acme.com')
    await waitFor(() => expect(discover).toHaveBeenCalled())
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@globex.com' } })
    await act(async () => answer(create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [google] })))

    expect(requestMagicLink).not.toHaveBeenCalled()
    expect(screen.queryByText('Check your inbox')).toBeNull()
  })

  it("keeps a step button's error out of click autocapture once the step is gone", async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()

    await continueAs('bob@acme.com')
    await screen.findByTestId('oidc-provider')
    act(() => renderedButton.mock.lastCall?.[0].onError('Acme SSO sign-in could not be started. Try again.'))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@globex.com' } })

    const message = screen.getByText('Acme SSO sign-in could not be started. Try again.')
    expect(message.closest('[data-pug-no-capture]')).not.toBeNull()
  })
})

describe('Turnstile', () => {
  beforeEach(() => {
    state.providers = []
    state.linkResult = { ok: true }
    state.discovery = null
  })

  const signInWithPassword = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@acme.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct-horse' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  }

  it("waits for the widget's token, and spends it on one password attempt", async () => {
    state.siteKey = 'site-key'
    renderSignIn()
    await signInWithPassword()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', true))
    await waitFor(() => expect(turnstile.params).toMatchObject({ sitekey: 'site-key', appearance: 'interaction-only' }))
    expect(signIn).not.toHaveBeenCalled()

    act(() => turnstile.params?.callback?.('turnstile-token'))

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith({
        email: 'bob@acme.com',
        password: 'correct-horse',
        turnstileToken: 'turnstile-token',
      }),
    )
    expect(turnstile.resets).toBe(1)
  })

  it("sends the widget's token with the email link", async () => {
    state.siteKey = 'site-key'
    renderSignIn()
    await waitFor(() => expect(turnstile.params).toBeDefined())
    act(() => turnstile.params?.callback?.('turnstile-token'))

    await continueAs('jane@gmail.com')

    expect(await screen.findByText('Check your inbox')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'jane@gmail.com', turnstileToken: 'turnstile-token' })
  })

  it('drops the link for an email edited while waiting on the widget', async () => {
    state.siteKey = 'site-key'
    renderSignIn()
    await waitFor(() => expect(turnstile.params).toBeDefined())

    await continueAs('bob@acme.co')
    await waitFor(() => expect(discover).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@acme.com' } })
    act(() => turnstile.params?.callback?.('turnstile-token'))

    await waitFor(() => expect(turnstile.resets).toBe(1))
    expect(requestMagicLink).not.toHaveBeenCalled()
  })

  it('fetches the config again when refused on a page that had no site key, then sends a token', async () => {
    state.linkResult = { ok: false, error: 'Verification failed. Try again.', turnstile: 'failed' }
    state.reloadedConfig = create(GetAuthConfigResponseSchema, { turnstileSiteKey: 'site-key' })
    renderSignIn()

    await continueAs('jane@gmail.com')

    expect(await screen.findByText('Verification failed. Try again.')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'jane@gmail.com', turnstileToken: '' })
    await waitFor(() => expect(turnstile.params?.sitekey).toBe('site-key'))

    state.linkResult = { ok: true }
    act(() => turnstile.params?.callback?.('turnstile-token'))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('Check your inbox')).toBeTruthy()
    expect(requestMagicLink).toHaveBeenLastCalledWith({ email: 'jane@gmail.com', turnstileToken: 'turnstile-token' })
  })

  it('fetches the config again when a password is refused', async () => {
    state.passwordResult = { ok: false, error: 'Verification failed. Try again.', turnstile: 'failed' }
    state.reloadedConfig = create(GetAuthConfigResponseSchema, { turnstileSiteKey: 'site-key' })
    renderSignIn()

    await signInWithPassword()

    expect(await screen.findByText('Verification failed. Try again.')).toBeTruthy()
    await waitFor(() => expect(turnstile.params?.sitekey).toBe('site-key'))
  })

  it('picks up a site key rotated since the page loaded', async () => {
    state.siteKey = 'old-key'
    state.linkResult = { ok: false, error: 'Verification failed. Try again.', turnstile: 'failed' }
    state.reloadedConfig = create(GetAuthConfigResponseSchema, { turnstileSiteKey: 'new-key' })
    renderSignIn()
    await waitFor(() => expect(turnstile.params).toBeDefined())
    act(() => turnstile.params?.callback?.('turnstile-token'))

    await continueAs('jane@gmail.com')

    expect(await screen.findByText('Verification failed. Try again.')).toBeTruthy()
    await waitFor(() => expect(turnstile.params?.sitekey).toBe('new-key'))
  })

  it('points to provider sign-in when verification is unavailable', async () => {
    state.providers = [google]
    state.linkResult = {
      ok: false,
      error: 'Verification is unavailable right now. Try again in a few minutes.',
      turnstile: 'unavailable',
    }
    renderSignIn()

    await continueAs('jane@gmail.com')

    expect(
      await screen.findByText(
        'Verification is unavailable right now. Try again in a few minutes. You can still continue with Google.',
      ),
    ).toBeTruthy()
  })

  it("points to the SSO step's own providers when verification is unavailable", async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    state.linkResult = {
      ok: false,
      error: 'Verification is unavailable right now. Try again in a few minutes.',
      turnstile: 'unavailable',
    }
    renderSignIn()

    await continueAs('bob@acme.com')
    fireEvent.click(await screen.findByRole('button', { name: 'Email me a link instead' }))

    expect(
      await screen.findByText(
        'Verification is unavailable right now. Try again in a few minutes. You can still continue with Acme SSO.',
      ),
    ).toBeTruthy()
  })

  it.each([
    ['an email link', () => continueAs('jane@gmail.com'), requestMagicLink],
    ['a password', signInWithPassword, signIn],
  ])('sends nothing while the widget keeps failing, for %s', async (_, submit, send) => {
    state.siteKey = 'site-key'
    state.providers = [google]
    renderSignIn()
    await waitFor(() => expect(turnstile.params).toBeDefined())
    act(() => turnstile.params?.['error-callback']?.('600010'))

    await submit()
    await waitFor(() => expect(turnstile.resets).toBe(1))
    act(() => turnstile.params?.['error-callback']?.('600010'))

    expect(
      await screen.findByText(
        "Verification didn't complete. Try again, or reload the page. You can still continue with Google.",
      ),
    ).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('saved accounts', () => {
  const ana = { customerId: 'c1', email: 'ana@acme.com', method: 'oidc', providerId: 'google', usedAt: 5 }
  const bo = { customerId: 'c2', email: 'bo@acme.com', method: 'magic_link', usedAt: 4 }
  const cy = { customerId: 'c3', email: 'cy@acme.com', method: 'oidc', connectionId: acmeSSO.connectionId, usedAt: 3 }
  const ed = { customerId: 'c5', email: 'ed@acme.com', method: 'password', usedAt: 1 }
  const save = (...accounts: object[]) => localStorage.setItem('pug:saved-accounts', JSON.stringify(accounts))
  const row = (email: string) => screen.findByRole('button', { name: new RegExp(`^Continue as ${email}`) })
  const emailField = () => screen.getByLabelText('Email') as HTMLInputElement

  beforeEach(() => {
    state.providers = [google]
    state.discovery = null
    state.linkResult = { ok: true }
    startOIDC.mockReset()
    requestMagicLink.mockReset()
    discover.mockClear()
    trackFeature.mockReset()
  })

  it('shows the form when nothing is saved', () => {
    renderSignIn()
    expect(emailField()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sign in with another account' })).toBeNull()
  })

  it('leads with saved accounts, outside click capture', async () => {
    save(ana, bo)
    renderSignIn()
    expect((await row('ana@acme.com')).closest('[data-pug-no-capture]')).not.toBeNull()
    expect(screen.queryByLabelText('Email')).toBeNull()
  })

  it('takes a provider row straight to its provider, with the address as the hint', async () => {
    save(ana)
    renderSignIn()
    fireEvent.click(await row('ana@acme.com'))
    await waitFor(() => expect(startOIDC).toHaveBeenCalledWith(google, { loginHint: 'ana@acme.com' }))
    expect(trackFeature).toHaveBeenCalledWith({
      featureId: 'saved_account_sign_in',
      featureName: 'Sign in with a saved account',
    })
  })

  it("says so when a provider row can't start, and frees the row", async () => {
    startOIDC.mockRejectedValueOnce(new Error('metadata fetch failed'))
    save(ana)
    renderSignIn()
    fireEvent.click(await row('ana@acme.com'))
    await screen.findByText('Google sign-in could not be started. Try again.')
    expect(((await row('ana@acme.com')) as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([
    [
      'removed',
      () => {
        state.providers = []
      },
    ],
    [
      'not loaded',
      () => {
        state.providers = null
      },
    ],
  ])('opens the form with the address when its provider is %s', async (_why, arrange) => {
    arrange()
    save(ana)
    renderSignIn()
    fireEvent.click(await row('ana@acme.com'))
    expect(((await screen.findByLabelText('Email')) as HTMLInputElement).value).toBe('ana@acme.com')
    expect(startOIDC).not.toHaveBeenCalled()
    expect(discover).not.toHaveBeenCalled()
    expect(requestMagicLink).not.toHaveBeenCalled()
  })

  it('takes an SSO row to its connection', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    save(cy)
    renderSignIn()
    fireEvent.click(await row('cy@acme.com'))
    await waitFor(() =>
      expect(startOIDC).toHaveBeenCalledWith(acmeSSO, { loginHint: 'cy@acme.com', domain: 'acme.com' }),
    )
  })

  it('sends the link for an SSO row whose connection is gone', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [] })
    save(cy)
    renderSignIn()
    fireEvent.click(await row('cy@acme.com'))
    await screen.findByText('Check your inbox')
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'cy@acme.com', turnstileToken: '' })
  })

  it('waits for verification, then sends one link from an email-link row', async () => {
    state.siteKey = 'site-key'
    save(bo)
    renderSignIn()
    await waitFor(() => expect(turnstile.params).toBeDefined())
    fireEvent.click(await row('bo@acme.com'))
    await waitFor(() => expect(discover).toHaveBeenCalled())
    expect(requestMagicLink).not.toHaveBeenCalled()
    act(() => turnstile.params?.callback?.('turnstile-token'))
    await screen.findByText('Check your inbox')
    expect(requestMagicLink).toHaveBeenCalledExactlyOnceWith({
      email: 'bo@acme.com',
      turnstileToken: 'turnstile-token',
    })
  })

  it('shows the SSO step for an email-link row whose domain has a connection, and goes back', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))
    await screen.findByText(sentence('acme.com accounts sign in through SSO.'))
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    await row('bo@acme.com')
    expect(screen.queryByText(sentence('acme.com accounts sign in through SSO.'))).toBeNull()
    // The step shows for the address it was found for, so typing that address back in would bring it back
    // unless going back cleared it.
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with another account' }))
    fireEvent.change(emailField(), { target: { value: 'bo@acme.com' } })
    expect(screen.queryByText(sentence('acme.com accounts sign in through SSO.'))).toBeNull()
  })

  // The backend refuses these too: its rule takes ASCII only.
  it.each([
    ['an email-link', { customerId: 'c8', email: 'bö@acme.com', method: 'magic_link', usedAt: 2 }],
    [
      'an SSO',
      { customerId: 'c9', email: 'cÿ@acme.com', method: 'oidc', connectionId: acmeSSO.connectionId, usedAt: 2 },
    ],
  ])("opens the form on the check's error for %s row whose address the form refuses", async (_kind, account) => {
    save(account)
    renderSignIn()
    fireEvent.click(await row(account.email))
    expect(((await screen.findByLabelText('Email')) as HTMLInputElement).value).toBe(account.email)
    expect(screen.getByText('Invalid email address')).toBeTruthy()
    expect(discover).not.toHaveBeenCalled()
    expect(requestMagicLink).not.toHaveBeenCalled()
  })

  it("sends the link for an email-link row whose address zod's own check refused", async () => {
    save({ customerId: 'c8', email: 'bo&co@acme.com', method: 'magic_link', usedAt: 2 })
    renderSignIn()
    fireEvent.click(await row('bo&co@acme.com'))
    await screen.findByText('Check your inbox')
    expect(requestMagicLink).toHaveBeenCalledWith({ email: 'bo&co@acme.com', turnstileToken: '' })
  })

  it('opens the password form with the address filled and the cursor in the password field', async () => {
    save(ed)
    renderSignIn()
    fireEvent.click(await row('ed@acme.com'))
    const password = await screen.findByLabelText('Password')
    expect(emailField().value).toBe('ed@acme.com')
    await waitFor(() => expect(document.activeElement).toBe(password))
  })

  it('forgets an account, and shows the form when the last one goes', async () => {
    save(ana, bo)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Forget ana@acme.com' }))
    expect((await row('bo@acme.com')).getAttribute('aria-label')).toBe(
      'Continue as bo@acme.com with an email link, last used',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Forget bo@acme.com' }))
    await screen.findByLabelText('Email')
  })

  it('hands focus to the next row when one is forgotten, and to the email field when the last one goes', async () => {
    save(ana, bo, ed)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Forget bo@acme.com' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Continue as ed@/ })))
    fireEvent.click(screen.getByRole('button', { name: 'Forget ed@acme.com' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Continue as ana@/ })))
    fireEvent.click(screen.getByRole('button', { name: 'Forget ana@acme.com' }))
    await waitFor(() => expect(document.activeElement).toBe(emailField()))
  })

  it('switches between the saved accounts and the form', async () => {
    save(ana)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
    expect(emailField()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    await row('ana@acme.com')
  })

  it('takes focus to the email field on the way to the form, and to the first row on the way back', async () => {
    save(ana, bo)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
    await waitFor(() => expect(document.activeElement).toBe(emailField()))
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Continue as ana@/ })))
  })

  it.each([
    [
      'provider is gone',
      ana,
      () => {
        state.providers = []
      },
    ],
    ['address the form refuses', { customerId: 'c8', email: 'bö@acme.com', method: 'magic_link', usedAt: 2 }, () => {}],
  ])('puts the cursor in the email field when a row whose %s opens the form', async (_why, account, arrange) => {
    arrange()
    save(account)
    renderSignIn()
    fireEvent.click(await row(account.email))
    await waitFor(() => expect(document.activeElement).toBe(emailField()))
  })

  it("takes focus to the SSO step's first button when a row's domain signs in through SSO", async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))

    const sso = await screen.findByRole('button', { name: 'Acme SSO' })
    await waitFor(() => expect(document.activeElement).toBe(sso))
  })

  it('starts another account on an empty form, whatever a row filled in', async () => {
    save(ed)
    renderSignIn()
    fireEvent.click(await row('ed@acme.com'))
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
    expect(emailField().value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    expect(((await screen.findByLabelText('Password')) as HTMLInputElement).value).toBe('')
  })

  it("comes back to the saved accounts without the form's error, and leaves the form on email links", async () => {
    state.passwordResult = { ok: false, error: 'Incorrect email or password.' }
    save(ana)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    fireEvent.change(emailField(), { target: { value: 'ed@acme.com' } })
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByText('Incorrect email or password.')
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    await row('ana@acme.com')
    expect(screen.queryByText('Incorrect email or password.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with another account' }))
    expect(screen.queryByLabelText('Password')).toBeNull()
  })

  it('holds "Sign in with another account" while a row is signing in', async () => {
    let answer = (_discovery: DiscoverSignInResponse | null) => {}
    discover.mockImplementationOnce(
      () =>
        new Promise<DiscoverSignInResponse | null>(resolve => {
          answer = resolve
        }),
    )
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))
    const another = screen.getByRole('button', { name: 'Sign in with another account' }) as HTMLButtonElement
    await waitFor(() => expect(another.disabled).toBe(true))
    await act(async () => answer(null))
    await screen.findByText('Check your inbox')
  })

  it('starts another account without the error a row left', async () => {
    startOIDC.mockRejectedValueOnce(new Error('metadata fetch failed'))
    save(ana)
    renderSignIn()
    fireEvent.click(await row('ana@acme.com'))
    await screen.findByText('Google sign-in could not be started. Try again.')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with another account' }))
    expect(emailField()).toBeTruthy()
    expect(screen.queryByText('Google sign-in could not be started. Try again.')).toBeNull()
  })

  it('leaves nothing of a forgotten account in the form', async () => {
    save(ana, ed)
    renderSignIn()
    fireEvent.click(await row('ed@acme.com'))
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Forget ana@acme.com' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Forget ed@acme.com' }))
    expect(((await screen.findByLabelText('Email')) as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    expect(((await screen.findByLabelText('Password')) as HTMLInputElement).value).toBe('')
  })

  it("forgets a row's error with the row", async () => {
    state.linkResult = { ok: false, error: 'Too many requests.' }
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))
    await screen.findByText('Too many requests.')
    fireEvent.click(screen.getByRole('button', { name: 'Forget bo@acme.com' }))
    expect(((await screen.findByLabelText('Email')) as HTMLInputElement).value).toBe('')
    expect(screen.queryByText('Too many requests.')).toBeNull()
  })

  it('opens a password row on an empty password, not one typed for another address', async () => {
    save(ed)
    renderSignIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with another account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    fireEvent.change(emailField(), { target: { value: 'me@typed.com' } })
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'hunter22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use a saved account' }))
    fireEvent.click(await row('ed@acme.com'))
    expect(((await screen.findByLabelText('Password')) as HTMLInputElement).value).toBe('')
    expect(emailField().value).toBe('ed@acme.com')
  })

  it('clears the error a row left when a row is clicked again', async () => {
    startOIDC.mockRejectedValueOnce(new Error('metadata fetch failed'))
    save(ana)
    renderSignIn()
    fireEvent.click(await row('ana@acme.com'))
    await screen.findByText('Google sign-in could not be started. Try again.')
    fireEvent.click(await row('ana@acme.com'))
    expect(screen.queryByText('Google sign-in could not be started. Try again.')).toBeNull()
  })

  it('takes focus to the inbox from a row, and to the email field when asked for another address', async () => {
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))
    const heading = await screen.findByRole('heading', { name: 'Check your inbox' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    await waitFor(() => expect(document.activeElement).toBe(emailField()))
  })

  it('takes focus to the SSO-required screen from a row, and to the email field when asked for another address', async () => {
    state.linkResult = { ok: false, error: 'acme.com accounts sign in through SSO.', ssoRequired: acmeRequiresSSO }
    save(bo)
    renderSignIn()
    fireEvent.click(await row('bo@acme.com'))
    const heading = await screen.findByRole('heading', { name: 'acme.com accounts sign in with Google' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    await waitFor(() => expect(document.activeElement).toBe(emailField()))
  })
})

describe('in another language', () => {
  const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: wide(name) }))
  const signInAs = async (email: string) => {
    fireEvent.change(await screen.findByLabelText(wide('Email')), { target: { value: email } })
    await press('Continue')
  }

  beforeEach(() => {
    state.providers = null
    state.discovery = null
    state.linkResult = { ok: true }
    speakTestLanguage()
  })

  it('marks its own text on the form', async () => {
    state.providers = [google]
    renderSignIn()
    await press('Continue')
    expect(await screen.findByText(wide('Email is required'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Google'])

    await press('Sign in with password')
    await press('Sign in')
    expect(await screen.findByText(wide('Password is required'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Google'])
  })

  it('marks its own text once a link is on its way', async () => {
    renderSignIn()
    await signInAs('bo@acme.com')
    expect(await screen.findByText(wide('Check your inbox'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('marks its own text for an address with SSO', async () => {
    state.discovery = create(DiscoverSignInResponseSchema, { domain: 'acme.com', providers: [acmeSSO] })
    renderSignIn()
    await signInAs('bo@acme.com')
    expect(await screen.findByRole('button', { name: wide('Email me a link instead') })).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Acme SSO'])
  })

  it.each([true, false])('marks its own text where a domain requires SSO, session ended: %s', sessionEnded => {
    const store = createStore()
    store.set(ssoBlockAtom, { detail: acmeRequiresSSO, sessionEnded })
    renderSignIn(store)
    expect(screen.getByRole('button', { name: wide('Use a different email') })).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Google'])
  })

  it('names the other ways in when verification is unavailable', async () => {
    state.providers = [google, acmeSSO]
    state.linkResult = { ok: false, error: 'down.', turnstile: 'unavailable' }
    renderSignIn()
    await signInAs('bo@acme.com')
    expect(await screen.findByText(/Google.*Acme SSO/)).toBeTruthy()
    expect(screen.queryByText(/ or /)).toBeNull()
  })
})
