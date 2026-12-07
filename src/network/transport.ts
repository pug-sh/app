import { createRegistry } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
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
import { atom, getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { file_common_v1_filter_schema } from '@/api/genproto/common/v1/filter_schema_pb'
import { file_common_v1_filters } from '@/api/genproto/common/v1/filters_pb'
import { AuthService } from '@/api/genproto/public/auth/v1/auth_pb'
import { file_public_dashboards_v1_dashboards } from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { file_shared_activity_v1_activity } from '@/api/genproto/shared/activity/v1/activity_pb'
import { file_shared_insights_v1_insights } from '@/api/genproto/shared/insights/v1/insights_pb'
import { file_shared_profiles_v1_profiles } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { isDemoHost } from '@/auth/demo'
import {
  clearSession,
  JWT_KEY,
  jwtAtom,
  REFRESH_KEY,
  readJWT,
  refreshTokenAtom,
  setSessionTokens,
} from '@/auth/jwt.atoms'
import { ssoBlockAtom, ssoRequiredOf } from '@/auth/sso-required'

// CEL copies this registry when the validator is made, so an enum a rule names resolves only if its file is
// listed here; one that doesn't is an "unresolved attribute" error, and only on inputs that reach it.
export const validationRegistry = createRegistry(
  file_common_v1_filters,
  file_common_v1_filter_schema,
  file_shared_insights_v1_insights,
  file_shared_profiles_v1_profiles,
  file_shared_activity_v1_activity,
  file_public_dashboards_v1_dashboards,
)

const validator = createValidator({ registry: validationRegistry })

const rpcTag = (req: UnaryRequest | StreamRequest) => ({ rpc: `${req.service.typeName}/${req.method.name}` })

const protovalidate: Interceptor = next => async req => {
  if (!req.stream) {
    const result = validator.validate(req.method.input, req.message)
    if (result.kind === 'invalid') {
      // Reported: forms check their input first, so a refusal here is a form that let bad input through.
      const error = new ConnectError(result.violations.map(v => `${v.field}: ${v.message}`).join('; '))
      reportError(error, rpcTag(req))
      throw error
    }
    if (result.kind === 'error') {
      // A rule this build can't evaluate, never bad input, so it fails every request that reaches it.
      const error = new ConnectError(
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
  throw new Error('VITE_API_BASE_URL is not configured. Check your .env file.')
}

const store = getDefaultStore()

// Read a token from the Jotai store, falling back to localStorage for the first
// request before atomWithStorage hydrates. atomWithStorage JSON-serializes values,
// so the raw localStorage value is e.g. '"abc..."'.
const readToken = (atomRef: typeof jwtAtom, key: string): string => {
  const inMemory = store.get(atomRef)
  if (inMemory) return inMemory
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as string) : ''
  } catch {
    return ''
  }
}

const getAccessToken = () => readToken(jwtAtom, JWT_KEY)
const getRefreshToken = () => readToken(refreshTokenAtom, REFRESH_KEY)

// Treat a token within 15s of expiry as expired (clock-skew leeway), so the refresh lands before the server would
// reject it. A token that doesn't parse counts as expired.
const accessTokenExpired = (token: string): boolean => {
  try {
    return readJWT(token).exp * 1000 <= Date.now() + 15_000
  } catch {
    return true
  }
}

// Dedicated client for RefreshSession, deliberately WITHOUT authBearer so a
// refresh call can't recurse into the refresh logic.
const refreshClient = createClient(
  AuthService,
  // Deadline matters most here: the refresh is single-flight, so a stall holds this request and every
  // authenticated request queued behind it.
  createConnectTransport({
    baseUrl: apiBaseUrl,
    interceptors: [protovalidate, reportFaults],
    defaultTimeoutMs: 60_000,
  }),
)

// Single-flight: concurrent requests that all see an expired token share ONE
// refresh call. Critical for reuse-detection: firing two RefreshSession calls
// with the same refresh token would trip the server's family revocation and log
// the user out. The promise is cleared once settled so the next window refreshes.
let refreshInFlight: Promise<string | null> | null = null

const refreshAccessToken = (): Promise<string | null> => {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

// doRefresh is the SOLE authority on session death. It clears the session ONLY
// when RefreshSession returns Unauthenticated, i.e. the server authoritatively
// rejected the refresh token (expired / revoked / reused). Every other failure
// (offline, 5xx during a deploy, timeout) is transient: the refresh token is
// almost certainly still valid, so we keep the session and return null, letting
// the caller's request fail normally and retry later. Conflating the two would
// log active users out on infrastructure noise, the exact failure this whole
// feature exists to avoid.
const doRefresh = async (): Promise<string | null> => {
  const refreshToken = getRefreshToken()
  if (!refreshToken) return null
  try {
    const resp = await refreshClient.refreshSession({ refreshToken })
    setSessionTokens({ accessToken: resp.token, refreshToken: resp.refreshToken })
    return resp.token
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unauthenticated) {
      clearSession()
      // The domain now requires SSO: sign-in shows its providers instead of a generic expiry.
      // The demo's own origin has no sign-in to send anyone to; it signs straight back in.
      const detail = ssoRequiredOf(err)
      if (detail) store.set(ssoBlockAtom, { detail, sessionEnded: true })
      else if (!isDemoHost()) toast.error('Session expired. Please sign in again.')
      return null
    }
    // Transient: keep the session intact.
    console.error('token refresh failed (transient); keeping session', err)
    return null
  }
}

const authBearer: Interceptor = next => async req => {
  let token = getAccessToken()
  // Proactively refresh an expired/missing access token while a refresh token
  // exists, so the first request after the access window doesn't have to 401 first.
  if ((!token || accessTokenExpired(token)) && getRefreshToken()) {
    token = (await refreshAccessToken()) ?? ''
    if (!token) {
      // doRefresh already cleared the session (authoritative) or kept it (transient).
      // Either way there's no usable access token, so don't send a doomed request.
      throw new ConnectError('not authenticated', Code.Unauthenticated)
    }
  }
  if (token) {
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
    const fresh = await refreshAccessToken()
    if (!fresh) throw err
    req.header.set('authorization', `Bearer ${fresh}`)
    return await next(req)
  }
}

export const transportAtom = atom(() => {
  return createConnectTransport({
    baseUrl: apiBaseUrl,
    interceptors: [authBearer, protovalidate, reportFaults],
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
    interceptors: [protovalidate, reportFaults],
    defaultTimeoutMs: 60_000,
  })
})
