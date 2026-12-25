import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  AlertKind,
  type GetSubscriptionResponse,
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
const { loadAlertSubscriptionAtom } = await import('@/data/alerts.atoms')
const { activeProjectAtom } = await import('@/data/workspace.atoms')
const SettingsLayout = (await import('../settings-layout')).default
const Notifications = (await import('./index.page')).default

const acme = create(ProjectSchema, { id: 'p1', displayName: 'Acme' })
const globex = create(ProjectSchema, { id: 'p2', displayName: 'Globex' })

const email = (kind: AlertKind, subscribed: boolean, deliveryEnabled = true) => ({ kind, subscribed, deliveryEnabled })
const listing = (...subscriptions: ReturnType<typeof email>[]) =>
  create(GetSubscriptionResponseSchema, { subscriptions })
// From a server that sends the drop email alone, or none.
const answer = (subscribed: boolean, deliveryEnabled = true) =>
  listing(email(AlertKind.TRAFFIC_GAP, subscribed, deliveryEnabled), email(AlertKind.TRAFFIC_SOURCE, true, false))
const stored = (subscribed: boolean) => create(UpdateSubscriptionResponseSchema, { subscribed })

// A call that stays open until the test lands its answer.
const held = () => {
  let resolve = (_: unknown) => {}
  const call = new Promise(done => (resolve = done))
  return { call, land: (response: unknown) => act(async () => resolve(response)) }
}

type Call = { headers: { 'x-project-id': string } }
type Save = { subscribed?: boolean; choice?: { kind: AlertKind; subscribed: boolean } }

// A server that answers `first` for every project, until a save there changes it.
const serve = (first: GetSubscriptionResponse) => {
  const kept = new Map<string, GetSubscriptionResponse>()
  const read = async (_: unknown, { headers }: Call) => kept.get(headers['x-project-id']) ?? first
  const save = async ({ subscribed = false, choice }: Save, call: Call) => {
    const saved = choice ?? { kind: AlertKind.TRAFFIC_GAP, subscribed }
    const before = await read({}, call)
    kept.set(call.headers['x-project-id'], {
      ...before,
      subscribed: saved.kind === AlertKind.TRAFFIC_GAP ? saved.subscribed : before.subscribed,
      subscriptions: before.subscriptions.map(s =>
        s.kind === saved.kind ? { ...s, subscribed: saved.subscribed } : s,
      ),
    })
    return stored(saved.subscribed)
  }
  getSubscription.mockImplementation(read)
  updateSubscription.mockImplementation(save)
  return {
    save,
    // The next save is stored, and answered, when the test lands it.
    holdSave: () => {
      const { call, land } = held()
      updateSubscription.mockImplementationOnce(async (...args: Parameters<typeof save>) => {
        await call
        return save(...args)
      })
      return () => land(null)
    },
    // The next load is answered when the test lands it, with what it found when it was asked.
    holdLoad: () => {
      const { call, land } = held()
      getSubscription.mockImplementationOnce(async (...args: Parameters<typeof read>) => {
        const found = await read(...args)
        await call
        return found
      })
      return () => land(null)
    },
  }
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

const DROP = "Email me when this project's visitors stop"
const SURGE = 'Email me when a source sends far more visitors than usual'
const WEEK = 'Email me on Monday when something stood out last week'

const choice = () => screen.queryByRole('switch', { name: DROP })
const isOn = () => choice()?.getAttribute('aria-checked')
const isHeld = () => choice()?.hasAttribute('data-disabled')
const flip = () => act(async () => fireEvent.click(screen.getByRole('switch')))

let server: ReturnType<typeof serve>

beforeEach(() => {
  vi.resetAllMocks()
  server = serve(answer(true))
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
    server = serve(answer(!subscribed))
    const land = server.holdSave()
    await mount()

    await flip()
    expect(updateSubscription).toHaveBeenCalledExactlyOnceWith({ subscribed }, { headers: { 'x-project-id': 'p1' } })
    expect(isOn()).toBe(`${subscribed}`)
    expect(isHeld()).toBe(true)
    expect(trackFeature).not.toHaveBeenCalled()

    // It then asks for all of them again, which the switch doesn't wait for.
    server.holdLoad()
    await land()
    expect(getSubscription).toHaveBeenCalledTimes(2)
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
    const { store } = await mount()
    const land = server.holdLoad()
    act(() => void store.set(loadAlertSubscriptionAtom))

    await flip()
    await land()

    expect(isOn()).toBe('false')
  })
})

// Leaving takes the switch down with its page, and the server hasn't answered yet.
describe('a save still running when you leave the page', () => {
  it('is what you come back to, and takes no second choice before its answer', async () => {
    const land = server.holdSave()
    const { visit } = await mount()
    await flip()
    await visit('/p/p1/overview')
    expect(choice()).toBeNull()

    await visit(HERE)
    expect(isOn()).toBe('false')
    expect(isHeld()).toBe(true)
    await flip()
    expect(updateSubscription).toHaveBeenCalledOnce()

    await land()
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

  // Another project's answer is the one held, so the save has nothing of its own project's to change.
  it('asks again when it ends as you come back from another project', async () => {
    const landSave = server.holdSave()
    const { store } = await mount()
    await flip()
    await act(async () => store.set(activeProjectAtom, globex))
    const landEarly = server.holdLoad()
    await act(async () => store.set(activeProjectAtom, acme))

    await landSave()
    await landEarly()

    expect(isOn()).toBe('false')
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

describe('the kinds of email', () => {
  // Each switch on the page, top to bottom, as its label and whether it is on. A held one says so.
  const switches = () =>
    screen
      .queryAllByRole('switch')
      .map(s => [
        s.getAttribute('aria-label'),
        s.getAttribute('aria-checked') === 'true' ? 'on' : 'off',
        ...(s.hasAttribute('data-disabled') ? ['held'] : []),
      ])
  const flipOne = (name: string) => act(async () => fireEvent.click(screen.getByRole('switch', { name })))
  const both = (drop: boolean, surge: boolean) =>
    listing(email(AlertKind.TRAFFIC_GAP, drop), email(AlertKind.TRAFFIC_SOURCE, surge))

  it('have a switch each', async () => {
    serve(
      listing(
        email(AlertKind.TRAFFIC_GAP, true),
        email(AlertKind.TRAFFIC_SOURCE, true),
        email(AlertKind.WEEK_SUMMARY, false),
      ),
    )
    await mount()

    expect(switches()).toEqual([
      [DROP, 'on'],
      [SURGE, 'on'],
      [WEEK, 'off'],
    ])
  })

  it.each([
    [
      'the surge email',
      listing(email(AlertKind.TRAFFIC_GAP, true), email(AlertKind.TRAFFIC_SOURCE, true, false)),
      DROP,
    ],
    [
      'the drop email',
      listing(email(AlertKind.TRAFFIC_GAP, true, false), email(AlertKind.TRAFFIC_SOURCE, true)),
      SURGE,
    ],
    ['the weekly email', listing(email(AlertKind.TRAFFIC_GAP, true), email(AlertKind.WEEK_SUMMARY, true, false)), DROP],
    ['one this app has no words for', listing(email(AlertKind.TRAFFIC_GAP, true), email(99 as AlertKind, true)), DROP],
  ])('leave out %s where the server sends only the other', async (_, sent, shown) => {
    serve(sent)
    await mount()

    expect(switches()).toEqual([[shown, 'on']])
  })

  it('are chosen one at a time', async () => {
    server = serve(both(true, true))
    const land = server.holdSave()
    await mount()

    await flipOne(SURGE)
    expect(updateSubscription).toHaveBeenCalledExactlyOnceWith(
      { choice: { kind: AlertKind.TRAFFIC_SOURCE, subscribed: false } },
      { headers: { 'x-project-id': 'p1' } },
    )
    expect(switches()).toEqual([
      [DROP, 'on'],
      [SURGE, 'off', 'held'],
    ])

    await land()
    expect(switches()).toEqual([
      [DROP, 'on'],
      [SURGE, 'off'],
    ])
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
      featureId: 'surge_emails.off',
      featureName: 'Turn off surge emails',
    })
  })

  it.each([
    [true, { featureId: 'week_emails.on', featureName: 'Turn on weekly emails' }],
    [false, { featureId: 'week_emails.off', featureName: 'Turn off weekly emails' }],
  ])('save %s for the weekly email', async (subscribed, feature) => {
    serve(listing(email(AlertKind.WEEK_SUMMARY, !subscribed)))
    await mount()

    await flipOne(WEEK)

    expect(updateSubscription).toHaveBeenCalledExactlyOnceWith(
      { choice: { kind: AlertKind.WEEK_SUMMARY, subscribed } },
      { headers: { 'x-project-id': 'p1' } },
    )
    expect(switches()).toEqual([[WEEK, subscribed ? 'on' : 'off']])
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(feature)
  })

  it('both keep their choice when the answers cross', async () => {
    server = serve(both(true, true))
    const landDrop = server.holdSave()
    const landSurge = server.holdSave()
    await mount()
    await flipOne(DROP)
    await flipOne(SURGE)

    await landSurge()
    expect(switches()).toEqual([
      [DROP, 'off', 'held'],
      [SURGE, 'off'],
    ])
    await landDrop()
    expect(switches()).toEqual([
      [DROP, 'off'],
      [SURGE, 'off'],
    ])
  })

  // The save of one ends the refresh under way, which is the first to know what the link changed.
  it('keep what the link in an email changed when another is saved before the page has heard of it', async () => {
    server = serve(both(true, true))
    const { visit } = await mount()
    await visit('/p/p1/overview')
    await server.save({ subscribed: false }, { headers: { 'x-project-id': 'p1' } })
    const land = server.holdLoad()
    await visit(HERE)

    await flipOne(SURGE)
    await land()

    expect(switches()).toEqual([
      [DROP, 'off'],
      [SURGE, 'off'],
    ])
  })

  // The first project's answer is still held while the other's is on its way.
  it('both keep their choice when one is saved while another project is open', async () => {
    server = serve(both(true, true))
    const landDrop = server.holdSave()
    const landSurge = server.holdSave()
    const { store } = await mount()
    await flipOne(DROP)
    await flipOne(SURGE)
    server.holdLoad()
    await act(async () => store.set(activeProjectAtom, globex))
    await landDrop()
    const landBack = server.holdLoad()
    await act(async () => store.set(activeProjectAtom, acme))
    expect(switches()).toEqual([
      [DROP, 'off'],
      [SURGE, 'off', 'held'],
    ])

    await landSurge()
    await landBack()
    expect(switches()).toEqual([
      [DROP, 'off'],
      [SURGE, 'off'],
    ])
  })

  // It lists no kinds, and refuses a choice about one.
  it('are the drop email alone on a server from before there were kinds', async () => {
    serve(create(GetSubscriptionResponseSchema, { subscribed: true, deliveryEnabled: true }))
    await mount()
    expect(switches()).toEqual([[DROP, 'on']])

    await flipOne(DROP)
    expect(updateSubscription).toHaveBeenCalledExactlyOnceWith({ subscribed: false }, expect.anything())
    expect(switches()).toEqual([[DROP, 'off']])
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
  ['it sends only one this app has no words for', () => Promise.resolve(listing(email(99 as AlertKind, true)))],
  ['the server is too old to', () => Promise.reject(new ConnectError('unknown service', Code.Unimplemented))],
])('says there is nothing to turn on or off where %s', async (_, reply) => {
  getSubscription.mockImplementation(reply)
  await mount()

  expect(screen.getByText('There are no emails to turn on or off here.')).toBeTruthy()
  expect(choice()).toBeNull()
})

it.each([
  [
    'a switch for each kind',
    () =>
      Promise.resolve(
        listing(
          email(AlertKind.TRAFFIC_GAP, true),
          email(AlertKind.TRAFFIC_SOURCE, true),
          email(AlertKind.WEEK_SUMMARY, true),
        ),
      ),
    'Emails',
  ],
  ['no switch', () => Promise.resolve(answer(true, false)), 'There are no emails to turn on or off here.'],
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
