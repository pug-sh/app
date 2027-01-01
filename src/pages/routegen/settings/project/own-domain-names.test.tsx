import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { list, createEndpoint, check, deleteEndpoint, getBillingStatus } = vi.hoisted(() => ({
  list: vi.fn(),
  createEndpoint: vi.fn(),
  check: vi.fn(),
  deleteEndpoint: vi.fn(),
  getBillingStatus: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    endpointsRPCAtom: atom({ list, create: createEndpoint, check, delete: deleteEndpoint }),
    billingRPCAtom: atom({ getBillingStatus }),
    usageRPCAtom: atom({ getUsage: async () => ({}) }),
  }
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
  IS_PUG_CLOUD: true,
  EVENTS_URL: 'https://api.pugs.dev',
  USUAL_DOMAIN: 'pugs.dev',
}))
vi.mock('@/analytics/pug', () => ({ trackEvent: vi.fn(), trackFeature: vi.fn() }))

const { trackFeature } = await import('@/analytics/pug')
const { loadBillingAtom } = await import('@/data/billing.atoms')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const OwnDomain = (await import('./own-domain')).default

const HEADERS = { headers: { 'x-project-id': 'proj1' } }
const NOW = new Date(2026, 4, 3, 14, 30)
const minutesAgo = (minutes: number) => timestampFromDate(new Date(NOW.getTime() - minutes * 60_000))
const { WAITING, SECURING, READY, WORKING, QUIET, BROKEN } = EndpointState
const {
  UNREACHABLE,
  REFUSED,
  OTHER_ANSWER,
  OTHER_PUG,
  NO_RECORD,
  OTHER_TARGET,
  PROXIED,
  CERTIFICATE,
  CAA,
  NAME_REFUSED,
  INTERNAL,
} = EndpointProblem
const NEWER = 99 as EndpointProblem

const TARGET = 'k7f2m9qx4d.example.net'
const RECORD = ['CNAME', 'data.example.com', TARGET]
const endpoint = (fields: MessageInitShape<typeof EndpointSchema>) =>
  create(EndpointSchema, {
    id: 'n1',
    address: 'data.example.com',
    kind: EndpointKind.NAME,
    target: TARGET,
    state: WAITING,
    ...fields,
  })
const waiting = endpoint({})
const securing = (problem?: EndpointProblem) => endpoint({ state: SECURING, problem })
const ready = endpoint({ state: READY })
const working = endpoint({ state: WORKING, eventTime: minutesAgo(2) })
const quiet = endpoint({ state: QUIET, eventTime: minutesAgo(3 * 24 * 60) })
const broken = (problem: EndpointProblem, foundTarget?: string) =>
  endpoint({ state: BROKEN, problemTime: minutesAgo(28), problem, foundTarget })
const proxy = create(EndpointSchema, {
  id: 'p1',
  address: 'www.example.com/data',
  kind: EndpointKind.PROXY,
  state: WAITING,
})

type Answer = {
  endpoints?: (typeof waiting)[]
  unlistedProxy?: boolean
  regularChecks?: boolean
  namesEnabled?: boolean
  namesNeedPlan?: boolean
}
const answerOf = (answer: Answer = {}): Required<Answer> => ({
  endpoints: [],
  unlistedProxy: false,
  regularChecks: true,
  namesEnabled: true,
  namesNeedPlan: false,
  ...answer,
})
const answers = (answer?: Answer) => list.mockResolvedValue(answerOf(answer))

const mount = async (role = OrgRole.ADMIN) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', role }))
  await act(async () => {
    render(
      <Provider store={store}>
        <OwnDomain publicKey="pub_1" />
      </Provider>,
    )
  })
  return store
}

const pageText = () => document.body.textContent ?? ''
const button = (name: string | RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name })
const press = async (name: string | RegExp) => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
}
const way = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) })
const pick = async (name: string) => {
  await act(async () => void fireEvent.click(way(name)))
}
const field = () => screen.getByRole<HTMLInputElement>('textbox')
const setUp = async (address: string) => {
  fireEvent.change(field(), { target: { value: address } })
  await press('Set up')
}
// What the lines of the DNS record say, in their order.
const record = () =>
  screen
    .queryAllByRole('button', { name: /^Copy (Type|Name|Target)$/ })
    .map(line => line.parentElement?.querySelector('code')?.textContent)
const codes = () => [...document.querySelectorAll('pre')].map(pre => pre.textContent ?? '')
const wait = async (seconds: number) => {
  await act(async () => void vi.advanceTimersByTime(seconds * 1000))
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
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  answers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// What happy-dom can't see is that it is as high as the form.
it('has room for the two ways before the server answers, if it had them the last time', async () => {
  const room = () => document.querySelector('[data-slot="skeleton"] > .invisible fieldset')
  const open = async () => {
    cleanup()
    const listed = held<Required<Answer>>()
    list.mockReturnValue(listed.answer)
    await mount()
    return (answer: Answer) => listed.land(answerOf(answer))
  }

  let answer = await open()
  expect(room()).toBeNull()
  await answer({ namesEnabled: true })
  expect(way('A new name')).toBeTruthy()

  answer = await open()
  expect(room()).toBeTruthy()
  expect(room()?.textContent).not.toContain('Comes with a paid plan.')
  expect(pageText()).toContain("Pick a name you don't use yet.")
  await answer({ namesNeedPlan: true })

  answer = await open()
  expect(room()?.textContent).toContain('Comes with a paid plan.')
  expect(pageText()).toContain("Pick a path your site doesn't use yet.")
  await answer({ namesEnabled: false })
  expect(room()).toBeNull()

  await open()
  expect(room()).toBeNull()
})

describe('picking a way', () => {
  it('starts with a name', async () => {
    await mount()
    expect(way('A new name').checked).toBe(true)
    expect(way('A path on your site').checked).toBe(false)
    expect(field().placeholder).toBe('data.example.com')
    expect(pageText()).toContain("Pick a name you don't use yet.")
  })

  it('has a proxy for a path on the site', async () => {
    createEndpoint.mockResolvedValue({ endpoint: proxy })
    await mount()
    await pick('A path on your site')
    expect(field().placeholder).toBe('www.example.com/data')
    expect(pageText()).toContain("Pick a path your site doesn't use yet.")

    await setUp('www.example.com/data')
    expect(createEndpoint).toHaveBeenCalledExactlyOnceWith(
      { address: 'www.example.com/data', kind: EndpointKind.PROXY },
      HEADERS,
    )
    expect(pageText()).toContain('Waiting for your proxy')
    expect(check).not.toHaveBeenCalled()
  })

  it('is left out where the server runs no names', async () => {
    answers({ namesEnabled: false })
    await mount()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(field().placeholder).toBe('www.example.com/data')
    expect(pageText()).toContain("Your site has to run through Cloudflare. Pick a path it doesn't use yet.")

    await setUp('data.example.com')
    expect(screen.getByRole('alert').textContent).toBe('Enter an address with a path, such as www.example.com/data')
  })

  it('starts with the path where events come through a proxy already', async () => {
    answers({ unlistedProxy: true })
    await mount()
    expect(way('A path on your site').checked).toBe(true)
    // That proxy has its path.
    expect(pageText()).not.toContain('Pick a path')
  })

  it('has the field for that proxy open beside a name', async () => {
    answers({ endpoints: [working], unlistedProxy: true })
    await mount()
    expect(pageText()).toContain('Enter its address below.')
    expect(way('A path on your site').checked).toBe(true)
  })

  it('still misses that proxy once a name is entered', async () => {
    answers({ unlistedProxy: true })
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    check.mockResolvedValue({ endpoint: waiting })
    await mount()
    await pick('A new name')
    await setUp('data.example.com')
    expect(pageText()).toContain('Waiting for DNS')
    expect(pageText()).toContain("isn't entered here")
    // The form stays open for it, as new.
    expect(field().value).toBe('')
    expect(way('A path on your site').checked).toBe(true)
    await act(async () => void fireEvent.change(field(), { target: { value: 'w' } }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['ENDPOINT_ADDRESS_INVALID', Code.InvalidArgument, 'Enter an address with a path, such as www.example.com/data'],
    [
      'ENDPOINT_LIMIT_REACHED',
      Code.ResourceExhausted,
      'A project can have at most 20 addresses. Remove one to add another.',
    ],
  ])('says why the server refuses a path: %s', async (reason, code, words) => {
    createEndpoint.mockRejectedValue(refusedBecause(reason, code))
    await mount()
    await pick('A path on your site')
    await setUp('www.example.com/data')
    expect(screen.getByRole('alert').textContent).toBe(words)
  })

  it('takes a complaint back, and keeps what was typed', async () => {
    createEndpoint.mockResolvedValue({ endpoint: proxy })
    await mount()
    await setUp('www.example.com/data')
    expect(screen.getByRole('alert')).toBeTruthy()

    await pick('A path on your site')
    expect(screen.queryByRole('alert')).toBeNull()
    await press('Set up')
    expect(createEndpoint).toHaveBeenCalledExactlyOnceWith(
      { address: 'www.example.com/data', kind: EndpointKind.PROXY },
      HEADERS,
    )
  })
})

describe('entering a name', () => {
  const RULE =
    "Enter a name below your domain, without a path, such as data.example.com. It can't be one where your site is, such as www.example.com."

  it.each([
    'example.com',
    'www.example.com',
    'https://www.example.com',
    'data.example.com/x',
    'data.example.com:8443',
    'http://data.example.com',
    'data .example.com',
    '',
  ])('asks for another one instead of sending %j', async address => {
    await mount()
    await setUp(address)
    expect(screen.getByRole('alert').textContent).toBe(RULE)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it.each([
    'data.example.com',
    'https://data.example.com/',
    'Data.Example.com.',
    'data.shop.example.co.uk',
    'data.bücher.example',
  ])('sends %s as it was typed', async address => {
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    check.mockResolvedValue({ endpoint: waiting })
    await mount()
    await setUp(` ${address} `)
    expect(createEndpoint).toHaveBeenCalledExactlyOnceWith({ address, kind: EndpointKind.NAME }, HEADERS)
  })

  it.each([
    ['ENDPOINT_ADDRESS_INVALID', Code.InvalidArgument, RULE],
    [
      'ENDPOINT_LIMIT_REACHED',
      Code.ResourceExhausted,
      'An organization can have at most 10 names, in all its projects together. Remove one to add another.',
    ],
    ['ENDPOINT_TAKEN', Code.AlreadyExists, 'This project already has this address.'],
  ])('says why the server refuses it: %s', async (reason, code, words) => {
    createEndpoint.mockRejectedValue(refusedBecause(reason, code))
    await mount()
    await setUp('data.example.com')
    expect(screen.getByRole('alert').textContent).toBe(words)
    expect(field().value).toBe('data.example.com')
    expect(list).toHaveBeenCalledOnce()
  })

  it('shows the record to add, and has Pug look at the name at once', async () => {
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    const found = held<{ endpoint: typeof waiting }>()
    check.mockReturnValue(found.answer)
    await mount()
    await setUp('data.example.com')
    expect(pageText()).toContain('Waiting for DNS')
    expect(record()).toEqual(RECORD)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(check).toHaveBeenCalledExactlyOnceWith({ id: 'n1' }, HEADERS)
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(
      { featureId: 'own_domain.add', featureName: 'Add an own domain' },
      { endpointKind: 'name' },
    )

    // Another project of the organization has it already.
    await found.land({ endpoint: ready })
    expect(pageText()).toContain('Ready, no events yet')
  })

  it('makes nothing of it when that look fails', async () => {
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    check.mockRejectedValue(new ConnectError('refused', Code.Unknown))
    await mount()
    await setUp('data.example.com')
    expect(check).toHaveBeenCalledOnce()
    expect(toast.error).not.toHaveBeenCalled()
    expect(pageText()).toContain('Waiting for DNS')
  })
})

describe('without a paid plan', () => {
  const plans = () => screen.queryByRole<HTMLAnchorElement>('link', { name: 'View plans →' })
  const oneOfEach = [working, create(EndpointSchema, { ...proxy, state: WORKING, eventTime: minutesAgo(2) })]

  beforeEach(() => {
    answers({ namesNeedPlan: true })
  })

  it('shows what a name is and how to get one, and has the path picked', async () => {
    await mount()
    expect(way('A new name').disabled).toBe(true)
    expect(way('A new name').checked).toBe(false)
    expect(pageText()).toContain('You add one DNS record. Pug runs the rest.')
    expect(pageText()).toContain('Comes with a paid plan.')
    expect(plans()?.getAttribute('href')).toBe('/p/proj1/settings/billing')

    expect(way('A path on your site').disabled).toBe(false)
    expect(way('A path on your site').checked).toBe(true)
    expect(field().placeholder).toBe('www.example.com/data')
    expect(pageText()).toContain("Pick a path your site doesn't use yet.")
  })

  it('takes a path as ever', async () => {
    createEndpoint.mockResolvedValue({ endpoint: proxy })
    await mount()
    await setUp('www.example.com/data')
    expect(createEndpoint).toHaveBeenCalledExactlyOnceWith(
      { address: 'www.example.com/data', kind: EndpointKind.PROXY },
      HEADERS,
    )
  })

  it('counts who looks at the plans from here', async () => {
    await mount()
    await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'View plans →' })))
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
      featureId: 'billing.own_domain',
      featureName: 'Plans from own domain',
    })
  })

  it('leaves a name alone that is there, and says what it takes before another one', async () => {
    answers({ namesNeedPlan: true, endpoints: [working] })
    await mount()
    expect(pageText()).toContain('Working, last event 2m ago')
    expect(pageText()).not.toContain('paid plan')

    await press('Add another')
    expect(way('A new name').disabled).toBe(true)
    expect(way('A path on your site').checked).toBe(true)
    expect(plans()).toBeTruthy()
  })

  it('says before a name goes that it takes a plan to have it back, and nothing of the kind about a proxy', async () => {
    answers({ namesNeedPlan: true, endpoints: oneOfEach })
    await mount()
    await press('Remove data.example.com')
    expect(pageText()).toContain("You'd need a paid plan to add it again.")
    await press('Keep it')
    expect(pageText()).not.toContain('paid plan')

    await press('Remove www.example.com/data')
    expect(pageText()).toContain('Otherwise all visitors seem to be where the proxy is')
    expect(pageText()).not.toContain('paid plan')
  })

  // The banner above the page says that the org has names without one, by an answer that is kept for two minutes.
  it('asks for the billing status again once a name is gone, and only then', async () => {
    deleteEndpoint.mockResolvedValue({})
    getBillingStatus.mockResolvedValue({})
    answers({ namesNeedPlan: true, endpoints: oneOfEach })
    const store = await mount()
    await act(() => store.set(loadBillingAtom))
    await press('Remove www.example.com/data')
    await press('Remove anyway')
    expect(getBillingStatus).toHaveBeenCalledOnce()

    await press('Remove data.example.com')
    await press('Remove anyway')
    expect(deleteEndpoint).toHaveBeenCalledTimes(2)
    expect(getBillingStatus).toHaveBeenCalledTimes(2)
  })

  it('says so if the plan has ended since the page was opened', async () => {
    answers()
    createEndpoint.mockRejectedValue(refusedBecause('ENDPOINT_NAME_NEEDS_PLAN', Code.FailedPrecondition))
    await mount()
    await pick('A path on your site')
    await pick('A new name')
    expect(plans()).toBeNull()

    answers({ namesNeedPlan: true })
    await setUp('data.example.com')
    expect(screen.getByRole('alert').textContent).toBe('Names on your own domain come with a paid plan.')
    expect(field().value).toBe('data.example.com')
    expect(way('A new name').disabled).toBe(true)
    expect(way('A path on your site').checked).toBe(true)
    expect(plans()).toBeTruthy()
  })

  it('offers a name as soon as somebody comes back with a plan', async () => {
    await mount()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await comeBack()
    expect(list).toHaveBeenCalledOnce()

    answers()
    hidden.mockReturnValue(false)
    await comeBack()
    expect(list).toHaveBeenCalledTimes(2)
    expect(way('A new name').disabled).toBe(false)
    expect(way('A new name').checked).toBe(true)
    expect(plans()).toBeNull()

    // With one there is nothing to ask for.
    await comeBack()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('leaves a path a path that somebody had typed before they came back with a plan', async () => {
    createEndpoint.mockResolvedValue({ endpoint: proxy })
    await mount()
    fireEvent.change(field(), { target: { value: 'www.example.com/data' } })
    answers()
    await comeBack()
    expect(way('A new name').disabled).toBe(false)
    expect(way('A path on your site').checked).toBe(true)

    await press('Set up')
    expect(createEndpoint).toHaveBeenCalledExactlyOnceWith(
      { address: 'www.example.com/data', kind: EndpointKind.PROXY },
      HEADERS,
    )
  })
})

describe('a name', () => {
  it.each([
    ['waits for its record', waiting, 'Waiting for DNS'],
    ['waits for its certificate', securing(), 'Getting a certificate'],
    ['may not have a certificate yet', securing(CAA), 'Getting a certificate'],
    ['is held up by something newer than this build', securing(NEWER), 'Getting a certificate'],
    ['is not taken by Cloudflare', securing(NAME_REFUSED), 'Not working yet'],
    ['is held up by Pug itself', securing(INTERNAL), 'Not working yet'],
    ["is held up in the customer's own account", securing(REFUSED), 'Not working yet'],
    ['is ready', ready, 'Ready, no events yet'],
    ['works', working, 'Working, last event 2m ago'],
    ['gets no events any more', quiet, 'No events since Apr 30'],
    ['lost its record', broken(NO_RECORD), 'Not working since 14:02'],
  ])('that %s says so', async (_, one, words) => {
    answers({ endpoints: [one] })
    await mount()
    expect(pageText()).toContain(words)
  })

  it.each([
    [NO_RECORD, '', "We can't see the record yet. A new one can take a few minutes, sometimes hours."],
    [
      OTHER_TARGET,
      'shops.example.net',
      'data.example.com leads to shops.example.net now. If nothing else uses it, give it the record above instead. Otherwise pick another name.',
    ],
    [OTHER_TARGET, '192.0.2.7', 'data.example.com leads to 192.0.2.7 now.'],
    [
      OTHER_TARGET,
      '',
      'data.example.com leads somewhere else now. If nothing else uses it, give it the record above instead. Otherwise pick another name.',
    ],
    [
      PROXIED,
      '',
      "The record goes through Cloudflare's proxy, so we can't see where it leads. If it's the one above, set it to DNS only. If something else uses this name, pick another one.",
    ],
  ])('says what Pug sees of its record (%#)', async (problem, foundTarget, words) => {
    answers({ endpoints: [endpoint({ problem, foundTarget })] })
    await mount()
    expect(record()).toEqual(RECORD)
    expect(pageText()).toContain(words)
    expect(button('Check now')).toBeTruthy()
  })

  it('alarms nobody over a record that is not there yet', async () => {
    answers({ endpoints: [endpoint({ problem: NO_RECORD })] })
    await mount()
    expect(document.querySelector('.text-negative')).toBeNull()

    cleanup()
    answers({ endpoints: [endpoint({ problem: PROXIED })] })
    await mount()
    expect(document.querySelector('.text-negative')).toBeTruthy()
  })

  const FEW_MINUTES = 'This usually takes a few minutes.'
  const CAA_WORDS = "Your domain's CAA records don't allow our certificate. Add this one to them:"
  const REFUSED_WORDS =
    "Cloudflare doesn't let it lead to Pug. If your domain is in a Cloudflare account of your own, somebody may have put a hold on it there."
  const INTERNAL_WORDS =
    "Its DNS record is right, but Pug can't be reached there. That's on Pug's side, so there is nothing for you to do."
  const OWN_ACCOUNT_WORDS =
    "Pug can't reach it. Its DNS record goes through your own Cloudflare account. Look there for what stops Pug's check, or set the record to DNS only."

  it.each([
    [undefined, FEW_MINUTES],
    [CERTIFICATE, FEW_MINUTES],
    [NEWER, FEW_MINUTES],
    [CAA, CAA_WORDS],
    [NAME_REFUSED, REFUSED_WORDS],
    [INTERNAL, INTERNAL_WORDS],
    [UNREACHABLE, OWN_ACCOUNT_WORDS],
    [REFUSED, OWN_ACCOUNT_WORDS],
    [OTHER_ANSWER, OWN_ACCOUNT_WORDS],
    [OTHER_PUG, OWN_ACCOUNT_WORDS],
  ])('says what is left once its record is right (%#)', async (problem, words) => {
    answers({ endpoints: [securing(problem)] })
    await mount()
    expect(pageText()).toContain(words)
    expect(pageText().includes(FEW_MINUTES)).toBe(words === FEW_MINUTES)
    expect(record()).toEqual([])
    // The page looks by itself, and Cloudflare is asked no more often for a button.
    expect(button('Check now')).toBeNull()
  })

  it.each([
    [
      broken(NO_RECORD),
      'Its DNS record is gone. Browsers send to api.pugs.dev meanwhile, where ad blockers may stop more events. Put the record back:',
      RECORD,
    ],
    [
      broken(OTHER_TARGET, 'shops.example.net'),
      'Its DNS record leads to shops.example.net now. Browsers send to api.pugs.dev meanwhile, where ad blockers may stop more events. Change it back to this one:',
      RECORD,
    ],
    [
      broken(OTHER_TARGET),
      'Its DNS record leads somewhere else now. Browsers send to api.pugs.dev meanwhile, where ad blockers may stop more events. Change it back to this one:',
      RECORD,
    ],
    [
      broken(PROXIED),
      "The record goes through Cloudflare's proxy, so we can't see where it leads. Set it to DNS only.",
      RECORD,
    ],
    [broken(CERTIFICATE), INTERNAL_WORDS, []],
    [broken(INTERNAL), INTERNAL_WORDS, []],
    [broken(CAA), CAA_WORDS, []],
    [broken(NAME_REFUSED), REFUSED_WORDS, []],
    [broken(UNREACHABLE), OWN_ACCOUNT_WORDS, []],
  ])('says what stopped it, and how to mend that (%#)', async (one, words, lines) => {
    answers({ endpoints: [one] })
    await mount()
    expect(pageText()).toContain(words)
    expect(record()).toEqual(lines)
    expect(button('Check now')).toBeTruthy()
  })

  // The single tag for a strict CSP has no second address to get the script from.
  it('tells a site that loads Pug only through it what it costs while it is down', async () => {
    const says = async (one: typeof waiting) => {
      cleanup()
      answers({ endpoints: [one] })
      await mount()
      return pageText().includes(
        "If your site loads Pug only through this name, new visitors aren't counted until it works again.",
      )
    }
    for (const problem of [NO_RECORD, OTHER_TARGET, PROXIED, CAA, INTERNAL, NEWER]) {
      expect(await says(broken(problem))).toBe(true)
    }
    for (const one of [waiting, securing(INTERNAL), ready, working, quiet]) expect(await says(one)).toBe(false)
  })

  it.each([
    ['yet', securing(CAA)],
    ['any more', broken(CAA)],
  ])('has the CAA record to copy when the domain allows no certificate %s', async (_, one) => {
    answers({ endpoints: [one] })
    await mount()
    expect(button('Copy Value')?.parentElement?.querySelector('code')?.textContent).toBe('0 issue "letsencrypt.org"')
  })

  it.each([
    ['its record', waiting],
    ['its certificate', securing()],
  ])('promises an email while it waits for %s, where Pug keeps checking by itself', async (_, one) => {
    answers({ endpoints: [one] })
    await mount()
    expect(pageText()).toContain('We keep checking and email you when it works, so you can close this page.')

    cleanup()
    answers({ endpoints: [one], regularChecks: false })
    await mount()
    expect(pageText()).toContain('We keep checking while this page is open. Nothing changes on your site')
    expect(pageText()).not.toContain('email you')
  })

  it('makes nothing of a single look that failed while it is ready', async () => {
    answers({ endpoints: [endpoint({ state: READY, problem: NO_RECORD, problemTime: minutesAgo(1) })] })
    await mount()
    expect(pageText()).not.toContain('DNS record is gone')
    expect(pageText()).not.toContain("can't see the record")
  })

  it('folds the record and the code away once it works', async () => {
    answers({ endpoints: [working] })
    await mount()
    expect(pageText()).toContain('Keep its DNS record.')
    expect(record()).toEqual([])
    expect(codes()).toEqual([])

    await press('Show record')
    expect(record()).toEqual(RECORD)
    await press('Show code')
    expect(record()).toEqual([])
    expect(codes()[0]).toContain("endpoint: 'https://data.example.com',")
    await press('Hide code')
    expect(codes()).toEqual([])
  })

  it('stays out of the reach of page translators', async () => {
    answers({
      endpoints: [endpoint({ problem: OTHER_TARGET, foundTarget: 'shops.example.net' }), broken(OTHER_TARGET)],
    })
    await mount()
    for (const place of screen.getAllByText(/data\.example\.com|shops\.example\.net|k7f2m9qx4d/)) {
      expect(place.closest('[translate="no"]')).toBeTruthy()
    }
  })
})

describe("the site's code", () => {
  it('has the name in the two lines to add', async () => {
    answers({ endpoints: [ready] })
    await mount()
    expect(pageText()).toContain(
      'Its DNS record is right, and it has a certificate. Now add the two marked lines to your site:',
    )
    expect(codes()).toEqual([expect.stringContaining("endpoint: 'https://data.example.com',")])
    expect(pageText()).toContain(
      'If the name ever stops working, browsers send to api.pugs.dev instead. That needs browser SDK 0.1.17 or later.',
    )
    expect(pageText()).not.toContain('proxy')
  })

  it('gets the script by the name as well, without the cookies of the domain', async () => {
    answers({ endpoints: [ready] })
    await mount()
    await press('Script')
    expect(pageText()).toContain(
      'Its DNS record is right, and it has a certificate. Now put this in place of the Pug script on your site, and keep any options of your own:',
    )
    const [loader, tag] = codes()
    expect(loader).toMatch(/'https:\/\/data\.example\.com\/v[\d.]+\/main\.js'/)
    expect(loader).toContain("s.crossOrigin = 'anonymous';")
    expect(tag).toMatch(/src="https:\/\/data\.example\.com\/v[\d.]+\/main\.js"/)
    expect(tag).toContain('crossorigin="anonymous"')
    expect(pageText()).toContain("This one loads only through the name. While it's down, new visitors aren't counted.")
    expect(pageText()).not.toContain('proxy')
  })

  it.each([
    ['is ready', ready],
    ['gets no events any more', quiet],
  ])('says what a Content-Security-Policy has to allow: of one that %s', async (_, one) => {
    answers({ endpoints: [one] })
    await mount()
    expect(pageText()).toContain(
      'If your site has a Content-Security-Policy, it has to allow connections to data.example.com and api.pugs.dev.',
    )
    await press('Script')
    expect(pageText()).toContain(
      'If your site has a Content-Security-Policy, it has to allow scripts from data.example.com and cdn.pugs.dev, and connections to data.example.com and api.pugs.dev.',
    )
  })

  it('needs no such thing for a proxy, which is the site itself', async () => {
    answers({ endpoints: [create(EndpointSchema, { ...proxy, state: READY })] })
    await mount()
    expect(codes()).toHaveLength(1)
    expect(pageText()).not.toContain('Content-Security-Policy')
  })

  it('is asked for when the events stop', async () => {
    answers({ endpoints: [quiet] })
    await mount()
    expect(pageText()).toContain('If people still visit your site, check that it still has the two marked lines:')
  })
})

describe('looking again', () => {
  it.each([
    ['its record', waiting],
    ['its certificate', securing()],
  ])('happens every 15 seconds while a name waits for %s', async (_, one) => {
    answers({ endpoints: [one] })
    check.mockResolvedValue({ endpoint: one })
    await mount()
    await wait(14)
    expect(check).not.toHaveBeenCalled()
    await wait(1)
    expect(check).toHaveBeenCalledExactlyOnceWith({ id: 'n1' }, HEADERS)
    await wait(15)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('counts from the look at a name that was just entered', async () => {
    createEndpoint.mockResolvedValue({ endpoint: waiting })
    check.mockResolvedValue({ endpoint: waiting })
    await mount()
    await wait(10)
    await setUp('data.example.com')
    expect(check).toHaveBeenCalledOnce()
    await wait(14)
    expect(check).toHaveBeenCalledOnce()
    await wait(1)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('shows what it finds, and ends once the name answers', async () => {
    answers({ endpoints: [waiting] })
    await mount()
    check.mockResolvedValueOnce({ endpoint: endpoint({ problem: OTHER_TARGET, foundTarget: 'shops.example.net' }) })
    await wait(15)
    expect(pageText()).toContain('data.example.com leads to shops.example.net now.')

    check.mockResolvedValueOnce({ endpoint: ready })
    await wait(15)
    expect(pageText()).toContain('Ready, no events yet')
    await wait(60)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('waits for the last look to end', async () => {
    answers({ endpoints: [waiting] })
    const found = held<{ endpoint: typeof waiting }>()
    check.mockReturnValue(found.answer)
    await mount()
    await wait(15)
    await wait(30)
    expect(check).toHaveBeenCalledOnce()

    await found.land({ endpoint: waiting })
    await wait(15)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('goes on after one that failed, and says nothing of it', async () => {
    answers({ endpoints: [waiting] })
    await mount()
    check.mockRejectedValueOnce(new ConnectError('refused', Code.Unknown))
    await wait(15)
    check.mockResolvedValueOnce({ endpoint: ready })
    await wait(15)
    expect(pageText()).toContain('Ready, no events yet')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('pauses in a hidden tab, and happens at once when somebody comes back', async () => {
    answers({ endpoints: [waiting] })
    check.mockResolvedValue({ endpoint: endpoint({ problem: PROXIED }) })
    await mount()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await wait(60)
    await comeBack()
    expect(check).not.toHaveBeenCalled()

    hidden.mockReturnValue(false)
    await comeBack()
    expect(check).toHaveBeenCalledOnce()
    // A proxy's problem waits for the button. A record is either right or not.
    expect(pageText()).toContain("The record goes through Cloudflare's proxy")
  })

  it.each([
    ['is ready', ready],
    ['works', working],
    ['gets no events any more', quiet],
    ['cannot be reached any more', broken(NO_RECORD)],
    ['is a proxy', proxy],
  ])('leaves one alone that %s', async (_, one) => {
    answers({ endpoints: [one] })
    await mount()
    await wait(60)
    expect(check).not.toHaveBeenCalled()
  })

  it('is for those who may', async () => {
    answers({ endpoints: [waiting] })
    await mount(OrgRole.MEMBER)
    await wait(60)
    expect(check).not.toHaveBeenCalled()
    expect(record()).toEqual(RECORD)
    for (const name of ['Check now', 'Add another', 'Remove data.example.com']) expect(button(name)).toBeNull()
  })

  it('ends when somebody else has removed the name', async () => {
    answers({ endpoints: [waiting] })
    await mount()
    check.mockRejectedValue(refusedBecause('ENDPOINT_NOT_FOUND', Code.NotFound))
    answers()
    await wait(15)
    expect(pageText()).not.toContain('Waiting for DNS')
    await wait(60)
    expect(check).toHaveBeenCalledOnce()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('removing', () => {
  it('says first that the site still uses it, and when its record can go too', async () => {
    answers({ endpoints: [working] })
    deleteEndpoint.mockResolvedValue({})
    await mount()
    await press('Remove data.example.com')
    expect(pageText()).toContain(
      "Your site still sends events through it, so change its code back first. Otherwise ad blockers may stop more of its events, and none arrive if it loads Pug only through this name. Once it's removed here, delete its DNS record too, unless another project still uses it.",
    )
    await press('Keep it')
    expect(pageText()).not.toContain('change its code back')
    expect(deleteEndpoint).not.toHaveBeenCalled()

    await press('Remove data.example.com')
    answers()
    await press('Remove anyway')
    expect(deleteEndpoint).toHaveBeenCalledExactlyOnceWith({ id: 'n1' }, HEADERS)
    expect(pageText()).not.toContain('Working')
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(
      { featureId: 'own_domain.remove', featureName: 'Remove an own domain' },
      { endpointKind: 'name' },
    )
    expect(getBillingStatus).not.toHaveBeenCalled()
  })

  it.each([
    ['waits', waiting],
    // The page has just told them to pick another name, so its record has to stay.
    ['serves something else', endpoint({ problem: OTHER_TARGET, foundTarget: 'shops.example.net' })],
    ['may serve something else', endpoint({ problem: PROXIED })],
    ['is ready', ready],
    ['gets no events any more', quiet],
    ['lost its record', broken(NO_RECORD)],
  ])('reminds of what may be left elsewhere: of one that %s', async (_, one) => {
    answers({ endpoints: [one] })
    deleteEndpoint.mockResolvedValue({})
    await mount()
    await press('Remove data.example.com')
    expect(pageText()).toContain(
      "If it's still in your site's code or in your DNS, remove it there too, unless another project or something else still uses it.",
    )
    expect(pageText()).not.toContain('still sends events')
    expect(pageText()).not.toContain('paid plan')
    expect(deleteEndpoint).not.toHaveBeenCalled()
    // The question stands in place of what there is to do for it.
    expect(record()).toEqual([])
    expect(codes()).toEqual([])

    await press('Remove')
    expect(deleteEndpoint).toHaveBeenCalledExactlyOnceWith({ id: 'n1' }, HEADERS)
  })

  it('warns before the last proxy goes, though there is a name beside it', async () => {
    answers({
      endpoints: [working, create(EndpointSchema, { ...proxy, state: WORKING, eventTime: minutesAgo(2) })],
    })
    await mount()
    await press('Remove www.example.com/data')
    expect(pageText()).toContain('Otherwise all visitors seem to be where the proxy is')
  })
})

it('has every text marked for translation', async () => {
  speakTestLanguage()
  const ofRecord = [NO_RECORD, PROXIED, OTHER_TARGET].map(problem => ({ problem }))
  const others = [UNREACHABLE, CERTIFICATE, CAA, NAME_REFUSED, INTERNAL].map(problem => ({ problem }))
  const elsewhere = { problem: OTHER_TARGET, foundTarget: 'shops.example.net' }
  answers({
    namesNeedPlan: true,
    endpoints: [
      ...[...ofRecord, elsewhere].map(endpoint),
      ...others.map(({ problem }) => securing(problem)),
      ...[...ofRecord, elsewhere, ...others].map(({ problem, ...more }) => endpoint({ ...broken(problem), ...more })),
      ready,
      working,
      quiet,
    ].map((one, i) => endpoint({ ...one, id: `n${i}` })),
  })
  await mount()
  const pressAll = async (name: string) => {
    for (const each of screen.getAllByRole('button', { name: wide(name) }))
      await act(async () => void fireEvent.click(each))
  }
  await pressAll('Add another')
  await pressAll('Show code')
  await pressAll('Script')
  // The name itself, in those of the buttons that remove it.
  expect(unmarkedTexts()).toEqual(['data.example.com'])

  await act(async () => void fireEvent.click(screen.getAllByRole('button', { name: new RegExp(wide('Remove')) })[0]))
  expect(unmarkedTexts()).toEqual(['data.example.com'])
})
