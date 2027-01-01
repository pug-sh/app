import { type DescMessage, type Message, toJsonString } from '@bufbuild/protobuf'
import { pathToString } from '@bufbuild/protobuf/reflect'
import {
  Code,
  ConnectError,
  createClient,
  type Interceptor,
  type StreamRequest,
  type UnaryRequest,
} from '@connectrpc/connect'
import { getAbortSignalReason } from '@connectrpc/connect/protocol'
import { createConnectTransport } from '@connectrpc/connect-web'
import { t } from '@lingui/core/macro'
import { atom, getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { AuthService } from '@/api/genproto/public/auth/v1/auth_pb'
import { ProtocolService } from '@/api/genproto/public/protocol/v1/protocol_pb'
import { isDemoHost } from '@/auth/demo'
import {
  clearSession,
  JWT_KEY,
  jwtAtom,
  REFRESH_KEY,
  readJWT,
  readStored,
  refreshTokenAtom,
  setSessionTokens,
} from '@/auth/jwt.atoms'
import { ssoBlockAtom, ssoRequiredOf } from '@/auth/sso-required'
import { loadValidator } from './load-validator'

const READ = /^(Get|List|BatchGet|Query|Describe|Discover|Explain|Compare|Suggest|Preview|Check)/

// Reads, which are what a page opens with, the session's own calls, the test of an idea and a shared page's password.
// The rules engine is slow to start, so the server alone checks these.
export const UNCHECKED = new RegExp(`${READ.source}|^(RefreshSession|SignOut|DemoSignIn|Test|Unlock)`)

const unanswered = new Set<Promise<unknown>>()

// Any call but a read, a token refresh included.
const trackChanges: Interceptor = next => req => {
  const answer = next(req)
  if (!req.stream && !READ.test(req.method.name)) {
    unanswered.add(answer)
    const settle = () => unanswered.delete(answer)
    answer.then(settle, settle)
  }
  return answer
}

// For a reload, which would cut them short: a sign-in link works once, and the server ends the session when a token
// refresh is cut short twice.
export const changesAnswered = async () => {
  while (unanswered.size) {
    await Promise.allSettled(unanswered)
    // Its caller stores the answer first, or sends what follows it.
    await new Promise(resolve => setTimeout(resolve))
  }
}

const rpcTag = (req: UnaryRequest | StreamRequest) => ({ rpc: `${req.service.typeName}/${req.method.name}` })

const protovalidate: Interceptor = next => async req => {
  if (!req.stream && !UNCHECKED.test(req.method.name)) {
    const validator = await loadValidator()
    const result = validator?.validate(req.method.input, req.message)
    if (result?.kind === 'invalid') {
      // Reported: forms check their input first, so a refusal here is a form that let bad input through.
      const error = new ConnectError(result.violations.map(v => `${pathToString(v.field)}: ${v.message}`).join('; '))
      reportError(error, rpcTag(req))
      throw error
    }
    if (result?.kind === 'error') {
      // A rule this build can't evaluate, never bad input, so it fails every request that reaches it.
      const error = new ConnectError(
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
        `Proto validation error: ${result.error}`,
        Code.Unknown,
        undefined,
        undefined,
        result.error,
      )
      reportError(error, rpcTag(req))
      throw error
    }
  }
  return next(req)
}

// Fetch rejects with a bare TypeError when no answer gets through, and never says why: the visitor's connection, an
// extension, or an error page from Cloudflare or a load balancer, which has no CORS headers, so the page can't read
// it. Sentry groups on the stack, which runs out to the caller, so one fingerprint keeps them in one issue: a trickle
// there is visitors' networks, a spike is an outage. Renaming it starts a new issue.
const NO_ANSWER = ['rpc-no-answer']

// Innermost, so it sees what fetch and the server return and not protovalidate's refusals. Fetch's own errors
// arrive raw: converting here hands the caller the object Sentry has marked, so a screen's report adds nothing.
const reportFaults: Interceptor = next => async req => {
  try {
    return await next(req)
  } catch (err) {
    let error = ConnectError.from(err)
    // Read off the signal, as Connect does: a deadline that fires mid-body rejects with a bare AbortError.
    if (req.signal.aborted) error = ConnectError.from(getAbortSignalReason(req.signal), Code.Canceled)
    // The raw error, not the cause: Connect wraps every rejection, so further out a bug's TypeError looks the same.
    const unanswered = err instanceof TypeError && !req.signal.aborted
    reportError(error, rpcTag(req), unanswered ? NO_ANSWER : undefined)
    throw error
  }
}

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL
if (!apiBaseUrl) {
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  throw new Error('VITE_API_BASE_URL is not configured. Check your .env file.')
}

const store = getDefaultStore()

// Storage covers a sign-in in another tab whose storage event hasn't reached this tab yet.
const readToken = (atomRef: typeof jwtAtom, key: string) => store.get(atomRef) || readStored(key)

const getAccessToken = () => readToken(jwtAtom, JWT_KEY)
const getRefreshToken = () => readToken(refreshTokenAtom, REFRESH_KEY)

// Undefined for a token that doesn't parse.
const claimsOf = (token: string) => {
  try {
    return readJWT(token)
  } catch {
    return undefined
  }
}

// Treat a token within 15s of expiry as expired (clock-skew leeway), so the refresh lands before the server would
// reject it. A token that doesn't parse counts as expired.
const accessTokenExpired = (token: string) => (claimsOf(token)?.exp ?? 0) * 1000 <= Date.now() + 15_000

// Dedicated client for RefreshSession, deliberately WITHOUT authBearer so a
// refresh call can't recurse into the refresh logic.
const refreshClient = createClient(
  AuthService,
  // Well inside the server's one-minute grace for a repeated token, so asking again after a lost answer lands in it.
  // A stall holds every authenticated request queued behind the refresh, in every tab.
  createConnectTransport({
    baseUrl: apiBaseUrl,
    interceptors: [trackChanges, protovalidate, reportFaults],
    defaultTimeoutMs: 15_000,
  }),
)

// Requests in this tab share one refresh (refreshInTurn takes turns across tabs): the server forgives one repeat of a
// refresh token, within a minute, and ends the session on any other.
let refreshInFlight: Promise<string | null> | null = null

const refreshAccessToken = (): Promise<string | null> => {
  if (!refreshInFlight) {
    refreshInFlight = refreshInTurn(getRefreshToken()).finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

// Tabs share one refresh token, so they take turns. Inside the lock, read storage, not the store: the pair the tab
// before stored can be there before its storage event reaches this tab.
const refreshInTurn = (held: string) => {
  const refresh = async () => takeRefreshedPair(held) ?? doRefresh(readStored(REFRESH_KEY))
  // Web Locks needs a secure context; without one, refreshes are single-flight within the tab only.
  return navigator.locks ? navigator.locks.request('pug-refresh', refresh) : refresh()
}

// Another tab has refreshed, so the token this tab held is spent.
const takeRefreshedPair = (held: string) => {
  const refreshToken = readStored(REFRESH_KEY)
  const accessToken = readStored(JWT_KEY)
  if (!refreshToken || refreshToken === held || accessTokenExpired(accessToken)) return null
  setSessionTokens({ accessToken, refreshToken })
  return accessToken
}

// After these the server may have rotated the token anyway, and it forgives a repeat only within a minute.
const MAYBE_ROTATED = [Code.Unknown, Code.Internal, Code.Unavailable, Code.DeadlineExceeded]

// doRefresh is the SOLE authority on session death. It clears the session ONLY
// when RefreshSession returns Unauthenticated, i.e. the server authoritatively
// rejected the refresh token (expired / revoked / reused). Every other failure
// (offline, 5xx during a deploy, timeout) is transient, so we keep the session
// and return null, letting the caller's request fail normally and retry later.
// Conflating the two would log active users out on infrastructure noise, the
// exact failure this whole feature exists to avoid.
//
// Sign-in and sign-out don't wait for the answer, so it may be about a session
// that storage no longer holds. It must not undo either.
const doRefresh = async (refreshToken: string): Promise<string | null> => {
  if (!refreshToken) return null
  const ask = () => refreshClient.refreshSession({ refreshToken })
  const replaced = () => readStored(REFRESH_KEY) !== refreshToken
  try {
    const resp = await ask().catch(err => {
      if (err instanceof ConnectError && MAYBE_ROTATED.includes(err.code)) return ask()
      throw err
    })
    // While the same account is signed in, the pair is stored: without Web Locks another tab may have renewed this
    // session too, and the server has then replaced the token it gave that tab with this one.
    if (replaced() && claimsOf(readStored(JWT_KEY))?.sub !== claimsOf(resp.token)?.sub) return null
    setSessionTokens({ accessToken: resp.token, refreshToken: resp.refreshToken })
    return resp.token
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) {
      // A refusal is about the token sent. A newer one gets its own answer when it's used.
      if (replaced()) return null
      clearSession()
      // The domain now requires SSO: sign-in shows its providers instead of a generic expiry.
      // The demo's own origin has no sign-in to send anyone to; it signs straight back in.
      const detail = ssoRequiredOf(err)
      if (detail) store.set(ssoBlockAtom, { detail, sessionEnded: true })
      else if (!isDemoHost()) toast.error(t`Session expired. Please sign in again.`)
      return null
    }
    // Transient: keep the session intact.
    console.error('token refresh failed (transient); keeping session', err)
    return null
  }
}

// What a request goes on with when its own token has lapsed or was refused. Null once someone else has signed in, here or
// in another tab: the request is the first account's, and that token would send it as the second's.
const renew = async (token: string) => {
  const fresh = await refreshAccessToken()
  const account = claimsOf(token)?.sub
  return fresh && account && claimsOf(fresh)?.sub !== account ? null : fresh
}

const authBearer: Interceptor = next => async req => {
  let token = getAccessToken()
  // Proactively refresh an expired/missing access token while a refresh token
  // exists, so the first request after the access window doesn't have to 401 first.
  if ((!token || accessTokenExpired(token)) && getRefreshToken()) {
    token = (await renew(token)) ?? ''
    if (!token) {
      // doRefresh already cleared the session (authoritative) or kept it (transient), or the
      // session is over or someone else's by now. Whichever it is, there's no token to send this with.
      throw new ConnectError(t`not authenticated`, Code.Unauthenticated)
    }
  }
  if (token) {
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- a header
    req.header.set('authorization', `Bearer ${token}`)
  }

  try {
    return await next(req)
  } catch (err) {
    if (!(err instanceof ConnectError) || err.code !== Code.Unauthenticated || req.stream) {
      throw err
    }
    // A 401 here could mean the access token was revoked before its own expiry:
    // try ONE refresh+retry. It could equally be an AUTHORIZATION failure (e.g. a
    // forbidden x-project-id), which the backend also returns as Unauthenticated.
    // So we never clear the session based on this business-endpoint 401: session
    // death is decided only inside doRefresh. If the retry still 401s, that's
    // authorization, not an expired session; let it propagate untouched.
    if (!getRefreshToken()) throw err
    const fresh = await renew(token)
    if (!fresh) throw err
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- a header
    req.header.set('authorization', `Bearer ${fresh}`)
    return await next(req)
  }
}

let visits: Promise<boolean> | undefined

/** What the server answered to `lacksVisits`, whoever asked. False until it has. */
export const lacksVisitsAtom = atom(false)

const askForVisits = async () => {
  try {
    const { packages } = await createClient(ProtocolService, store.get(publicTransportAtom)).checkCompatibility({})
    return !packages.some(({ name, minor }) => name === 'shared.insights.v1' && minor >= 26)
  } catch (err) {
    // From before a server could say how old it is.
    if (err instanceof ConnectError && err.code === Code.Unimplemented) return true
    // For the next to ask.
    visits = undefined
    throw err
  }
}

/**
 * Whether the server is from before filters by visits. It reads one as a filter by each event itself, and nothing in its
 * answer gives that away, so only its version tells. It is asked once, by what first has or offers such a filter.
 */
export const lacksVisits = () => {
  visits ??= askForVisits().then(lacks => {
    store.set(lacksVisitsAtom, lacks)
    return lacks
  })
  return visits
}

// With the key, since anybody can type the rest as a value. The quotes in a value are escaped.
const BY_VISITS = /"source":"PROPERTY_SOURCE_SESSION_(ENTRY|EXIT)"/

const filtersByVisits = (desc: DescMessage, message: Message) => {
  try {
    return BY_VISITS.test(toJsonString(desc, message))
  } catch {
    // The transport can't encode it either, and fails on it where that gets reported.
    return false
  }
}

// Keeps filters by visits from such a server, whatever asks or saves with them.
const refuseVisits: Interceptor = next => async req => {
  const allowed = async (message: Message) => {
    if (filtersByVisits(req.method.input, message) && (await lacksVisits())) {
      throw new ConnectError(t`This server can't filter by visits yet`, Code.FailedPrecondition)
    }
    return message
  }
  if (!req.stream) {
    await allowed(req.message)
    return next(req)
  }
  const { message: messages } = req
  const sent = async function* () {
    for await (const message of messages) yield allowed(message)
  }
  return next({ ...req, message: sent() })
}

export const transportAtom = atom(() => {
  return createConnectTransport({
    baseUrl: apiBaseUrl,
    interceptors: [trackChanges, refuseVisits, authBearer, protovalidate, reportFaults],
    // Without this a hung request hangs until the tab closes, and a page whose only "loading"
    // signal is absent data spins forever. A deadline turns it into a ConnectError the callers
    // already handle. Generous, so a slow insights query over a wide range still lands.
    defaultTimeoutMs: 60_000,
  })
})

// Transport for unauthenticated public endpoints (shared dashboards). Deliberately
// WITHOUT authBearer so the public read path never attaches a logged-in viewer's
// JWT or triggers a token refresh: it must behave identically for an anonymous
// visitor, which also keeps the backend's token-independent authz path exercised.
export const publicTransportAtom = atom(() => {
  return createConnectTransport({
    baseUrl: apiBaseUrl,
    interceptors: [trackChanges, protovalidate, reportFaults],
    defaultTimeoutMs: 60_000,
  })
})
