import { create, toBinary } from '@bufbuild/protobuf'
import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  AuthorizationErrorSchema,
  DescribeAuthorizationResponseSchema,
} from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { jwtFor } from '@/test/jwt'
import { sentence } from '@/test/sentence'
import { speak } from '@/test/speak'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const rpc = vi.hoisted(() => ({
  describeAuthorization: vi.fn(),
  approveAuthorization: vi.fn(),
  getMe: vi.fn(),
  signOut: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    mcpGrantsRPCAtom: atom({
      describeAuthorization: rpc.describeAuthorization,
      approveAuthorization: rpc.approveAuthorization,
    }),
    customersRPCAtom: atom({ getMe: rpc.getMe }),
    authRPCAtom: atom({ signOut: rpc.signOut }),
  }
})

vi.mock('@/analytics/pug', () => ({ trackEvent: vi.fn() }))

const OAuthAuthorize = (await import('./oauth-authorize')).default
const { JWT_KEY, jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')

const clientId = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const redirectUri = 'https://claude.ai/api/mcp/auth_callback'
const challenge = 'c'.repeat(43)
const query = new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  state: 'st4te',
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource: 'https://api.pugs.dev/mcp',
  scope: 'read',
}).toString()
const request = {
  clientId,
  redirectUri,
  responseType: 'code',
  state: 'st4te',
  codeChallenge: challenge,
  codeChallengeMethod: 'S256',
  resource: 'https://api.pugs.dev/mcp',
}

const production = {
  id: 'd3uqa6s1m7j9b2c4e5p1',
  displayName: 'Production',
  orgId: 'd3uqa6s1m7j9b2c4e5o1',
  orgDisplayName: 'Acme',
}
const staging = { ...production, id: 'd3uqa6s1m7j9b2c4e5p2', displayName: 'Staging' }
const side = {
  id: 'd3uqa6s1m7j9b2c4e5p3',
  displayName: 'Side project',
  orgId: 'd3uqa6s1m7j9b2c4e5o2',
  orgDisplayName: 'Personal',
}

const cancelUri = `${redirectUri}?error=access_denied&iss=https%3A%2F%2Fapi.pugs.dev&state=st4te`
const codeUri = `${redirectUri}?code=the-code&iss=https%3A%2F%2Fapi.pugs.dev&state=st4te`
const backUri = `${redirectUri}?error=invalid_target&iss=https%3A%2F%2Fapi.pugs.dev&state=st4te`

const consent = (init: Record<string, unknown> = {}) =>
  create(DescribeAuthorizationResponseSchema, {
    clientHost: 'claude.ai',
    clientName: 'Claude',
    redirectHost: 'claude.ai',
    projects: [production, staging, side],
    cancelUri,
    ...init,
  })

// As the server sends it: the reason in a google.rpc.ErrorInfo, beside any typed detail.
const refusal = (code: Code, reason: string, details: ConnectError['details'] = []) => {
  const err = new ConnectError(reason, code)
  const errorInfo = new BinaryWriter()
    .tag(1, WireType.LengthDelimited)
    .string(reason)
    .tag(2, WireType.LengthDelimited)
    .string('pug.sh')
    .finish()
  err.details.push({ type: 'google.rpc.ErrorInfo', value: errorInfo }, ...details)
  return err
}

// A bad request the server can still answer, with its way back to the app in an AuthorizationError.
const invalidRequest = (back = backUri) =>
  refusal(Code.InvalidArgument, 'MCP_AUTHORIZATION_INVALID', [
    {
      type: AuthorizationErrorSchema.typeName,
      value: toBinary(
        AuthorizationErrorSchema,
        create(AuthorizationErrorSchema, { error: 'invalid_target', redirectUri: back }),
      ),
    },
  ])

const mount = (search = query) => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  const location = memoryLocation({ path: `/oauth/authorize?${search}`, record: true })
  render(
    <Provider store={store}>
      <Router hook={location.hook}>
        <OAuthAuthorize />
      </Router>
    </Provider>,
  )
  return { store, location }
}

const leaving = () => vi.spyOn(window.location, 'replace').mockImplementation(() => {})

// What this tab sees when another one signs in or renews the session.
const savedByAnotherTab = (jwt: string) =>
  window.dispatchEvent(
    new StorageEvent('storage', { key: JWT_KEY, newValue: JSON.stringify(jwt), storageArea: localStorage }),
  )

// Allow is off for the form's first second, which starts only once React has run the form's effects.
const pressAllow = async (name = 'Allow') => {
  const allow = await screen.findByRole('button', { name })
  for (let i = 0; i < 20 && allow.hasAttribute('disabled'); i++) await act(() => vi.advanceTimersByTimeAsync(100))
  fireEvent.click(allow)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  rpc.describeAuthorization.mockResolvedValue(consent())
  rpc.approveAuthorization.mockResolvedValue({ redirectUri: codeUri })
  rpc.getMe.mockResolvedValue({ customerId: 'cust-1', email: 'dev@acme.com', emailVerified: true })
  rpc.signOut.mockResolvedValue({})
})

afterEach(() => vi.useRealTimers())

describe('the consent page', () => {
  // A site can get someone to double-click and bring this page up between the two clicks, so that the second one
  // lands on Allow.
  it('ignores a click on Allow that comes as the page appears', async () => {
    const replace = leaving()
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    expect(rpc.approveAuthorization).not.toHaveBeenCalled()

    await pressAllow()
    await waitFor(() => expect(replace).toHaveBeenCalledWith(codeUri))
    expect(rpc.approveAuthorization).toHaveBeenCalledTimes(1)
  })

  it('asks the server about the request exactly as the client sent it', async () => {
    mount()

    await screen.findByRole('heading', { name: 'claude.ai wants to use Pug as you' })
    expect(rpc.describeAuthorization).toHaveBeenCalledWith({ request })
  })

  // An app's details can call it anything; its host is where Pug fetched them from.
  it('names the app by its host, its own name in small print, and where it goes back to', async () => {
    rpc.describeAuthorization.mockResolvedValue(consent({ clientName: 'Totally Claude' }))
    mount()

    await screen.findByRole('heading', { name: 'claude.ai wants to use Pug as you' })
    expect(screen.getByText(sentence('It calls itself “Totally Claude”.'))).toBeTruthy()
    expect(screen.getByText(sentence('After this you go back to claude.ai.'))).toBeTruthy()
    expect(await screen.findByText('dev@acme.com')).toBeTruthy()
  })

  // A connection works in every project in the person's orgs, so the page lists them rather than asking.
  it('lists every project it will work in, by org, then sends the browser back with the code', async () => {
    const replace = leaving()
    mount()

    expect(await screen.findByText('It can work in every project in your orgs')).toBeTruthy()
    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('Production, Staging')).toBeTruthy()
    expect(screen.getByText('Personal')).toBeTruthy()
    expect(screen.getByText('Side project')).toBeTruthy()
    await pressAllow()

    await waitFor(() => expect(replace).toHaveBeenCalledWith(codeUri))
    expect(rpc.approveAuthorization).toHaveBeenCalledWith({ request, fullAccess: true })
  })

  // fullAccess tells the server that the person read these words, so the two change together.
  it('says what the app can do, what Pug adds later included, before it asks for that', async () => {
    mount()

    expect(
      await screen.findByText(
        "You allow it to do what you can in these projects, and in projects added to your orgs later: read your data and your users' profiles, add, change and delete things such as dashboards and chart notes, and choose which emails you get about a project. That includes what Pug adds later. It can't delete a project, erase a person's data, or manage members, billing, API keys or your account.",
      ),
    ).toBeTruthy()
  })

  it('approves the request it showed, even when the address changes under it', async () => {
    const replace = leaving()
    const { location } = mount()
    await screen.findByRole('button', { name: 'Allow' })

    const moved = new URLSearchParams(query)
    moved.set('client_id', 'https://other.example/oauth/metadata')
    act(() => location.navigate(`/oauth/authorize?${moved}`))
    await pressAllow()

    await waitFor(() => expect(replace).toHaveBeenCalledWith(codeUri))
    expect(rpc.approveAuthorization).toHaveBeenCalledWith({ request, fullAccess: true })
  })

  // An email link opened in another tab does this without a sign-out, and Allow then answers for the new account.
  it("starts over with the new account's projects when another tab changes the account", async () => {
    mount()
    await screen.findByText('Production, Staging')

    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    act(() => savedByAnotherTab(jwtFor('cust-2')))

    expect(await screen.findByText('Side project')).toBeTruthy()
    expect(screen.queryByText('Production, Staging')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(rpc.approveAuthorization).not.toHaveBeenCalled()
  })

  // The code in that answer is for the account that pressed Allow, which the page no longer shows.
  it('ignores the answer to an Allow that another account pressed', async () => {
    const replace = leaving()
    let answer = (_: { redirectUri: string }) => {}
    rpc.approveAuthorization.mockReturnValue(new Promise(resolve => (answer = resolve)))
    mount()
    await pressAllow()

    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    act(() => savedByAnotherTab(jwtFor('cust-2')))
    await screen.findByText('Side project')
    await act(async () => answer({ redirectUri: codeUri }))

    expect(replace).not.toHaveBeenCalled()
    expect(screen.getByText('Side project')).toBeTruthy()
    expect(screen.queryByText('Production, Staging')).toBeNull()
  })

  // React takes the old form away a moment after the account changes, and act() would leave no such moment.
  it('ignores that answer while the old form is still up', async () => {
    const replace = leaving()
    let answer = (_: { redirectUri: string }) => {}
    rpc.approveAuthorization.mockReturnValue(new Promise(resolve => (answer = resolve)))
    mount()
    await pressAllow()

    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    savedByAnotherTab(jwtFor('cust-2'))
    answer({ redirectUri: codeUri })
    await Promise.resolve()
    expect(screen.getByText('Production, Staging')).toBeTruthy()

    expect(await screen.findByText('Side project')).toBeTruthy()
    expect(replace).not.toHaveBeenCalled()
  })

  it('keeps the form when only the session is renewed', async () => {
    mount()
    await screen.findByText('Production, Staging')

    act(() => savedByAnotherTab(jwtFor('cust-1', 9e9 + 1)))

    expect(screen.getByText('Production, Staging')).toBeTruthy()
    expect(rpc.describeAuthorization).toHaveBeenCalledTimes(1)
  })

  it('sends one approval however often Allow is pressed, and holds Cancel meanwhile', async () => {
    const replace = leaving()
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockReturnValue(new Promise(() => {}))
    mount()

    await pressAllow()
    await pressAllow()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(rpc.approveAuthorization).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
  })

  it('has nothing to connect for a person with no projects', async () => {
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [] }))
    mount()

    expect(await screen.findByText('You have no projects in Pug, so there is nothing to connect.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(true)
  })

  it('sends the browser back with access_denied on Cancel', async () => {
    const replace = leaving()
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(replace).toHaveBeenCalledWith(cancelUri)
    expect(rpc.approveAuthorization).not.toHaveBeenCalled()
  })

  it("won't cancel to an address that isn't safe to open", async () => {
    const replace = leaving()
    rpc.describeAuthorization.mockResolvedValue(consent({ cancelUri: 'javascript:alert(1)' }))
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(replace).not.toHaveBeenCalled()
  })

  // Any program on the computer can claim a loopback port.
  it('warns before an app on this computer is allowed', async () => {
    rpc.describeAuthorization.mockResolvedValue(consent({ redirectHost: 'localhost:53682', loopbackRedirect: true }))
    mount()

    expect(await screen.findByText(/This app runs on your computer\./)).toBeTruthy()
    expect(screen.getByText(sentence('After this you go back to localhost:53682.'))).toBeTruthy()
  })

  it.each([
    ['https', codeUri, true],
    ['http to localhost', 'http://localhost:53682/callback?code=c', true],
    ['http to 127.0.0.1', 'http://127.0.0.1:53682/callback?code=c', true],
    ['http to [::1]', 'http://[::1]:53682/callback?code=c', true],
    ['http to another host', 'http://claude.ai/api/mcp/auth_callback?code=c', false],
    ['http to a host that only starts with localhost', 'http://localhost.example.com/callback?code=c', false],
    ['javascript', 'javascript:alert(1)', false],
  ])('follows a redirect over %s only if it is safe', async (_kind, url, followed) => {
    const replace = leaving()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockResolvedValue({ redirectUri: url })
    mount()

    await pressAllow()

    if (followed) {
      await waitFor(() => expect(replace).toHaveBeenCalledWith(new URL(url).href))
    } else {
      await screen.findByRole('heading', { name: "Can't return to the app" })
      expect(replace).not.toHaveBeenCalled()
    }
  })

  it('offers the way back the server vouches for, carrying the OAuth error', async () => {
    const replace = leaving()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockRejectedValue(invalidRequest())
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Back to claude.ai' }))

    expect(replace).toHaveBeenCalledWith(backUri)
  })

  it('offers the same way back when Allow is refused for the request itself', async () => {
    const replace = leaving()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockRejectedValue(invalidRequest())
    mount()

    await pressAllow()
    fireEvent.click(await screen.findByRole('button', { name: 'Back to claude.ai' }))

    expect(replace).toHaveBeenCalledWith(backUri)
  })

  it("offers no way back the server sent that isn't safe to open", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockRejectedValue(invalidRequest('javascript:alert(1)'))
    mount()

    await screen.findByRole('heading', { name: "Can't connect this app" })
    expect(screen.queryByRole('button', { name: /Back to/ })).toBeNull()
  })

  // Nothing vouches for the redirect, so there is no way back to offer.
  it.each([
    ['MCP_CLIENT_INVALID', Code.InvalidArgument, "Can't connect this app"],
    ['MCP_REDIRECT_NOT_LISTED', Code.InvalidArgument, "Can't connect this app"],
    ['MCP_OAUTH_DISABLED', Code.FailedPrecondition, 'App connections are off'],
  ])('offers no way back for %s', async (reason, code, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockRejectedValue(refusal(code, reason))
    mount()

    await screen.findByRole('heading', { name: title })
    expect(screen.queryByRole('button', { name: /Back to/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it("tries again when the app's details couldn't be loaded", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockRejectedValueOnce(refusal(Code.FailedPrecondition, 'MCP_CLIENT_UNAVAILABLE'))
    mount()

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    await screen.findByRole('heading', { name: 'claude.ai wants to use Pug as you' })
    expect(rpc.describeAuthorization).toHaveBeenCalledTimes(2)
  })

  it('has nothing to connect once the person is in no org', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.approveAuthorization.mockRejectedValue(refusal(Code.FailedPrecondition, 'MCP_NO_ORG'))
    mount()

    await pressAllow()

    expect(await screen.findByText("You aren't in any org anymore.")).toBeTruthy()
    expect(screen.getByText('You have no projects in Pug, so there is nothing to connect.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(false)
  })

  // The transport refreshes the session before an Unauthenticated reaches the page, and signs out on a refusal.
  it.each(['UNAUTHENTICATED', 'SSO_REQUIRED'])('offers a plain retry after %s', async reason => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockRejectedValue(refusal(Code.Unauthenticated, reason))
    mount()

    await pressAllow()

    expect(await screen.findByText("Couldn't connect the app. Try again.")).toBeTruthy()
  })

  it('keeps the form for another try when Allow fails for any other reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockRejectedValue(refusal(Code.FailedPrecondition, 'MCP_CLIENT_UNAVAILABLE'))
    mount()

    await pressAllow()

    await screen.findByText("Pug couldn't load the app's details to confirm who it is. Try again.")
    expect(screen.getByText('Side project')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(false)
  })

  it("tells the demo account it can't connect apps", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.describeAuthorization.mockResolvedValue(consent({ projects: [side] }))
    rpc.approveAuthorization.mockRejectedValue(refusal(Code.PermissionDenied, 'ORG_ROLE_FORBIDDEN'))
    mount()

    await pressAllow()

    expect(await screen.findByText("This account is read-only, so it can't connect apps.")).toBeTruthy()
  })

  it("offers to load the account again when it couldn't", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.getMe.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    mount()

    await screen.findByText("Couldn't load your email.")
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('dev@acme.com')).toBeTruthy()
  })

  it('switches account by signing out where it stands, keeping the request', async () => {
    const { store, location } = mount()

    // The account line re-renders when the email lands, replacing the button found before it.
    await screen.findByText('dev@acme.com')
    fireEvent.click(screen.getByRole('button', { name: 'Switch account' }))

    await waitFor(() => expect(store.get(refreshTokenAtom)).toBe(''))
    expect(rpc.signOut).toHaveBeenCalledWith({ refreshToken: 'refresh-token' })
    expect(location.history).toEqual([`/oauth/authorize?${query}`])
  })

  it('keeps the person, their orgs and projects out of click autocapture', async () => {
    mount()

    const heading = await screen.findByRole('heading', { name: 'claude.ai wants to use Pug as you' })
    expect(heading.closest('[data-pug-no-capture]')).not.toBeNull()
    expect(screen.getByText('Production, Staging').closest('[data-pug-no-capture]')).not.toBeNull()
    expect(screen.getByText('Personal').closest('[data-pug-no-capture]')).not.toBeNull()
  })

  it('refuses to run inside a frame', async () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    mount()

    expect(await screen.findByRole('heading', { name: 'Open this in its own tab' })).toBeTruthy()
    expect(rpc.describeAuthorization).not.toHaveBeenCalled()
  })
})

describe('in another language', () => {
  beforeEach(() => {
    speakTestLanguage()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('marks its own text on the form', async () => {
    rpc.describeAuthorization.mockResolvedValue(consent({ loopbackRedirect: true }))
    rpc.approveAuthorization.mockRejectedValue(refusal(Code.FailedPrecondition, 'MCP_NO_ORG'))
    mount()
    expect(await screen.findByText('dev@acme.com')).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])

    await pressAllow(wide('Allow'))
    expect(await screen.findByText(wide("You aren't in any org anymore."))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('marks its own text when it could not load the account, and as it leaves', async () => {
    leaving()
    rpc.getMe.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    mount()
    expect(await screen.findByText(wide("Couldn't load your email."))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: wide('Cancel') }))
    expect(screen.getByRole('status').textContent).toContain('claude.ai')
    expect(unmarkedTexts()).toEqual([])
  })

  it.each([
    ['a request with a way back', invalidRequest()],
    ['MCP_CLIENT_INVALID', refusal(Code.InvalidArgument, 'MCP_CLIENT_INVALID')],
    ['MCP_REDIRECT_NOT_LISTED', refusal(Code.InvalidArgument, 'MCP_REDIRECT_NOT_LISTED')],
    ['MCP_OAUTH_DISABLED', refusal(Code.FailedPrecondition, 'MCP_OAUTH_DISABLED')],
    ['MCP_CLIENT_UNAVAILABLE', refusal(Code.FailedPrecondition, 'MCP_CLIENT_UNAVAILABLE')],
    ['any other failure', new Error('down')],
  ])('marks its own text when it refuses %s', async (_kind, err) => {
    rpc.describeAuthorization.mockRejectedValue(err)
    mount()
    expect(await screen.findByRole('heading')).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('leaves no space after a full stop in Chinese, which brings its own', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    speak('zh')
    rpc.getMe.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    mount()

    expect(await screen.findByText(sentence('无法加载你的邮箱地址。重试 · 切换账号'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(sentence('已使用 dev@acme.com 登录。切换账号'))).toBeTruthy()
  })

  it('marks its own text inside a frame', async () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    mount()
    expect(await screen.findByRole('heading', { name: wide('Open this in its own tab') })).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})
