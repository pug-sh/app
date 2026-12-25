import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  GetSubscriptionResponseSchema,
  UpdateSubscriptionResponseSchema,
} from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { getSubscription, trackFeature, updateSubscription } = vi.hoisted(() => ({
  getSubscription: vi.fn(),
  trackFeature: vi.fn(),
  updateSubscription: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { alertsRPCAtom: atom({ getSubscription, updateSubscription }) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))

const { jwtAtom } = await import('@/auth/jwt.atoms')
const { activeProjectAtom } = await import('@/data/workspace.atoms')
const { loadAlertSubscriptionAtom } = await import('./alerts.atoms')
const SettingsLayout = (await import('../settings-layout')).default
const Notifications = (await import('./index.page')).default

const acme = create(ProjectSchema, { id: 'p1', displayName: 'Acme' })
const globex = create(ProjectSchema, { id: 'p2', displayName: 'Globex' })

const answer = (subscribed: boolean, deliveryEnabled = true) =>
  create(GetSubscriptionResponseSchema, { subscribed, deliveryEnabled })
const stored = (subscribed: boolean) => create(UpdateSubscriptionResponseSchema, { subscribed })

// A call that stays open until the test lands its answer.
const held = () => {
  let resolve = (_: unknown) => {}
  const call = new Promise(done => (resolve = done))
  return { call, land: (response: unknown) => act(async () => resolve(response)) }
}

type Store = ReturnType<typeof createStore>

const HERE = '/p/p1/settings/notifications'

// In the layout, which is what asks for the choice.
const mount = async () => {
  const store = createStore()
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeProjectAtom, acme)
  const { hook, navigate } = memoryLocation({ path: HERE })
  await act(async () =>
    render(
      <Provider store={store}>
        <Router hook={hook}>
          <Route path="/p/:projectId/settings/*?">
            <SettingsLayout>
              <Notifications />
            </SettingsLayout>
          </Route>
        </Router>
      </Provider>,
    ),
  )
  return { store, visit: (path: string) => act(async () => navigate(path)) }
}

const choice = () => screen.queryByRole('switch', { name: "Email me when this project's visitors stop" })
const isOn = () => choice()?.getAttribute('aria-checked')
const isHeld = () => choice()?.hasAttribute('data-disabled')
const flip = () => act(async () => fireEvent.click(screen.getByRole('switch')))

beforeEach(() => {
  vi.resetAllMocks()
  getSubscription.mockResolvedValue(answer(true))
  updateSubscription.mockImplementation(async ({ subscribed }) => stored(subscribed))
})

describe('the alert switch', () => {
  it('shows your choice for the open project', async () => {
    await mount()

    expect(isOn()).toBe('true')
    expect(getSubscription).toHaveBeenCalledExactlyOnceWith({}, { headers: { 'x-project-id': 'p1' } })
  })

  // Off goes out as false: the field is required, so leaving it out is refused.
  it.each([
    [false, { featureId: 'alert_emails.off', featureName: 'Turn off alert emails' }],
    [true, { featureId: 'alert_emails.on', featureName: 'Turn on alert emails' }],
  ])('saves %s at once, and holds until the server has stored it', async (subscribed, feature) => {
    getSubscription.mockResolvedValue(answer(!subscribed))
    const save = held()
    updateSubscription.mockReturnValue(save.call)
    await mount()

    await flip()
    expect(updateSubscription).toHaveBeenCalledExactlyOnceWith({ subscribed }, { headers: { 'x-project-id': 'p1' } })
    expect(isOn()).toBe(`${subscribed}`)
    expect(isHeld()).toBe(true)
    expect(trackFeature).not.toHaveBeenCalled()

    await save.land(stored(subscribed))
    expect(isOn()).toBe(`${subscribed}`)
    expect(isHeld()).toBe(false)
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(feature)
  })

  it('goes back when the server refuses, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const shown = vi.spyOn(toast, 'error')
    updateSubscription.mockRejectedValue(new ConnectError('boom', Code.Internal))
    await mount()

    await flip()

    expect(shown).toHaveBeenCalledExactlyOnceWith("Couldn't save your choice")
    expect(trackFeature).not.toHaveBeenCalled()
    expect(isOn()).toBe('true')
    expect(isHeld()).toBe(false)
  })

  // Asked for before the save, so it holds the choice the save replaced.
  it('keeps a saved choice when an earlier answer lands after it', async () => {
    const earlier = held()
    const { store } = await mount()
    getSubscription.mockReturnValueOnce(earlier.call)
    act(() => void store.set(loadAlertSubscriptionAtom))

    await flip()
    await earlier.land(answer(true))

    expect(isOn()).toBe('false')
  })
})

// Leaving takes the switch down with its page, and the server hasn't answered yet.
describe('a save still running when you leave the page', () => {
  it('is what you come back to, and takes no second choice before its answer', async () => {
    const save = held()
    updateSubscription.mockReturnValue(save.call)
    const { visit } = await mount()
    await flip()
    await visit('/p/p1/overview')
    expect(choice()).toBeNull()

    await visit(HERE)
    expect(isOn()).toBe('false')
    expect(isHeld()).toBe(true)
    await flip()
    expect(updateSubscription).toHaveBeenCalledOnce()

    await save.land(stored(false))
    expect(isOn()).toBe('false')
    expect(isHeld()).toBe(false)
  })

  it.each([
    ['project', (store: Store) => store.set(activeProjectAtom, globex)],
    ['account', (store: Store) => store.set(jwtAtom, jwtFor('cust-2'))],
  ])("doesn't hold the next %s's switch", async (_, open) => {
    updateSubscription.mockReturnValue(held().call)
    const { store, visit } = await mount()
    await flip()
    await visit('/p/p1/overview')
    act(() => open(store))

    await visit(HERE)

    expect(isOn()).toBe('true')
    expect(isHeld()).toBe(false)
  })

  it('still holds its own project after a save in another', async () => {
    updateSubscription.mockReturnValueOnce(held().call)
    const { store } = await mount()
    await flip()
    await act(async () => store.set(activeProjectAtom, globex))
    await flip()

    await act(async () => store.set(activeProjectAtom, acme))

    expect(isOn()).toBe('false')
    expect(isHeld()).toBe(true)
  })
})

describe('another project', () => {
  it("shows no switch until its own answer, whatever the last project's was", async () => {
    const { store } = await mount()
    const next = held()
    getSubscription.mockReturnValueOnce(next.call)

    act(() => store.set(activeProjectAtom, globex))
    expect(choice()).toBeNull()

    await next.land(answer(false))
    expect(isOn()).toBe('false')
    expect(getSubscription).toHaveBeenLastCalledWith({}, { headers: { 'x-project-id': 'p2' } })
  })

  it("isn't given the last project's answer when that lands late", async () => {
    const late = held()
    getSubscription.mockReturnValueOnce(late.call).mockResolvedValueOnce(answer(false))
    const { store } = await mount()
    await act(async () => store.set(activeProjectAtom, globex))
    expect(isOn()).toBe('false')

    await late.land(answer(true))

    expect(isOn()).toBe('false')
  })

  it.each(['before', 'after'])("isn't touched by the last project's save landing %s its own answer", async when => {
    const save = held()
    const next = held()
    updateSubscription.mockReturnValue(save.call)
    const { store } = await mount()
    getSubscription.mockReturnValueOnce(next.call)
    await flip()
    act(() => store.set(activeProjectAtom, globex))

    if (when === 'after') await next.land(answer(true))
    await save.land(stored(false))
    if (when === 'before') await next.land(answer(true))

    expect(isOn()).toBe('true')
    expect(isHeld()).toBe(false)
  })
})

it("never shows the last account's choice to the next", async () => {
  const { store } = await mount()
  expect(isOn()).toBe('true')

  act(() => store.set(jwtAtom, jwtFor('cust-2')))

  expect(choice()).toBeNull()
})

it.each([
  ['the server sends none', () => Promise.resolve(answer(true, false))],
  ['the server is too old to', () => Promise.reject(new ConnectError('unknown service', Code.Unimplemented))],
])('says there are no alert emails where %s', async (_, reply) => {
  getSubscription.mockImplementation(reply)
  await mount()

  expect(screen.getByText("This Pug server doesn't send alert emails.")).toBeTruthy()
  expect(choice()).toBeNull()
})

it.each([
  ['a switch', () => Promise.resolve(answer(true)), 'Emails'],
  ['no switch', () => Promise.resolve(answer(true, false)), "This Pug server doesn't send alert emails."],
  ['an error', () => Promise.reject(new ConnectError('down', Code.Unavailable)), "Couldn't load your choice"],
])('marks its own text, with %s', async (_, reply, text) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  speakTestLanguage()
  getSubscription.mockImplementation(reply)
  await mount()

  expect(screen.getByText(wide(text))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

describe('a choice that could not be read', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('offers to ask again instead of a switch', async () => {
    getSubscription.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await mount()
    expect(screen.getByText("Couldn't load your choice")).toBeTruthy()
    expect(choice()).toBeNull()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))

    expect(isOn()).toBe('true')
    expect(screen.queryByText("Couldn't load your choice")).toBeNull()
  })

  it('leaves the one on screen when asking again fails', async () => {
    const { store } = await mount()
    getSubscription.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))

    await act(async () => store.set(loadAlertSubscriptionAtom))

    expect(isOn()).toBe('true')
  })
})
