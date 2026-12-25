import { atom, getDefaultStore } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { isDemoSessionAtom } from './demo'
import { sessionSignInAtom } from './saved-accounts'

// Shared with transport.ts: both read the same localStorage keys.
export const JWT_KEY = 'pug:jwt'
// The long-lived refresh token. The access JWT (JWT_KEY) is short-lived (24h);
// the refresh token is exchanged for a fresh pair via AuthService.RefreshSession.
export const REFRESH_KEY = 'pug:refresh'

export const readStored = (key: string): string => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as string) : ''
  } catch (err) {
    console.error(`Failed to read stored ${key}:`, err)
    return ''
  }
}

// Read synchronously so the first render already knows the auth state (no sign-in flash), and so the
// customer id is resolved before the default project pick runs: deferring to onMount would reopen
// the race lastProjectByOrgAtom's getOnInit exists to close (see workspace.atoms).
export const jwtAtom = atomWithStorage(JWT_KEY, readStored(JWT_KEY))
export const refreshTokenAtom = atomWithStorage(REFRESH_KEY, readStored(REFRESH_KEY))

interface JWTPayload {
  exp: number
  iss: string
  jti: string
  sub: string
}

export const readJWT = (token: string) => {
  const parts = token.split('.')
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (parts.length !== 3) throw new Error('invalid jwt')
  const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
  const data = JSON.parse(atob(b64))
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (typeof data.exp !== 'number' || typeof data.sub !== 'string') throw new Error('invalid jwt payload')
  return data as JWTPayload
}

export const jwtDataAtom = atom(get => {
  const jwt = get(jwtAtom)
  if (!jwt) return undefined
  try {
    const data = readJWT(jwt)
    return { exp: data.exp, customerId: data.sub }
  } catch (err) {
    console.error('JWT parse failed:', err)
    return undefined
  }
})

// The signed-in customer, as a primitive. jwtDataAtom rebuilds its object on every recompute, so a
// subscriber that only cares about identity would re-render on each daily token refresh, and an
// effect keyed on it would refire. A refresh re-mints the same `sub`, so this stays put across one.
//
// Deliberately expiry-*independent*: jwtDataAtom parses `sub` without consulting `exp`, so a cold
// load holding a stale access token still resolves an identity. The last-project restore keys on
// this, and runs before the transport has re-minted anything, so hardening either atom to reject an
// expired token would break that restore silently.
export const customerIdAtom = atom(get => get(jwtDataAtom)?.customerId)

// Persist a freshly issued token pair from outside React (transport refresh) or
// inside it (sign-in atoms). Uses the default Jotai store so all subscribers
// re-render and atomWithStorage syncs localStorage automatically.
export const setSessionTokens = ({ accessToken, refreshToken }: { accessToken: string; refreshToken: string }) => {
  const store = getDefaultStore()
  store.set(jwtAtom, accessToken)
  store.set(refreshTokenAtom, refreshToken)
}

// Clear the whole session: both tokens, the demo marker, and the record of how the session was made.
// Called when a refresh ultimately fails or on explicit sign-out. Both markers die with the session so
// neither can bleed into the next login (parity with signOutAtom / applySessionAtom). A saved account stays.
export const clearSession = () => {
  const store = getDefaultStore()
  store.set(jwtAtom, '')
  store.set(refreshTokenAtom, '')
  store.set(isDemoSessionAtom, false)
  store.set(sessionSignInAtom, null)
}
