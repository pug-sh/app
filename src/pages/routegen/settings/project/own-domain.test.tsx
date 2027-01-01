import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EndpointKind,
  EndpointProblem,
  EndpointSchema,
  EndpointState,
} from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { COMPOSING } from '@/test/composing'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

const { list, createEndpoint, check, deleteEndpoint, server } = vi.hoisted(() => ({
  list: vi.fn(),
  createEndpoint: vi.fn(),
  check: vi.fn(),
  deleteEndpoint: vi.fn(),
  server: { url: 'https://api.pug.sh' },
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { endpointsRPCAtom: atom({ list, create: createEndpoint, check, delete: deleteEndpoint }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'proj1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'proj1' }),
  }
})
vi.mock('../server-url', () => ({
  get SERVER_URL() {
    return server.url
  },
  get IS_PUG_CLOUD() {
    return server.url === 'https://api.pug.sh'
  },
  get EVENTS_URL() {
    return server.url === 'https://api.pug.sh' ? 'https://api.pugs.dev' : server.url
  },
  get USUAL_DOMAIN() {
    return server.url === 'https://api.pug.sh' ? 'pugs.dev' : new URL(server.url).host
  },
}))
vi.mock('@/analytics/pug', () => ({ trackEvent: vi.fn(), trackFeature: vi.fn() }))

const { trackFeature } = await import('@/analytics/pug')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const OwnDomain = (await import('./own-domain')).default

const HEADERS = { headers: { 'x-project-id': 'proj1' } }
const NOW = new Date(2026, 4, 3, 14, 30)
const minutesAgo = (minutes: number) => timestampFromDate(new Date(NOW.getTime() - minutes * 60_000))
const { WAITING, READY, WORKING, QUIET, BROKEN } = EndpointState

const endpoint = (fields: MessageInitShape<typeof EndpointSchema>) =>
  create(EndpointSchema, { id: 'e1', address: 'www.example.com/data', state: WAITING, ...fields })
const waiting = endpoint({})
const ready = endpoint({ state: READY, proxy: 'cloudflare/1' })
const working = endpoint({ state: WORKING, eventTime: minutesAgo(2) })
const quiet = endpoint({ state: QUIET, eventTime: minutesAgo(3 * 24 * 60) })
const broken = endpoint({ state: BROKEN, problemTime: minutesAgo(28), problem: EndpointProblem.UNREACHABLE })

const answers = (endpoints = [waiting], unlistedProxy = false, regularChecks = true) =>
  list.mockResolvedValue({ endpoints, unlistedProxy, regularChecks })

const mount = async (role = OrgRole.ADMIN, props: { publicKey?: string } = { publicKey: 'pub_1' }) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', role }))
  await act(async () => {
    render(
      <Provider store={store}>
        <OwnDomain {...props} />
      </Provider>,
    )
  })
}

const pageText = () => document.body.textContent ?? ''
const button = (name: string | RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name })
const press = async (name: string | RegExp) => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
}
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Address of your proxy' })
const setUp = async (address: string) => {
  fireEvent.change(field(), { target: { value: address } })
  await press('Set up')
}
const comeBack = async () => {
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

// Holds an answer back until the test lets it land.
const held = <T,>() => {
  let land: (answer: T) => void = () => {}
  const answer = new Promise<T>(resolve => (land = resolve))
  return { answer, land: (value: T) => act(async () => land(value)) }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  server.url = 'https://api.pug.sh'
  answers([])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('before there is one', () => {
  it('says what it is for, by the name that events go to otherwise', async () => {
    await mount()
    expect(pageText()).toContain('send events through your own domain instead of pugs.dev.')
    expect(pageText()).toContain("Your site has to run through Cloudflare. Pick a path it doesn't use yet.")
  })

  it('names the server of a self-hosted Pug instead', async () => {
    server.url = 'https://pug.example.com'
    await mount()
    expect(pageText()).toContain('send events through your own domain instead of pug.example.com.')
    expect(pageText()).not.toContain('pugs.dev')
  })

  it('offers nothing to fill in before the answer', async () => {
    const answer = held<{ endpoints: []; unlistedProxy: boolean }>()
    list.mockReturnValue(answer.answer)
    await mount()
    expect(screen.getByText('Your own domain')).toBeTruthy()
    expect(button('Set up')).toBeNull()

    await answer.land({ endpoints: [], unlistedProxy: false })
    expect(button('Set up')).toBeTruthy()
  })

  it('is not there on a server from before proxies', async () => {
    list.mockRejectedValue(new ConnectError('HTTP 404', Code.Unimplemented))
    await mount()
    expect(pageText()).toBe('')
  })

  it('offers another try when the addresses could not be loaded', async () => {
    list.mockRejectedValueOnce(new ConnectError('refused', Code.Unknown))
    await mount()
    expect(pageText()).toContain('Failed to load the addresses')
    expect(button('Set up')).toBeNull()

    await press('Retry')
    expect(pageText()).not.toContain('Failed')
    expect(button('Set up')).toBeTruthy()
  })
})

describe('entering an address', () => {
  it.each(['www.example.com', 'www.example.com/', 'http://www.example.com/data', 'example/data', ''])(
    'asks for a path instead of sending %j',
    async address => {
      await mount()
      await setUp(address)
      expect(screen.getByRole('alert').textContent).toBe('Enter an address with a path, such as www.example.com/data')
      expect(createEndpoint).not.toHaveBeenCalled()
    },
  )

  it.each(['www.example.com/data', 'https://www.example.com/data', 'example.com/a/b', 'example.com:8443/data/'])(
    'sends %s as it was typed',
    async address => {
      createEndpoint.mockResolvedValue({ endpoint: waiting })
      await mount()
      await setUp(` ${address} `)
      expect(createEndpoint).toHaveBeenCalledExactlyOnceWith({ address, kind: EndpointKind.PROXY }, HEADERS)
    },
  )

  it('shows what to do next, and calls nothing that is not there yet', async () => {
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    await mount()
    await setUp('www.example.com/data')

    expect(pageText()).toContain('Waiting for your proxy')
    expect(pageText()).toContain('We keep checking and email you when it works')
    expect(screen.getByText('www.example.com/data/*')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(check).not.toHaveBeenCalled()
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(
      { featureId: 'own_domain.add', featureName: 'Add an own domain' },
      { endpointKind: 'proxy' },
    )
  })

  it("keeps the text and says the server's reason when it is refused", async () => {
    createEndpoint.mockRejectedValue(refusedBecause('ENDPOINT_TAKEN', Code.AlreadyExists))
    await mount()
    await setUp('www.example.com/data')

    expect(screen.getByRole('alert').textContent).toBe('This project already has this address.')
    expect(field().value).toBe('www.example.com/data')
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('keeps the field in reach until the server has answered', async () => {
    const answer = held<{ endpoint: typeof waiting }>()
    createEndpoint.mockReturnValue(answer.answer)
    answers([working])
    await mount()
    await press('Add another')
    await setUp('shop.example.com/data')
    fireEvent.keyDown(field(), { key: 'Escape' })
    // One that is disabled loses the focus, and whoever is refused has to click into it again.
    expect(field().disabled).toBe(false)
    expect(field().readOnly).toBe(true)

    await answer.land({ endpoint: endpoint({ id: 'e2', address: 'shop.example.com/data' }) })
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('adds another one below the first, until Escape', async () => {
    answers([working])
    await mount()
    expect(screen.queryByRole('textbox')).toBeNull()

    await press('Add another')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()

    await press('Add another')
    createEndpoint.mockResolvedValue({ endpoint: endpoint({ id: 'e2', address: 'shop.example.com/data' }) })
    await setUp('shop.example.com/data')
    expect(screen.getByText('www.example.com/data')).toBeTruthy()
    expect(screen.getByText('shop.example.com/data')).toBeTruthy()
  })

  it.each([
    ['before', true],
    ['after', false],
  ])('shows it once, whatever a list says that lands %s the answer', async (_, isFirst) => {
    const shop = endpoint({ id: 'e2', address: 'shop.example.com/data' })
    answers([working, endpoint({ ...quiet, id: 'e3', address: 'old.example.com/data' })])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    const answer = held<{ endpoint: typeof waiting }>()
    createEndpoint.mockReturnValue(answer.answer)
    await press('Add another')
    await setUp('shop.example.com/data')
    const listed = held<{ endpoints: (typeof waiting)[]; unlistedProxy: boolean }>()
    list.mockReturnValue(listed.answer)
    await press('Remove old.example.com/data')
    await press('Remove?')

    // The server had it by then, or not yet.
    if (isFirst) await listed.land({ endpoints: [working, shop], unlistedProxy: false })
    await answer.land({ endpoint: shop })
    if (!isFirst) await listed.land({ endpoints: [working], unlistedProxy: false })
    expect(screen.getAllByText('shop.example.com/data')).toHaveLength(1)
  })

  it.each(COMPOSING)('stays open after the Escape pressed while %s', async (_, composing) => {
    answers([working])
    await mount()
    await press('Add another')
    fireEvent.keyDown(field(), { key: 'Escape', ...composing })
    expect(field()).toBeTruthy()
  })
})

describe('events through a proxy that is not entered', () => {
  it('says so, and has Pug look at the proxy as soon as it is', async () => {
    answers([], true)
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    check.mockResolvedValue({ endpoint: ready })
    await mount()
    expect(pageText()).toContain("Events reach this project through a proxy that isn't entered here.")
    expect(pageText()).toContain('Enter its address below.')
    expect(pageText()).not.toContain('Pick a path')

    await setUp('www.example.com/data')
    expect(pageText()).not.toContain("isn't entered here")
    expect(check).toHaveBeenCalledExactlyOnceWith({ id: 'e1' }, HEADERS)
    expect(pageText()).toContain('Ready, no events yet')
  })

  it('sends whoever may not enter it to an admin', async () => {
    answers([], true)
    await mount(OrgRole.MEMBER)
    expect(pageText()).toContain('Ask an admin to enter its address.')
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})

describe('an address', () => {
  it.each([
    ['one that waits', waiting, 'Waiting for your proxy'],
    ['one that is ready', ready, 'Ready, no events yet'],
    ['one that works', working, 'Working, last event 2m ago'],
    ['one without events', quiet, 'No events since Apr 30'],
    ['one that broke today', broken, 'Not working since 14:02'],
    [
      'one that broke before today',
      endpoint({ state: BROKEN, problemTime: minutesAgo(24 * 60), problem: EndpointProblem.UNREACHABLE }),
      'Not working since May 2, 14:30',
    ],
  ])('says how %s is doing', async (_, one, words) => {
    answers([one])
    await mount()
    expect(pageText()).toContain(words)
  })

  it('promises an email only where Pug keeps checking by itself', async () => {
    answers([waiting])
    await mount()
    expect(pageText()).toContain('We keep checking and email you when it works')

    cleanup()
    answers([waiting], false, false)
    await mount()
    expect(pageText()).toContain('Once your proxy runs, press Check now.')
    expect(pageText()).not.toContain('email you')
  })

  it('leaves out a state or a problem that only a newer server knows', async () => {
    answers([endpoint({ state: 99 as EndpointState })])
    await mount()
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.getByText('www.example.com/data')).toBeTruthy()

    cleanup()
    answers([endpoint({ problem: 99 as EndpointProblem })])
    await mount()
    expect(pageText()).toContain('Waiting for your proxy')
    expect(document.querySelector('.text-negative')).toBeNull()
  })

  it.each([
    [waiting, EndpointProblem.UNREACHABLE, "We can't reach www.example.com/data yet."],
    [broken, EndpointProblem.UNREACHABLE, "We can't reach www.example.com/data."],
    [
      waiting,
      EndpointProblem.REFUSED,
      "Your site refuses Pug's check. If that is its bot protection, let /data/* through.",
    ],
    [
      waiting,
      EndpointProblem.OTHER_ANSWER,
      'Your site answers at www.example.com/data, but not the proxy. The route is missing, or it leads somewhere else.',
    ],
    [broken, EndpointProblem.OTHER_PUG, 'Your proxy sends to another Pug. Set its PUG_URL to https://api.pugs.dev.'],
    [waiting, EndpointProblem.NO_VISITOR, "Your proxy answers, but it doesn't tell Pug who the visitor is."],
    [broken, EndpointProblem.NO_VISITOR, 'Your proxy answers, but it no longer tells Pug who the visitor is.'],
  ])('says what is wrong with it (%#)', async (one, problem, words) => {
    answers([endpoint({ ...one, problem })])
    await mount()
    expect(pageText()).toContain(words)
  })

  // The single tag for a strict CSP has no second address to get the script from.
  it('tells a site that loads Pug only through it what it costs while it is down', async () => {
    const { UNREACHABLE, REFUSED, OTHER_ANSWER, OTHER_PUG, NO_VISITOR } = EndpointProblem
    const says = async (one: typeof waiting) => {
      cleanup()
      answers([one])
      await mount()
      return pageText().includes(
        "If your site loads Pug only through this proxy, new visitors aren't counted until it works again.",
      )
    }
    for (const problem of [UNREACHABLE, REFUSED, OTHER_ANSWER]) {
      expect(await says(endpoint({ ...broken, problem }))).toBe(true)
    }
    // These two still answer.
    for (const problem of [OTHER_PUG, NO_VISITOR]) expect(await says(endpoint({ ...broken, problem }))).toBe(false)
    for (const one of [endpoint({ problem: UNREACHABLE }), ready, working, quiet]) expect(await says(one)).toBe(false)
  })

  it.each([
    ['ready', ready],
    ['working', working],
  ])('makes nothing of a single call that failed while it is %s', async (_, one) => {
    answers([endpoint({ ...one, problem: EndpointProblem.UNREACHABLE, problemTime: minutesAgo(1) })])
    await mount()
    expect(pageText()).not.toContain("We can't reach")
  })

  it.each([
    ['waits', waiting, true, true],
    ['is ready', ready, false, false],
    ['works', working, false, false],
    ['gets no events any more', quiet, false, false],
    ['cannot be reached any more', broken, true, true],
    // Its route still leads to a proxy, only not to ours.
    ['is another one now', endpoint({ ...broken, problem: EndpointProblem.NO_VISITOR }), true, false],
  ])('comes with the steps that are left: one that %s', async (_, one, deploy, route) => {
    answers([one])
    await mount()
    expect(!!screen.queryByRole('link', { name: 'Deploy to Cloudflare' })).toBe(deploy)
    expect(!!screen.queryByText('www.example.com/data/*')).toBe(route)
  })

  it('leads to the proxy that Cloudflare copies', async () => {
    answers()
    await mount()
    const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'Deploy to Cloudflare' })
    expect(link.href).toBe(
      'https://deploy.workers.cloudflare.com/?url=https://github.com/pug-sh/proxy/tree/main/cloudflare',
    )
    expect(pageText()).toContain('There is nothing to fill in.')
    expect(pageText()).not.toContain('PUG_URL')
  })

  it("has the address of a self-hosted Pug entered in its proxy, and in the site's code", async () => {
    server.url = 'https://pug.example.com'
    answers([waiting, endpoint({ ...ready, id: 'e2' })])
    await mount()
    expect(pageText()).toContain('As PUG_URL, enter the address of your Pug:')
    expect(pageText()).toContain("fallbackEndpoint: 'https://pug.example.com'")
    expect(pageText()).toContain('browsers send to pug.example.com instead')
    expect(pageText()).not.toContain('pugs.dev')
  })

  it('stays out of the reach of page translators', async () => {
    answers([endpoint({ ...waiting, problem: EndpointProblem.OTHER_ANSWER })])
    await mount()
    for (const place of screen.getAllByText(/www\.example\.com/)) {
      expect(place.closest('[translate="no"]')).toBeTruthy()
    }
  })
})

describe("the site's code", () => {
  const marked = () =>
    [...document.querySelectorAll('pre .sh__line')].filter(line => line.classList.contains('bg-primary/10'))

  it('marks the two lines to add', async () => {
    answers([ready])
    await mount()
    expect(document.querySelector('pre')?.textContent).toBe(`init('proj1', {
  apiKey: 'pub_1',
  endpoint: 'https://www.example.com/data',
  fallbackEndpoint: 'https://api.pugs.dev',
})`)
    expect(marked().map(line => line.textContent?.trim())).toEqual([
      "endpoint: 'https://www.example.com/data',",
      "fallbackEndpoint: 'https://api.pugs.dev',",
    ])
  })

  it('says which SDK knows the second address, where the site brings its own', async () => {
    answers([ready])
    await mount()
    expect(pageText()).toContain(
      'If your proxy ever stops answering, browsers send to api.pugs.dev instead. That needs browser SDK 0.1.17 or later.',
    )
    await press('Script')
    expect(pageText()).toContain('browsers send to api.pugs.dev instead.')
    expect(pageText()).not.toContain('or later')
  })

  it('can be copied in a project without a public key', async () => {
    answers([ready])
    await mount(OrgRole.ADMIN, { publicKey: '' })
    expect(pageText()).toContain("apiKey: 'YOUR_PUBLIC_KEY'")
    expect(button('Copy')).toBeTruthy()
  })

  it('cannot be copied while nobody knows the public key', async () => {
    answers([ready])
    await mount(OrgRole.ADMIN, {})
    expect(document.querySelector('pre')).toBeTruthy()
    expect(button('Copy')).toBeNull()
  })

  it('is there while the site refuses only Pug, since visitors may get through', async () => {
    answers([endpoint({ ...waiting, problem: EndpointProblem.REFUSED })])
    await mount()
    expect(marked()).toHaveLength(2)
  })

  it.each([
    ['waits', waiting, 0],
    ['works', working, 0],
    ['gets no events any more', quiet, 2],
  ])('comes when there is a use for it: one that %s', async (_, one, lines) => {
    answers([one])
    await mount()
    expect(marked()).toHaveLength(lines)
  })

  describe('with a script tag', () => {
    const codes = () => [...document.querySelectorAll('pre')].map(pre => pre.textContent ?? '')

    it('is another one, which gets the script through the proxy too', async () => {
      answers([ready])
      await mount()
      expect(button('npm')?.getAttribute('aria-pressed')).toBe('true')
      expect(codes()).toHaveLength(1)

      await press('Script')
      expect(button('npm')?.getAttribute('aria-pressed')).toBe('false')
      expect(button('Script')?.getAttribute('aria-pressed')).toBe('true')
      const [loader, tag, ...others] = codes()
      expect(others).toEqual([])
      expect(loader).toMatch(/load\(\s*'https:\/\/www\.example\.com\/data\/v[\d.]+\/main\.js'/)
      expect(loader).toContain(
        "pug.init('proj1', {\n    apiKey: 'pub_1',\n    endpoint: 'https://www.example.com/data',",
      )
      expect(loader).toContain("fallbackEndpoint: 'https://api.pugs.dev'")
      expect(tag).toMatch(/src="https:\/\/www\.example\.com\/data\/v[\d.]+\/main\.js"/)
      expect(tag).toContain('data-api-key="pub_1"')
      expect(tag).toContain('data-fallback-endpoint="https://api.pugs.dev"')
      // Nobody has to look for lines in code that is new as a whole.
      expect(marked()).toEqual([])

      await press('npm')
      expect(marked()).toHaveLength(2)
    })

    it.each([
      [
        'is ready',
        ready,
        'Now add the two marked lines to your site:',
        'Now put this in place of the Pug script on your site, and keep any options of your own:',
      ],
      [
        'is refused',
        endpoint({ ...waiting, problem: EndpointProblem.REFUSED }),
        'Add the two marked lines to your site:',
        'Put this in place of the Pug script on your site, and keep any options of your own:',
      ],
      [
        'gets no events any more',
        quiet,
        'check that it still has the two marked lines:',
        'check that it still has this script:',
      ],
    ])('comes with words of its own: one that %s', async (_, one, npm, script) => {
      answers([one])
      await mount()
      expect(pageText()).toContain(npm)
      expect(pageText()).not.toContain(script)

      await press('Script')
      expect(pageText()).toContain(script)
      expect(pageText()).not.toContain(npm)
    })

    it('says what a dead proxy means for each of the two', async () => {
      answers([ready])
      await mount()
      expect(pageText()).not.toContain('This one loads only through your proxy.')
      await press('Script')
      expect(pageText()).toContain('If your proxy ever stops answering, browsers send to api.pugs.dev instead.')
      expect(pageText()).toContain('This one loads only through your proxy.')
    })

    it('cannot be copied while nobody knows the public key', async () => {
      answers([ready])
      await mount(OrgRole.ADMIN, {})
      await press('Script')
      expect(codes()).toHaveLength(2)
      expect(button('Copy')).toBeNull()
    })

    it('falls back to the server of a self-hosted Pug', async () => {
      server.url = 'https://pug.example.com'
      answers([ready])
      await mount()
      await press('Script')
      const [loader, tag] = codes()
      expect(loader).toContain("fallbackEndpoint: 'https://pug.example.com'")
      expect(tag).toContain('data-fallback-endpoint="https://pug.example.com"')
      expect(pageText()).not.toContain('api.pugs.dev')
    })
  })
})

describe('checking', () => {
  it('shows what Pug found', async () => {
    answers()
    await mount()
    check.mockResolvedValueOnce({ endpoint: endpoint({ problem: EndpointProblem.UNREACHABLE }) })
    await press('Check now')
    expect(check).toHaveBeenCalledExactlyOnceWith({ id: 'e1' }, HEADERS)
    expect(pageText()).toContain("We can't reach www.example.com/data yet.")

    check.mockResolvedValueOnce({ endpoint: ready })
    await press('Check now')
    expect(pageText()).toContain('Ready, no events yet')
    expect(button('Check now')).toBeNull()
  })

  it('drops an address that somebody else has removed', async () => {
    answers()
    await mount()
    check.mockRejectedValue(refusedBecause('ENDPOINT_NOT_FOUND', Code.NotFound))
    answers([])
    await press('Check now')
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('This address was already removed.')
    expect(screen.queryByText('www.example.com/data')).toBeNull()
  })

  it.each([
    ['before', true],
    ['after', false],
  ])('keeps what it found and what a list from before it says: one that lands %s the list', async (_, isFirst) => {
    answers([waiting, endpoint({ ...quiet, id: 'e2', address: 'old.example.com/data' })])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    const listed = held<{ endpoints: (typeof waiting)[]; unlistedProxy: boolean }>()
    list.mockReturnValue(listed.answer)
    await press('Remove old.example.com/data')
    await press('Remove?')
    const found = held<{ endpoint: typeof waiting }>()
    check.mockReturnValue(found.answer)
    await press('Check now')

    // Somebody else has added the second one.
    const added = endpoint({ id: 'e3', address: 'shop.example.com/data' })
    const landings = [
      () => found.land({ endpoint: ready }),
      () => listed.land({ endpoints: [waiting, added], unlistedProxy: false }),
    ]
    for (const land of isFirst ? landings : landings.reverse()) await land()
    expect(pageText()).toContain('Ready, no events yet')
    expect(screen.getByText('shop.example.com/data')).toBeTruthy()
  })

  it('gives way to a list that is newer', async () => {
    answers([waiting, endpoint({ ...quiet, id: 'e2', address: 'old.example.com/data' })])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    check.mockResolvedValue({ endpoint: endpoint({ problem: EndpointProblem.UNREACHABLE }) })
    await press('Check now')
    expect(pageText()).toContain("We can't reach www.example.com/data yet.")

    answers([working])
    await press('Remove old.example.com/data')
    await press('Remove?')
    expect(pageText()).toContain('Working, last event 2m ago')
  })

  it('happens by itself when somebody comes back, and brings only good news', async () => {
    answers()
    await mount()
    check.mockResolvedValueOnce({ endpoint: endpoint({ problem: EndpointProblem.OTHER_ANSWER }) })
    await comeBack()
    expect(check).toHaveBeenCalledExactlyOnceWith({ id: 'e1' }, HEADERS)
    expect(pageText()).not.toContain('The route is missing')

    check.mockRejectedValueOnce(new ConnectError('refused', Code.Unknown))
    await comeBack()
    expect(toast.error).not.toHaveBeenCalled()

    check.mockResolvedValueOnce({ endpoint: ready })
    await comeBack()
    expect(pageText()).toContain('Ready, no events yet')
  })

  it('says what a look that is on its way already finds', async () => {
    answers()
    await mount()
    const found = held<{ endpoint: typeof waiting }>()
    check.mockReturnValue(found.answer)
    await comeBack()
    await press('Check now')
    expect(check).toHaveBeenCalledOnce()
    expect(button('Check now')?.disabled).toBe(true)

    await found.land({ endpoint: endpoint({ problem: EndpointProblem.UNREACHABLE }) })
    expect(pageText()).toContain("We can't reach www.example.com/data yet.")
    expect(button('Check now')?.disabled).toBe(false)

    check.mockResolvedValue({ endpoint: ready })
    await press('Check now')
    expect(pageText()).toContain('Ready, no events yet')
  })

  it('is read out, but not the time of the last event, which moves on every minute', async () => {
    const readOut = () => screen.queryAllByRole('status').map(place => place.textContent)
    answers()
    await mount()
    check.mockResolvedValueOnce({ endpoint: endpoint({ problem: EndpointProblem.UNREACHABLE }) })
    await press('Check now')
    expect(readOut()).toEqual(['Waiting for your proxy', "We can't reach www.example.com/data yet."])

    check.mockResolvedValueOnce({ endpoint: working })
    await press('Check now')
    expect(pageText()).toContain('Working, last event 2m ago')
    expect(readOut()).toEqual([])
  })

  it.each([
    ['a proxy that works', OrgRole.ADMIN, working],
    ['somebody who may not', OrgRole.MEMBER, waiting],
  ])('leaves %s alone', async (_, role, one) => {
    answers([one])
    await mount(role)
    await comeBack()
    expect(check).not.toHaveBeenCalled()
  })
})

describe('removing', () => {
  it('asks in the row', async () => {
    answers([quiet])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    await press('Remove www.example.com/data')
    expect(deleteEndpoint).not.toHaveBeenCalled()

    answers([])
    await press('Remove?')
    expect(deleteEndpoint).toHaveBeenCalledExactlyOnceWith({ id: 'e1' }, HEADERS)
    expect(screen.queryByText('www.example.com/data')).toBeNull()
    expect(button('Set up')).toBeTruthy()
  })

  it('warns when that would make all visitors one', async () => {
    answers([working])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    await press('Remove www.example.com/data')
    expect(button('Remove?')).toBeNull()
    expect(pageText()).toContain('Otherwise all visitors seem to be where the proxy is')

    await press('Keep it')
    expect(pageText()).not.toContain('Otherwise')
    expect(deleteEndpoint).not.toHaveBeenCalled()

    await press('Remove www.example.com/data')
    await press('Remove anyway')
    expect(deleteEndpoint).toHaveBeenCalledExactlyOnceWith({ id: 'e1' }, HEADERS)
  })

  it('has nothing to warn of while the project has another', async () => {
    answers([working, endpoint({ ...working, id: 'e2', address: 'shop.example.com/data' })])
    await mount()
    await press('Remove shop.example.com/data')
    expect(button('Remove?')).toBeTruthy()
    expect(pageText()).not.toContain('Otherwise')
  })

  it('says that events still come through it, also while Pug calls it', async () => {
    answers([waiting])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    const found = held<{ endpoint: typeof waiting }>()
    check.mockReturnValue(found.answer)
    await press('Check now')
    const listed = held<{ endpoints: []; unlistedProxy: boolean }>()
    list.mockReturnValue(listed.answer)
    await press('Remove www.example.com/data')
    await press('Remove?')

    await found.land({ endpoint: waiting })
    await listed.land({ endpoints: [], unlistedProxy: true })
    expect(pageText()).toContain("Events reach this project through a proxy that isn't entered here.")
    expect(screen.queryByText('www.example.com/data')).toBeNull()
  })

  it('keeps the others when they could not be loaded again, and offers another try', async () => {
    answers([quiet, endpoint({ ...quiet, id: 'e2', address: 'shop.example.com/data' })])
    deleteEndpoint.mockResolvedValue({})
    await mount()
    list.mockRejectedValueOnce(new ConnectError('refused', Code.Unknown))
    await press('Remove shop.example.com/data')
    await press('Remove?')
    expect(pageText()).toContain('Failed to load the addresses')
    expect(screen.getByText('www.example.com/data')).toBeTruthy()

    answers([working])
    await press('Retry')
    expect(pageText()).not.toContain('Failed')
    expect(pageText()).toContain('Working, last event 2m ago')
  })

  it('keeps the address until it is gone, and when that fails', async () => {
    answers([quiet])
    const refused = held<void>()
    deleteEndpoint.mockReturnValue(
      refused.answer.then(() => {
        throw new ConnectError('refused', Code.Unknown)
      }),
    )
    await mount()
    await press('Remove www.example.com/data')
    await press('Remove?')
    expect(screen.getByText('www.example.com/data')).toBeTruthy()

    await refused.land()
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('Failed to remove the address')
    expect(screen.getByText('www.example.com/data')).toBeTruthy()
    expect(trackFeature).not.toHaveBeenCalled()
  })
})

describe('without the rights of an admin', () => {
  it('has no section before there is an address', async () => {
    await mount(OrgRole.MEMBER)
    expect(pageText()).toBe('')
  })

  it.each([
    ['members', OrgRole.MEMBER],
    ['viewers', OrgRole.VIEWER],
  ])('shows %s how the addresses are doing, and no way to change them', async (_, role) => {
    answers([waiting])
    await mount(role)
    expect(within(screen.getByRole('status')).getByText('Waiting for your proxy')).toBeTruthy()
    for (const name of ['Check now', 'Add another', 'Remove www.example.com/data']) expect(button(name)).toBeNull()
  })
})

it('has every text marked for translation', async () => {
  speakTestLanguage()
  const problems = [
    EndpointProblem.UNREACHABLE,
    EndpointProblem.REFUSED,
    EndpointProblem.OTHER_ANSWER,
    EndpointProblem.OTHER_PUG,
    EndpointProblem.NO_VISITOR,
  ]
  answers(
    [
      ready,
      working,
      quiet,
      ...problems.flatMap(problem => [endpoint({ ...waiting, problem }), endpoint({ ...broken, problem })]),
    ].map((one, i) => endpoint({ ...one, id: `e${i}` })),
  )
  await mount()
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Ａｄｄ ａｎｏｔｈｅｒ' })))
  for (const tab of screen.getAllByRole('button', { name: 'Ｓｃｒｉｐｔ' }).slice(1))
    await act(async () => void fireEvent.click(tab))
  // The address in the names of the buttons that remove it.
  expect(unmarkedTexts()).toEqual(['www.example.com/data'])
})
