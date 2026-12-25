import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { GrantSchema, ListGrantsResponseSchema } from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { getMe, listGrants, revokeGrant, setPassword } = vi.hoisted(() => ({
  getMe: vi.fn(),
  listGrants: vi.fn(),
  revokeGrant: vi.fn(),
  setPassword: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    authRPCAtom: atom({}),
    customersRPCAtom: atom({ getMe, setPassword }),
    mcpGrantsRPCAtom: atom({ listGrants, revokeGrant }),
  }
})
// Pug Cloud's page has the most text: only it links to the listings.
vi.mock('../server-url', () => ({ SERVER_URL: 'https://api.pug.sh', IS_PUG_CLOUD: true }))

const { jwtAtom } = await import('@/auth/jwt.atoms')
const Account = (await import('./index.page')).default

const time = timestampFromDate(new Date('2026-12-20T10:00:00Z'))
const claude = create(GrantSchema, {
  id: 'g1',
  clientHost: 'claude.ai',
  clientName: 'Claude',
  orgs: [{ id: 'o1', displayName: 'Acme' }],
  createTime: time,
  lastUsedTime: time,
})

const mount = async () => {
  speakTestLanguage()
  const store = createStore()
  store.set(jwtAtom, jwtFor('cust-1'))
  await act(async () =>
    render(
      <Provider store={store}>
        <Account />
      </Provider>,
    ),
  )
}

const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name: wide(name) })))
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(wide(label)), { target: { value } })

// The apps' names are the same in every language, and the URL is a value in its button's label.
const NAMES = ['Claude', 'ChatGPT', ': https://api.pug.sh/mcp']

beforeEach(() => {
  vi.resetAllMocks()
  getMe.mockResolvedValue({ customerId: 'cust-1', email: 'ada@example.com', emailVerified: true })
  listGrants.mockResolvedValue(create(ListGrantsResponseSchema, { oauthEnabled: true, grants: [claude] }))
})

it('marks its own text', async () => {
  await mount()

  expect(screen.getByText('ada@example.com')).toBeTruthy()
  expect(screen.getByText('claude.ai')).toBeTruthy()
  expect(screen.getByRole('link', { name: wide("Pug in Claude's directory") })).toBeTruthy()
  // The host in the label of its Disconnect button.
  expect(unmarkedTexts()).toEqual([...NAMES, 'claude.ai'])
})

it('marks the password form, and what it refuses', async () => {
  await mount()
  await press('Set password')
  type('New password', 'short')
  await press('Show password')
  await press('Set password')

  expect(screen.getByText(wide('Password must be at least 6 characters'))).toBeTruthy()
  expect(screen.getByText(wide('Please confirm your password'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([...NAMES, 'claude.ai'])

  type('New password', 'long enough')
  type('Confirm password', 'another one')
  await press('Set password')
  expect(screen.getByText(wide('Passwords do not match'))).toBeTruthy()
  expect(setPassword).not.toHaveBeenCalled()

  type('Confirm password', 'long enough')
  await press('Set password')
  expect(setPassword).toHaveBeenCalledExactlyOnceWith({ password: 'long enough' })
  expect(screen.getByRole('status').textContent).toBe(wide('Password updated'))
})

it('marks a connection being disconnected, and says in the language that it could not be', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const shown = vi.spyOn(toast, 'error')
  revokeGrant.mockRejectedValue(new ConnectError('boom', Code.Internal))
  await mount()
  fireEvent.click(screen.getByRole('button', { name: `${wide('Disconnect')} claude.ai` }))
  expect(unmarkedTexts()).toEqual(NAMES)

  await press('Disconnect?')

  expect(shown).toHaveBeenCalledExactlyOnceWith(`${wide("Couldn't disconnect")} claude.ai`)
})

it.each([
  ['no app is connected', () => Promise.resolve({ oauthEnabled: true, grants: [] }), 'No apps are connected.'],
  [
    'the list could not be loaded',
    () => Promise.reject(new ConnectError('down', Code.Unavailable)),
    "Couldn't load your connected apps",
  ],
])('marks its text when %s', async (_, reply, text) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  listGrants.mockImplementation(reply)
  await mount()

  expect(screen.getByText(wide(text))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(NAMES)
})
