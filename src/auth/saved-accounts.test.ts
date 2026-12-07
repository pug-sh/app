import { createStore } from 'jotai'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

const trackFeature = vi.hoisted(() => vi.fn())
vi.mock('@/analytics/pug', () => ({ trackFeature }))

const {
  SAVED_ACCOUNTS_KEY,
  SESSION_SIGN_IN_KEY,
  forgetSavedAccountAtom,
  readSavedAccounts,
  readSessionSignIn,
  rememberSignedInAccountAtom,
  savedAccountsAtom,
  sessionSignInAtom,
  withSignIn,
} = await import('./saved-accounts')

const link = (customerId: string, usedAt: number) => ({
  customerId,
  email: `${customerId}@acme.com`,
  method: 'magic_link' as const,
  usedAt,
})
const stored = () => JSON.parse(localStorage.getItem(SAVED_ACCOUNTS_KEY) ?? 'null')
const refuseWrites = () => {
  const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  onTestFinished(() => refusal.mockRestore())
}

describe('readSavedAccounts', () => {
  it('keeps what it can read, newest first, and drops the rest', () => {
    expect(
      readSavedAccounts([
        link('a', 1),
        { ...link('b', 3), extra: 'dropped' },
        { ...link('c', 2), method: 'passkey' }, // a method from another build
        { customerId: 'd', email: 'd@acme.com', method: 'oidc', usedAt: 4 }, // names no provider
        { ...link('', 5) },
        'junk',
      ]),
    ).toEqual([link('b', 3), link('a', 1)])
  })

  it('reads anything but a list as no accounts', () => {
    for (const value of [null, {}, 'x', 1]) expect(readSavedAccounts(value)).toEqual([])
  })

  it('keeps the newest entry per customer, and at most 5', () => {
    const read = readSavedAccounts([
      link('a', 1),
      link('a', 9),
      link('b', 2),
      link('c', 3),
      link('d', 4),
      link('e', 5),
      link('f', 1),
    ])
    expect(read.map(account => [account.customerId, account.usedAt])).toEqual([
      ['a', 9],
      ['e', 5],
      ['d', 4],
      ['c', 3],
      ['b', 2],
    ])
  })
})

describe('readSessionSignIn', () => {
  it('reads a record and refuses anything else', () => {
    const record = { customerId: 'a', method: 'oidc', connectionId: 'conn-1', at: 1 }
    expect(readSessionSignIn(record)).toEqual(record)
    expect(readSessionSignIn({ customerId: 'a', method: 'oidc', at: 1 })).toBeNull()
    expect(readSessionSignIn({ customerId: 'a', method: 'demo', at: 1 })).toBeNull()
    expect(readSessionSignIn(null)).toBeNull()
  })
})

describe('withSignIn', () => {
  const google = { customerId: 'a', email: 'a@acme.com', method: 'oidc' as const, providerId: 'google', usedAt: 1 }

  it('puts a new account first', () => {
    const record = { customerId: 'a', method: 'oidc' as const, providerId: 'google', at: 2 }
    expect(withSignIn([link('b', 1)], record, 'a@acme.com')).toEqual([{ ...google, usedAt: 2 }, link('b', 1)])
  })

  it('updates an account whose email changed instead of adding one', () => {
    expect(withSignIn([link('a', 1)], { customerId: 'a', method: 'password', at: 2 }, 'new@acme.com')).toEqual([
      { customerId: 'a', email: 'new@acme.com', method: 'password', usedAt: 2 },
    ])
  })

  it('drops the account used longest ago to keep 5', () => {
    const five = [5, 4, 3, 2, 1].map(n => link(`c${n}`, n))
    const next = withSignIn(five, { customerId: 'n', method: 'password', at: 6 }, 'n@acme.com')
    expect(next.map(account => account.customerId)).toEqual(['n', 'c5', 'c4', 'c3', 'c2'])
  })

  it('keeps the method when an invite signs a saved account in', () => {
    const invite = { customerId: 'a', method: 'magic_link' as const, invite: true, at: 3 }
    expect(withSignIn([link('b', 2), google], invite, 'a@acme.com')[0]).toEqual({ ...google, usedAt: 3 })
  })

  it('saves an email-link account when an invite signs in one with no row', () => {
    expect(withSignIn([], { customerId: 'a', method: 'magic_link', invite: true, at: 3 }, 'a@acme.com')).toEqual([
      { customerId: 'a', email: 'a@acme.com', method: 'magic_link', usedAt: 3 },
    ])
  })
})

describe('rememberSignedInAccountAtom', () => {
  it('saves the account this session signed in, and nothing for another customer', () => {
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'a', method: 'password', at: 7 })
    store.set(rememberSignedInAccountAtom, { customerId: 'b', email: 'b@acme.com' })
    expect(stored()).toBeNull()
    store.set(rememberSignedInAccountAtom, { customerId: 'a', email: 'a@acme.com' })
    expect(stored()).toEqual([{ customerId: 'a', email: 'a@acme.com', method: 'password', usedAt: 7 }])
  })

  it('saves nothing without a record or without an email', () => {
    const store = createStore()
    store.set(rememberSignedInAccountAtom, { customerId: 'a', email: 'a@acme.com' })
    store.set(sessionSignInAtom, { customerId: 'a', method: 'password', at: 7 })
    store.set(rememberSignedInAccountAtom, { customerId: 'a', email: '' })
    expect(stored()).toBeNull()
  })

  it('adds to what storage holds now, not to the list read when the page loaded', () => {
    const store = createStore()
    store.get(savedAccountsAtom)
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify([link('x', 1)]))
    store.set(sessionSignInAtom, { customerId: 'a', method: 'password', at: 7 })
    store.set(rememberSignedInAccountAtom, { customerId: 'a', email: 'a@acme.com' })
    expect(stored().map((account: { customerId: string }) => account.customerId)).toEqual(['a', 'x'])
  })

  it('reads the sign-in record storage holds now, not the one read when the page loaded', () => {
    const store = createStore()
    store.get(sessionSignInAtom)
    // Another tab's sign-in.
    localStorage.setItem(SESSION_SIGN_IN_KEY, JSON.stringify({ customerId: 'a', method: 'password', at: 7 }))
    store.set(rememberSignedInAccountAtom, { customerId: 'a', email: 'a@acme.com' })
    expect(stored()).toEqual([{ customerId: 'a', email: 'a@acme.com', method: 'password', usedAt: 7 }])
  })

  it("doesn't throw when storage refuses the writes", () => {
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'a', method: 'password', at: 7 })
    refuseWrites()
    expect(() => store.set(rememberSignedInAccountAtom, { customerId: 'a', email: 'a@acme.com' })).not.toThrow()
    expect(() => store.set(sessionSignInAtom, { customerId: 'b', method: 'password', at: 8 })).not.toThrow()
  })
})

describe('sessionSignInAtom', () => {
  it('removes the record from storage when set to null', () => {
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'a', method: 'password', at: 1 })
    expect(localStorage.getItem(SESSION_SIGN_IN_KEY)).not.toBeNull()
    store.set(sessionSignInAtom, null)
    expect(localStorage.getItem(SESSION_SIGN_IN_KEY)).toBeNull()
    expect(store.get(sessionSignInAtom)).toBeNull()
  })
})

describe('forgetSavedAccountAtom', () => {
  it('forgets an account, and reports it without the address', () => {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify([link('a', 2), link('b', 1)]))
    createStore().set(forgetSavedAccountAtom, 'a')
    expect(stored()).toEqual([link('b', 1)])
    expect(trackFeature).toHaveBeenCalledWith({
      featureId: 'saved_account_forget',
      featureName: 'Forget a saved account',
    })
  })

  it('still drops the row from the page when storage refuses the write', () => {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify([link('a', 2), link('b', 1)]))
    const store = createStore()
    refuseWrites()
    expect(() => store.set(forgetSavedAccountAtom, 'a')).not.toThrow()
    expect(store.get(savedAccountsAtom)).toEqual([link('b', 1)])
  })
})
