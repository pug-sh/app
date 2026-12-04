import { atom } from 'jotai'
import { atomWithStorage, createJSONStorage, RESET } from 'jotai/utils'
import { trackFeature } from '@/analytics/pug'

// Accounts that signed in on this browser, so the sign-in page can offer each as one click. A sign-in knows its
// method but not its email, which only GetMe returns, so the session's method waits in a key of its own until a
// GetMe for that customer lands (fetchMeAtom).
export const SAVED_ACCOUNTS_KEY = 'pug:saved-accounts'
export const SESSION_SIGN_IN_KEY = 'pug:session-sign-in'
export const MAX_SAVED_ACCOUNTS = 5

export type SavedAccountMethod = 'magic_link' | 'password' | 'oidc'

export type SavedAccount = {
  customerId: string // the identity: a changed email updates the row instead of adding one
  email: string
  method: SavedAccountMethod
  providerId?: string // a provider from GetAuthConfig
  connectionId?: string // an org's SSO connection, found again through DiscoverSignIn
  usedAt: number
}

// How the current session was made. invite marks an email link that joined an org by invite.
export type SessionSignIn = {
  customerId: string
  method: SavedAccountMethod
  providerId?: string
  connectionId?: string
  invite?: boolean
  at: number
}

type MethodFields = Pick<SavedAccount, 'method' | 'providerId' | 'connectionId'>

// Reading. Another build may have written either key, so anything that doesn't fit is dropped, never guessed at.

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

// An oidc sign-in names exactly one provider or connection. Nothing else names either.
const readMethodFields = ({ method, providerId, connectionId }: Record<string, unknown>): MethodFields | null => {
  if (method === 'magic_link' || method === 'password') return { method }
  if (method !== 'oidc') return null
  if (isText(providerId) && !isText(connectionId)) return { method, providerId }
  if (isText(connectionId) && !isText(providerId)) return { method, connectionId }
  return null
}

const methodFields = ({ method, providerId, connectionId }: MethodFields): MethodFields => {
  if (providerId) return { method, providerId }
  if (connectionId) return { method, connectionId }
  return { method }
}

const readSavedAccount = (value: unknown): SavedAccount | null => {
  if (!isRecord(value)) return null
  const fields = readMethodFields(value)
  const { customerId, email, usedAt } = value
  if (!fields || !isText(customerId) || !isText(email) || !isTime(usedAt)) return null
  return { customerId, email, ...fields, usedAt }
}

// One row per customer, the newest, newest first, and only as many as the page shows.
const newestFirst = (accounts: SavedAccount[]) => {
  const byCustomer = new Map<string, SavedAccount>()
  for (const account of accounts) {
    const kept = byCustomer.get(account.customerId)
    if (!kept || account.usedAt > kept.usedAt) byCustomer.set(account.customerId, account)
  }
  return [...byCustomer.values()].sort((a, b) => b.usedAt - a.usedAt).slice(0, MAX_SAVED_ACCOUNTS)
}

export const readSavedAccounts = (stored: unknown) => {
  if (!Array.isArray(stored)) return []
  return newestFirst(stored.map(readSavedAccount).filter(account => account !== null))
}

export const readSessionSignIn = (stored: unknown): SessionSignIn | null => {
  if (!isRecord(stored)) return null
  const fields = readMethodFields(stored)
  const { customerId, invite, at } = stored
  if (!fields || !isText(customerId) || !isTime(at)) return null
  const byInvite = fields.method === 'magic_link' && invite === true
  return { customerId, ...fields, ...(byInvite ? { invite: true } : {}), at }
}

// The list once this session's account is saved. An invite arrives as an email link whatever the account usually
// signs in with, so it moves a saved row to the top without switching it to links, which would mail someone who
// signs in with Google on every later click.
export const withSignIn = (accounts: SavedAccount[], record: SessionSignIn, email: string) => {
  const saved = accounts.find(account => account.customerId === record.customerId)
  const how = record.invite && saved ? saved : record
  const row = { customerId: record.customerId, email, ...methodFields(how), usedAt: record.at }
  return newestFirst([row, ...accounts.filter(account => account.customerId !== record.customerId)])
}

// Atoms.

const storedAccountsAtom = atomWithStorage<unknown>(SAVED_ACCOUNTS_KEY, null, undefined, { getOnInit: true })
const storedSignInAtom = atomWithStorage<unknown>(SESSION_SIGN_IN_KEY, null, undefined, { getOnInit: true })

export const savedAccountsAtom = atom(get => readSavedAccounts(get(storedAccountsAtom)))

export const sessionSignInAtom = atom(
  get => readSessionSignIn(get(storedSignInAtom)),
  (_get, set, record: SessionSignIn | null) => {
    try {
      set(storedSignInAtom, record ?? RESET)
    } catch {
      // Storage refused the write (a full quota). A saved row must never fail a sign-in.
    }
  },
)

// Nothing keeps the atoms above mounted while someone is signed in, so their values can date from page load, and
// another tab may have saved an account since. The writes below start from what storage holds now.
const storage = createJSONStorage<unknown>(() => localStorage)
const storedNow = (key: string) => storage.getItem(key, null)

// Every GetMe calls this, so it writes only when the list changes, and it never throws: fetchMeAtom calls it
// inside its own try, where a throw would mark a good GetMe as failed.
export const rememberSignedInAccountAtom = atom(null, (_get, set, me: { customerId: string; email: string }) => {
  const record = readSessionSignIn(storedNow(SESSION_SIGN_IN_KEY))
  if (record?.customerId !== me.customerId || !me.email) return
  const accounts = readSavedAccounts(storedNow(SAVED_ACCOUNTS_KEY))
  const next = withSignIn(accounts, record, me.email)
  if (JSON.stringify(next) === JSON.stringify(accounts)) return
  try {
    set(storedAccountsAtom, next)
  } catch {
    // Storage refused the write (a full quota). A saved row must never fail a sign-in.
  }
})

export const forgetSavedAccountAtom = atom(null, (_get, set, customerId: string) => {
  const accounts = readSavedAccounts(storedNow(SAVED_ACCOUNTS_KEY))
  try {
    set(
      storedAccountsAtom,
      accounts.filter(account => account.customerId !== customerId),
    )
  } catch {
    // Storage refused the write; the page that asked still drops the row until it reloads.
  }
  trackFeature({ featureId: 'saved_account_forget', featureName: 'Forget a saved account' })
})
