import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, getDefaultStore, Provider } from 'jotai'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AuthProviderConfigSchema,
  AuthProviderType,
  DescribeMagicLinkResponseSchema,
  type MagicLinkInvitationSchema,
  SSORequiredSchema,
} from '@/api/genproto/public/auth/v1/auth_pb'
import { jwtFor } from '@/test/jwt'
import { named, sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const rpc = vi.hoisted(() => ({
  requestMagicLink: vi.fn(),
  describeMagicLink: vi.fn(),
  completeMagicLink: vi.fn(),
  getMe: vi.fn(),
  list: vi.fn(),
}))
const startOIDCSignIn = vi.hoisted(() => vi.fn())

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { requestMagicLink, describeMagicLink, completeMagicLink, getMe, list } = rpc
  return {
    authRPCAtom: atom({ requestMagicLink, describeMagicLink, completeMagicLink }),
    // With a promise of its own, as the client has: a mock listens to the one it returns, so nobody else would have to.
    customersRPCAtom: atom({ getMe: async (...args: unknown[]) => await getMe(...args) }),
    orgsRPCAtom: atom({ list }),
  }
})

vi.mock('@/analytics/pug', () => ({ trackEvent: vi.fn(), trackFeature: vi.fn() }))

vi.mock('@/auth/oidc', async importOriginal => ({
  ...(await importOriginal<typeof import('@/auth/oidc')>()),
  startOIDCSignIn,
}))

const MagicLink = (await import('./magic-link')).default
const { requestMagicLinkAtom } = await import('@/auth/auth.atoms')
const { clearSession, JWT_KEY, jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')

const YOU = 'you@example.com'
const OTHER = 'other@example.net'
const NINA = { inviterDisplayName: 'Nina Berg', inviterEmail: 'nina@example.com' }

const signInLink = (email: string) => create(DescribeMagicLinkResponseSchema, { email })
const invite = (email: string, invitation: MessageInitShape<typeof MagicLinkInvitationSchema> = NINA) =>
  create(DescribeMagicLinkResponseSchema, {
    email,
    invitation: { orgId: 'org-new', orgDisplayName: 'Acme', ...invitation },
  })
const orgs = (...names: string[]) => ({
  orgs: names.map((displayName, i) => create(OrgSchema, { id: `org-${i}`, displayName })),
})

const signedInAs = (email: string, store = createStore()) => {
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  rpc.getMe.mockResolvedValue({ customerId: 'cust-1', email, emailVerified: true })
  return store
}

const open = (store = createStore(), search = '?token=link-token') => {
  window.history.replaceState(null, '', `/magic-link${search}`)
  const { hook, history } = memoryLocation({ path: '/magic-link', record: true })
  render(
    <StrictMode>
      <Provider store={store}>
        <Router hook={hook}>
          <MagicLink />
        </Router>
      </Provider>
    </StrictMode>,
  )
  return history
}

const title = (text: string) => screen.findByText(sentence(text))
const line = (text: string) => screen.queryByText(sentence(text))
const buttons = () => screen.getAllByRole('button').map(button => button.textContent)

// A button that uses the link is off for the question's first second.
const press = async (name: string) => {
  const button = await screen.findByRole('button', { name: named(name) })
  for (let i = 0; i < 20 && button.hasAttribute('disabled'); i++) await act(() => vi.advanceTimersByTimeAsync(100))
  await act(async () => fireEvent.click(button))
}

const expectUsed = () =>
  expect(rpc.completeMagicLink).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ token: 'link-token' }))

const signsInAtOnce = async (history: string[]) => {
  await waitFor(() => expect(history).toEqual(['/overview']))
  expectUsed()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
  localStorage.clear()
  for (const call of Object.values(rpc)) call.mockReset()
  startOIDCSignIn.mockReset()
  rpc.requestMagicLink.mockResolvedValue({})
  rpc.completeMagicLink.mockResolvedValue({ token: jwtFor('cust-2'), refreshToken: 'refresh-2', joinedOrgIds: [] })
  rpc.getMe.mockResolvedValue({ customerId: 'cust-2', email: OTHER, emailVerified: true })
  rpc.list.mockResolvedValue(orgs())
})

afterEach(() => vi.useRealTimers())

describe('a sign-in link', () => {
  const ask = (email: string, store = createStore()) => store.set(requestMagicLinkAtom, { email, turnstileToken: '' })

  it('signs in at once, and only once, in the browser that asked for it', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(YOU))
    await ask('You@Example.com')

    await signsInAtOnce(open())
    cleanup()
    localStorage.removeItem(JWT_KEY)
    open()

    expect(await title(`Sign in as ${YOU}?`)).toBeTruthy()
  })

  it('signs in at once in the browser that asked for it, whoever is signed in there', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const store = signedInAs(YOU)
    await ask(OTHER, store)

    await signsInAtOnce(open(store))
  })

  it('signs in at once for the account that is signed in', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink('You@example.com'))

    await signsInAtOnce(open(signedInAs(YOU)))
  })

  it('asks somebody who is signed out', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open()

    // The canvas is outside <main>'s capture marker.
    expect((await title(`Sign in as ${OTHER}?`)).closest('[data-pug-no-capture]')).not.toBeNull()
    expect(line("If someone else sent you this link, you'd be working in their account.")).toBeTruthy()
    expect(buttons()).toEqual(['Sign in', 'Back to sign in'])
    expect(rpc.getMe).not.toHaveBeenCalled()
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()

    await press('Sign in')
    await signsInAtOnce(history)
  })

  it('goes back to sign in without using the link', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open()

    await press('Back to sign in')

    expect(history.at(-1)).toBe('/')
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  it('offers somebody signed in with another address to stay, first', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open(signedInAs(YOU))

    expect(await title(`Sign in as ${OTHER}?`)).toBeTruthy()
    expect(
      line(`You're signed in as ${YOU}. If someone else sent you this link, you'd be working in their account.`),
    ).toBeTruthy()
    expect(buttons()).toEqual([`Stay signed in as ${YOU}`, `Sign in as ${OTHER}`])

    await press(`Stay signed in as ${YOU}`)

    // In place of the question, so that Back doesn't lead to it.
    expect(history).toEqual(['/overview'])
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  it('switches the account once that is what was pressed', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open(signedInAs(YOU))

    await press(`Sign in as ${OTHER}`)

    await signsInAtOnce(history)
  })

  it.each([
    ['for another address', () => ask('somebody@example.com')],
    [
      'too long ago for it to be this one',
      async () => {
        await ask(OTHER)
        vi.setSystemTime(Date.now() + 15 * 60_000)
      },
    ],
    [
      'and refused',
      async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        rpc.requestMagicLink.mockRejectedValue(new ConnectError('no', Code.Internal))
        await ask(OTHER)
      },
    ],
  ])('asks when one was asked for here %s', async (_, asked) => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    await asked()
    open()

    expect(await title(`Sign in as ${OTHER}?`)).toBeTruthy()
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })
})

describe('an invite', () => {
  it('welcomes somebody who is signed out, and says who asks them in', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    // Asking for a sign-in link doesn't answer for an invite.
    await createStore().set(requestMagicLinkAtom, { email: YOU, turnstileToken: '' })
    const history = open()

    expect(await title('Join Acme on Pug')).toBeTruthy()
    expect(line('Nina Berg (nina@example.com) invited you.')).toBeTruthy()
    expect(line(`You'll sign in as ${YOU}.`)).toBeTruthy()
    expect(buttons()).toEqual(['Join'])
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()

    await press('Join')
    await signsInAtOnce(history)
  })

  it('names the organizations that the account is in', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    rpc.list.mockResolvedValue(orgs('Acme', 'Globex', 'Globex'))
    const history = open(signedInAs(YOU))

    expect(await title('Join Acme?')).toBeTruthy()
    expect(line('Nina Berg (nina@example.com) invited you.')).toBeTruthy()
    expect(line("You're already in Acme and Globex. This is a different organization.")).toBeTruthy()
    expect(line(`Signed in as ${YOU}.`)).toBeTruthy()
    expect(buttons()).toEqual(['Join', 'Not now'])

    await press('Not now')
    expect(history).toEqual(['/overview'])
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  it.each([
    [6, 'ACME, One, Two, Three, Four, and 1 other'],
    [8, 'ACME, One, Two, Three, Four, and 3 others'],
  ])('names five of %s, the one that is called the same among them', async (count, list) => {
    const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].slice(0, count - 1)
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    rpc.list.mockResolvedValue(orgs(...names, 'ACME'))
    open(signedInAs(YOU))

    expect(await title(`You're already in ${list}. This is a different organization.`)).toBeTruthy()
  })

  it('has no organization to name for an account that is in none', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    open(signedInAs(YOU))

    await title('Join Acme?')
    expect(screen.queryByText(/already in/)).toBeNull()
    await press('Join')
    expectUsed()
  })

  it('goes through where the account is in that organization already', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(YOU, { orgId: 'org-1', orgDisplayName: 'Acme' }))
    rpc.list.mockResolvedValue(orgs('Acme', 'Acme'))

    await signsInAtOnce(open(signedInAs(YOU)))
  })

  it('offers somebody signed in with another address to stay, first', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(OTHER))
    const history = open(signedInAs(YOU))

    expect(await title('Join Acme?')).toBeTruthy()
    expect(line(`Nina Berg (nina@example.com) invited ${OTHER}.`)).toBeTruthy()
    expect(line(`You're signed in as ${YOU}.`)).toBeTruthy()
    expect(buttons()).toEqual([`Stay signed in as ${YOU}`, `Join as ${OTHER}`])

    await press(`Join as ${OTHER}`)
    await signsInAtOnce(history)
  })

  it.each([
    [undefined, YOU, 'nina@example.com invited you.'],
    [YOU, YOU, 'nina@example.com invited you.'],
    [YOU, OTHER, `nina@example.com invited ${OTHER}.`],
  ])('names a sender without a name by their address, for %s with a link for %s', async (account, email, text) => {
    rpc.describeMagicLink.mockResolvedValue(invite(email, { inviterEmail: 'nina@example.com' }))
    open(account ? signedInAs(account) : undefined)

    expect(await title(text)).toBeTruthy()
  })

  it.each([
    [undefined, YOU],
    [YOU, YOU],
    [YOU, OTHER],
  ])("says that Pug can't tell who sent it, for %s with a link for %s", async (account, email) => {
    rpc.describeMagicLink.mockResolvedValue(invite(email, {}))
    open(account ? signedInAs(account) : undefined)

    expect(await title("Pug can't tell who sent this invite.")).toBeTruthy()
  })

  // A name comes as it was typed.
  it("keeps a name's line breaks and direction marks out of the sentence, and its letters to themselves", async () => {
    const turned = String.fromCodePoint(0x202e)
    rpc.describeMagicLink.mockResolvedValue(
      invite(YOU, { ...NINA, orgDisplayName: `Ac${turned}me\n`, inviterDisplayName: `Nina\r\nBerg${turned}` }),
    )
    rpc.list.mockResolvedValue(orgs(`${turned}Globex`))
    open(signedInAs(YOU))

    expect(await title('Join Acme?')).toBeTruthy()
    expect(line('Nina Berg (nina@example.com) invited you.')).toBeTruthy()
    expect(line("You're already in Globex. This is a different organization.")).toBeTruthy()
    for (const name of ['Nina Berg', 'nina@example.com', 'Globex']) expect(screen.getByText(name).tagName).toBe('BDI')
  })
})

describe('a link the page knows nothing about', () => {
  it.each([undefined, YOU])('signs in as before on a server that is older than the question, for %s', async account => {
    rpc.describeMagicLink.mockRejectedValue(new ConnectError('HTTP 404', Code.Unimplemented))

    await signsInAtOnce(open(account ? signedInAs(account) : undefined))
  })

  it.each([
    ['is still loading', () => new Promise(() => {})],
    ['fails to load', () => Promise.reject(new ConnectError('down', Code.Unavailable))],
  ])('says that a used or invented one is no good, even while the account %s', async (_, getMe) => {
    rpc.describeMagicLink.mockRejectedValue(new ConnectError('invalid token', Code.InvalidArgument))
    const store = signedInAs(YOU)
    rpc.getMe.mockImplementation(getMe)
    open(store)

    expect(await title("Couldn't sign you in")).toBeTruthy()
    expect(line('This link is invalid or has expired. Request a new one.')).toBeTruthy()
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  // An answer that doesn't come is no reason to skip the question, whichever of the three it is.
  it.each([
    ['link', rpc.describeMagicLink, Code.Unavailable],
    ['account', rpc.getMe, Code.Unavailable],
    ['account, which only looks like an older server,', rpc.getMe, Code.Unimplemented],
    ['organizations', rpc.list, Code.Unavailable],
  ])('offers another try when the answer about the %s fails', async (_, call, code) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = signedInAs(YOU)
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    const answer = call.getMockImplementation()
    call.mockRejectedValue(new ConnectError('down', code))
    const history = open(store)

    expect(await title("Couldn't sign you in")).toBeTruthy()
    expect(line('Something went wrong. Try again.')).toBeTruthy()
    if (answer) call.mockImplementation(answer)
    await press('Try again')

    expect(await title('Join Acme?')).toBeTruthy()
    expect(history).toEqual(['/magic-link'])
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  it('gives each of the three ten seconds, since the page is empty until then', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite(YOU))
    open(signedInAs(YOU))
    await title('Join Acme?')

    for (const call of [rpc.describeMagicLink, rpc.getMe, rpc.list]) {
      expect(call).toHaveBeenLastCalledWith(expect.anything(), { timeoutMs: 10_000 })
    }
  })

  it('says so when the token is missing', () => {
    open(undefined, '')

    expect(line('Invalid link')).toBeTruthy()
    expect(rpc.describeMagicLink).not.toHaveBeenCalled()
  })

  it('does nothing inside a frame', () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    open()

    expect(line('Open this in its own tab')).toBeTruthy()
    expect(rpc.describeMagicLink).not.toHaveBeenCalled()
  })
})

describe('the question', () => {
  it('ignores a press that comes as it appears', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open()

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()

    await press('Sign in')
    await signsInAtOnce(history)
  })

  it('lets somebody stay at once', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open(signedInAs(YOU))

    fireEvent.click(await screen.findByRole('button', { name: named(`Stay signed in as ${YOU}`) }))

    expect(history).toEqual(['/overview'])
  })

  it.each([
    ['sign-in link', signInLink(YOU), `Sign in as ${YOU}?`],
    ['invite', invite(YOU), 'Join Acme on Pug'],
  ])('comes again after a reload, with the %s still unused', async (_, link, text) => {
    rpc.describeMagicLink.mockResolvedValue(link)
    open()
    await title(text)
    cleanup()
    open()

    expect(await title(text)).toBeTruthy()
    expect(rpc.completeMagicLink).not.toHaveBeenCalled()
  })

  it('starts over when another tab changes the account', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open(signedInAs(YOU))
    await title(`Sign in as ${OTHER}?`)

    rpc.getMe.mockResolvedValue({ customerId: 'cust-3', email: 'third@example.com', emailVerified: true })
    act(() => {
      const newValue = JSON.stringify(jwtFor('cust-3'))
      window.dispatchEvent(new StorageEvent('storage', { key: JWT_KEY, newValue, storageArea: localStorage }))
    })

    expect(await screen.findByRole('button', { name: named('Stay signed in as third@example.com') })).toBeTruthy()
    expect(history).toEqual(['/magic-link'])
  })

  // The first request finds out, and that can be the one about the link: a session is renewed before any of them.
  it.each(['the link', 'the account'])(
    'is the one for somebody signed out where asking about %s ends the session',
    async first => {
      const store = signedInAs(YOU, getDefaultStore())
      const refuse = async () => {
        await Promise.resolve()
        clearSession()
        throw new ConnectError('not authenticated', Code.Unauthenticated)
      }
      rpc.getMe.mockImplementation(refuse)
      rpc.describeMagicLink.mockImplementation(async () =>
        first === 'the link' && store.get(refreshTokenAtom) ? refuse() : signInLink(OTHER),
      )
      open(store)

      expect(await title(`Sign in as ${OTHER}?`)).toBeTruthy()
      expect(buttons()).toEqual(['Sign in', 'Back to sign in'])
      expect(rpc.completeMagicLink).not.toHaveBeenCalled()
    },
  )

  // Signing in changes the account as well, and by then the link is used.
  it("doesn't start over because of its own press", async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    const history = open(signedInAs(YOU))
    await title(`Sign in as ${OTHER}?`)
    rpc.describeMagicLink.mockClear()

    await press(`Sign in as ${OTHER}`)
    await signsInAtOnce(history)

    expect(rpc.describeMagicLink).not.toHaveBeenCalled()
  })

  // The pressed button is gone by then, and the focus with it. Without the attribute a browser leaves a heading out.
  it('takes the focus to the heading, and to the next one after a press', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    rpc.completeMagicLink.mockRejectedValue(new ConnectError('invalid token', Code.InvalidArgument))
    open()

    await title(`Sign in as ${OTHER}?`)
    expect(document.activeElement?.textContent).toBe(`Sign in as ${OTHER}?`)
    await press('Sign in')

    await title("Couldn't sign you in")
    expect(document.activeElement?.textContent).toBe("Couldn't sign you in")
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  })

  it('says why when the link stopped working in the meantime', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink(OTHER))
    rpc.completeMagicLink.mockRejectedValue(new ConnectError('invalid token', Code.InvalidArgument))
    const history = open()

    await press('Sign in')

    expect(await title("Couldn't sign you in")).toBeTruthy()
    expect(line('This link is invalid or has expired. Request a new one.')).toBeTruthy()
    await press('Back to sign in')
    expect(history.at(-1)).toBe('/')
  })
})

const google = create(AuthProviderConfigSchema, {
  id: 'google',
  type: AuthProviderType.OIDC,
  displayName: 'Google',
  issuerUrl: 'https://accounts.google.com',
})

const refusedBySSO = (isInvite: boolean) => {
  const detail = create(SSORequiredSchema, { domain: 'acme.com', providers: [google], invite: isInvite })
  return new ConnectError('acme.com accounts sign in through SSO', Code.FailedPrecondition, undefined, [
    { desc: SSORequiredSchema, value: detail },
  ])
}

describe('a link whose domain requires SSO', () => {
  it('accepts an invite through SSO instead, once it was agreed to', async () => {
    rpc.describeMagicLink.mockResolvedValue(invite('bob@acme.com'))
    rpc.completeMagicLink.mockRejectedValue(refusedBySSO(true))
    open()
    await press('Join')

    expect(await screen.findByText('Sign in to accept your invite.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))

    expect(startOIDCSignIn).toHaveBeenCalledWith(expect.objectContaining({ id: 'google' }), {
      loginHint: undefined,
      domain: 'acme.com',
      inviteToken: 'link-token',
    })
  })

  it('sends a sign-in link to SSO without its token', async () => {
    rpc.describeMagicLink.mockResolvedValue(signInLink('bob@acme.com'))
    rpc.completeMagicLink.mockRejectedValue(refusedBySSO(false))
    open()
    await press('Sign in')

    expect(await screen.findByText(sentence('Email links are turned off for acme.com.'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))

    expect(startOIDCSignIn).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'google' }),
      expect.objectContaining({ inviteToken: undefined }),
    )
  })
})

describe('in another language', () => {
  beforeEach(() => {
    speakTestLanguage()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['a sign-in link, signed out', undefined, signInLink(OTHER), 'Sign in'],
    ['a sign-in link for another address', YOU, signInLink(OTHER), 'Stay signed in as'],
    ['an invite, signed out', undefined, invite(YOU), 'Join'],
    ['an invite', YOU, invite(YOU), 'Not now'],
    ['an invite for another address', YOU, invite(OTHER), 'Join as'],
    ['an invite from nobody known', undefined, invite(YOU, {}), 'Join'],
  ])('marks its own text for %s', async (_, account, link, button) => {
    rpc.describeMagicLink.mockResolvedValue(link)
    rpc.list.mockResolvedValue(orgs('One', 'Two', 'Three', 'Four', 'Five', 'Six'))
    open(account ? signedInAs(account) : undefined)

    expect(await screen.findByRole('button', { name: name => name.startsWith(wide(button)) })).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it.each([true, false])('marks its own text where the domain requires SSO, by invite: %s', async isInvite => {
    rpc.describeMagicLink.mockRejectedValue(new ConnectError('HTTP 404', Code.Unimplemented))
    rpc.completeMagicLink.mockRejectedValue(refusedBySSO(isInvite))
    open()
    expect(await screen.findByRole('button', { name: wide('Use a different email') })).toBeTruthy()
    expect(unmarkedTexts()).toEqual(['Google'])
  })

  it('marks its own text while it signs in, and when the link is refused', async () => {
    rpc.describeMagicLink.mockRejectedValue(new ConnectError('HTTP 404', Code.Unimplemented))
    rpc.completeMagicLink.mockReturnValue(new Promise(() => {}))
    open()
    expect(await screen.findByText(wide('Signing you in…'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
    cleanup()

    rpc.describeMagicLink.mockRejectedValue(new ConnectError('invalid token', Code.InvalidArgument))
    open()
    expect(await screen.findByText(wide("Couldn't sign you in"))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('marks its own text when it could not ask, without a token, and inside a frame', async () => {
    rpc.describeMagicLink.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    open()
    expect(await screen.findByRole('button', { name: wide('Try again') })).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
    cleanup()

    open(undefined, '')
    expect(screen.getByText(wide('Invalid link'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
    cleanup()

    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    open()
    expect(screen.getByText(wide('Open this in its own tab'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})
