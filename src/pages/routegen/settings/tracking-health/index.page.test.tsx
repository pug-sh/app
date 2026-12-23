import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  EmailAddressPlaceKind,
  type GetTrackingHealthResponse,
  GetTrackingHealthResponseSchema,
  TrackingCheckKind,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import { formatDateTime } from '@/lib/timestamp'
import {
  answer,
  at,
  badDay,
  type Check,
  emailCheck,
  emails,
  failed,
  fewAhead,
  manyAhead,
  NOW,
  noEvents,
  oldSdk,
  oneEmail,
} from '@/test/tracking-health'

const { getTrackingHealth, trackFeature, reportError } = vi.hoisted(() => ({
  getTrackingHealth: vi.fn(),
  trackFeature: vi.fn(),
  reportError: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { trackingHealthRPCAtom: atom({ getTrackingHealth }) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))
vi.mock('@/analytics/sentry', () => ({ reportError }))

const { activeProjectAtom } = await import('@/data/workspace.atoms')
const TrackingHealth = (await import('./index.page')).default

const { INFO, WARN } = TrackingCheckState
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

const SDK = 'Browser SDK version'
const EMAILS = 'Email addresses in events'
const TIMES = 'Event times'
const BEFORE = 'Events from before this project'
const TITLES = [SDK, EMAILS, TIMES, BEFORE]

const FAILED = "Couldn't check this project's events."
const FAILED_AGAIN = "Couldn't check again, so these are the last results."

// Every request the page sent, for a test to answer when it likes. One that was stopped can still be answered: an answer
// can be on its way when the page moves on.
type Request = {
  signal: AbortSignal
  land: (value: GetTrackingHealthResponse) => Promise<void>
  fail: (err: unknown) => Promise<void>
}
let requests: Request[]

const down = () => new ConnectError('down', Code.Unavailable)
const project = (id: string, displayName = id) =>
  create(ProjectSchema, { id, displayName, reportingTimezone: 'Asia/Kolkata' })

const mount = () => {
  const store = createStore()
  store.set(activeProjectAtom, project('p1'))
  const page = render(
    <Provider store={store}>
      <TrackingHealth />
    </Provider>,
  )
  return { ...page, store }
}

const open = async (...checks: Check[]) => {
  const page = mount()
  await requests[0].land(answer(...checks))
  return page
}

const top = () => screen.getByRole('heading', { level: 2 }).textContent
const titles = () => screen.queryAllByRole('heading', { level: 3 }).map(title => title.textContent)
const row = (title: string) => screen.getByRole('heading', { level: 3, name: title }).closest('li') as HTMLElement
const said = () => screen.getByRole('status').textContent
const again = () => screen.getByRole('button', { name: 'Check again' })
const held = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true'

const expectDocs = (title: string, name: string, href: string) => {
  const link = within(row(title)).getByRole('link', { name })
  expect(link.getAttribute('href')).toBe(href)
  expect(link.getAttribute('target')).toBe('_blank')
  expect(link.getAttribute('rel')).toBe('noreferrer')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOW)
  requests = []
  trackFeature.mockReset()
  reportError.mockReset()
  getTrackingHealth.mockReset()
  getTrackingHealth.mockImplementation(
    (_: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        requests.push({
          signal,
          land: value => act(async () => resolve(value)),
          fail: err => act(async () => reject(err)),
        })
      }),
  )
})

afterEach(() => vi.useRealTimers())

describe('Tracking health: asking', () => {
  // The server runs its checks in turn, 15 seconds each at most, and the transport gives up after a minute.
  it('asks once when it opens, for the project on screen, and waits longer than the server may take', () => {
    mount()

    expect(getTrackingHealth).toHaveBeenCalledExactlyOnceWith(
      {},
      { headers: { 'x-project-id': 'p1' }, signal: expect.any(AbortSignal), timeoutMs: 75_000 },
    )
  })

  it('names the four checks while the first one runs', () => {
    mount()

    expect(top()).toBe('Checking your events')
    expect(screen.getByText('This usually takes a few seconds.')).toBeTruthy()
    expect(titles()).toEqual(TITLES)
    expect(screen.queryByText(/^Checked/)).toBeNull()
    expect(held(again())).toBe(true)
    expect(again().querySelector('.animate-spin')).toBeNull()
  })

  it('waits with the room of what each check says when all is fine', async () => {
    mount()
    const room = TITLES.map(title => row(title).querySelector('.invisible')?.textContent)

    await requests[0].land(answer())
    expect(room).toEqual(TITLES.map(title => row(title).querySelector('p')?.textContent))
  })

  it('keeps the last results and the focus while it checks again', async () => {
    await open(oldSdk)
    again().focus()

    fireEvent.click(again())

    expect(requests).toHaveLength(2)
    expect(held(again())).toBe(true)
    expect(again().querySelector('.animate-spin')).toBeTruthy()
    expect(document.activeElement).toBe(again())
    expect(top()).toBe('1 thing to fix')
    expect(row(SDK).textContent).toContain('9,260 events')
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
      featureId: 'tracking_health.check_again',
      featureName: 'Check tracking health again',
    })

    fireEvent.click(again())
    expect(requests).toHaveLength(2)

    await requests[1].land(answer())
    expect(top()).toBe('Nothing to fix')
    expect(held(again())).toBe(false)
    expect(document.activeElement).toBe(again())
  })

  it('keeps them when that fails, and says so until an answer lands', async () => {
    await open(oldSdk)
    expect(screen.getByText('Checked just now')).toBeTruthy()
    act(() => void vi.advanceTimersByTime(180_000))
    expect(screen.getByText('Checked 3m ago')).toBeTruthy()
    const message = () => screen.queryByText(FAILED_AGAIN, { selector: 'span' })

    fireEvent.click(again())
    expect(message()).toBeNull()
    const err = down()
    await requests[1].fail(err)

    expect(message()).toBeTruthy()
    expect(top()).toBe('1 thing to fix')
    expect(screen.getByText('Checked 3m ago')).toBeTruthy()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(err)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(requests).toHaveLength(3)
    expect(message()).toBeTruthy()

    await requests[2].land(answer())
    expect(message()).toBeNull()
    expect(top()).toBe('Nothing to fix')
    expect(screen.getByText('Checked just now')).toBeTruthy()
  })

  it('waits for the newest answer when Retry is pressed twice', async () => {
    await open(oldSdk)
    fireEvent.click(again())
    await requests[1].fail(down())

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(requests).toHaveLength(4)
    expect(requests[2].signal.aborted).toBe(true)
    await requests[2].land(answer())
    expect(top()).toBe('1 thing to fix')
    expect(held(again())).toBe(true)

    await requests[3].land(answer(oneEmail))
    expect(top()).toBe('1 thing to look at')
    expect(held(again())).toBe(false)
  })

  it('offers Retry when the first check fails', async () => {
    mount()
    await requests[0].fail(down())

    expect(screen.getByText(FAILED, { selector: 'p' })).toBeTruthy()
    expect(screen.queryByRole('heading')).toBeNull()

    const retry = screen.getByRole('button', { name: 'Retry' })
    retry.focus()
    fireEvent.click(retry)
    expect(requests).toHaveLength(2)
    expect(held(retry)).toBe(true)
    expect(retry.querySelector('.animate-spin')).toBeTruthy()
    expect(document.activeElement).toBe(retry)

    await requests[1].land(answer())
    expect(top()).toBe('Nothing to fix')
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('offers no Retry on a server without the checks', async () => {
    mount()
    await requests[0].fail(new ConnectError('unimplemented', Code.Unimplemented))

    expect(screen.getByText("This Pug server can't check tracking health yet.", { selector: 'p' })).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it("says it couldn't check, and reports it, when it can't read the answer", async () => {
    mount()
    await requests[0].land(create(GetTrackingHealthResponseSchema))

    expect(screen.getByText(FAILED, { selector: 'p' })).toBeTruthy()
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringContaining('tracking health') }),
    )
  })

  it("checks again from a row that couldn't be checked", async () => {
    await open(failed(TrackingCheckKind.CLOCKS_AHEAD))
    expect(row(TIMES).textContent).toContain("Couldn't check this time. Try again")

    const tryAgain = within(row(TIMES)).getByRole('button', { name: 'Try again' })
    tryAgain.focus()
    fireEvent.click(tryAgain)
    expect(requests).toHaveLength(2)
    expect(held(tryAgain)).toBe(true)
    expect(document.activeElement).toBe(tryAgain)

    await requests[1].land(answer())
    expect(top()).toBe('Nothing to fix')
  })

  it('stops the request when it is left', async () => {
    const { unmount } = mount()
    unmount()

    expect(requests[0].signal.aborted).toBe(true)
    await requests[0].fail(new ConnectError('left', Code.Canceled))
    expect(reportError).not.toHaveBeenCalled()
  })

  it('never draws the answer for a project that is no longer on screen', async () => {
    const { store } = mount()
    act(() => store.set(activeProjectAtom, project('p2')))

    expect(requests[0].signal.aborted).toBe(true)
    expect(getTrackingHealth).toHaveBeenLastCalledWith(
      {},
      expect.objectContaining({ headers: { 'x-project-id': 'p2' } }),
    )
    await requests[1].land(answer())
    await requests[0].land(answer(oldSdk))
    expect(top()).toBe('Nothing to fix')
  })

  it("starts over for another project, without the last one's results", async () => {
    const { store } = await open(oldSdk)
    act(() => store.set(activeProjectAtom, project('p2')))

    expect(top()).toBe('Checking your events')
    expect(screen.queryByText(/9,260/)).toBeNull()
  })

  it('asks nothing more when the project is only renamed', async () => {
    const { store } = await open()
    act(() => store.set(activeProjectAtom, project('p1', 'New name')))

    expect(requests).toHaveLength(1)
    expect(top()).toBe('Nothing to fix')
  })

  it("says each check's result for a screen reader, the same one too", async () => {
    mount()
    expect(said()).toBe('Checking your events')
    await requests[0].land(answer())
    expect(said()).toBe('Nothing to fix')

    fireEvent.click(again())
    expect(said()).toBe('Checking your events')
    await requests[1].land(answer())
    expect(said()).toBe('Nothing to fix')

    fireEvent.click(again())
    await requests[2].fail(down())
    expect(said()).toBe(FAILED_AGAIN)
  })
})

describe('Tracking health: what it found', () => {
  it('draws the top line and the four rows', async () => {
    await open(oldSdk, emails, fewAhead)

    expect(top()).toBe('2 things to fix')
    expect(screen.getByText('Checked just now')).toBeTruthy()
    expect(
      screen.getByText(
        'Pug checked the last 30 days of events. After a fix, a warning stays until the old events age out. "Last seen" shows whether new ones still arrive.',
      ),
    ).toBeTruthy()
    expect(titles()).toEqual(TITLES)
    expect(row(BEFORE).textContent).toContain('None. This project was created on Sep 2, 2026.')
  })

  it('draws no rows when there were no events', async () => {
    await open(noEvents)

    expect(top()).toBe('No events in the last 30 days')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it.each<[title: string, word: string, check?: Check]>([
    [SDK, 'To fix', oldSdk],
    [EMAILS, 'To look at', oneEmail],
    [TIMES, 'Note', fewAhead],
    [BEFORE, 'Fine'],
    [BEFORE, "Couldn't check", failed(TrackingCheckKind.BEFORE_PROJECT)],
  ])('says in words what the icon of %s means: %s', async (title, word, check) => {
    await open(...(check ? [check] : []))

    expect(row(title).querySelector('.sr-only')?.textContent).toBe(word)
  })

  it("ends an old SDK's row with when it was last seen, and the full time on hover", async () => {
    await open(oldSdk)

    expect(row(SDK).textContent).toContain('so bots count as people. Last seen 4m ago.')
    expect(row(SDK).textContent).toContain(`${formatDateTime(new Date('2026-12-22T16:06:00Z'))}.`)
  })

  it('sends people to the upgrade notes before they update', async () => {
    await open(oldSdk)

    expect(row(SDK).textContent).toContain(
      "Update the SDK on your site to 0.0.4 or later. Read the upgrade notes first: newer versions change what's stored about visitors.",
    )
    expectDocs(SDK, 'upgrade notes', 'https://docs.pug.sh/sdks/web/#upgrading')
  })

  it.each<[name: string, check: Check]>([
    ['a bad day', badDay],
    ['many events ahead', manyAhead],
  ])('says what a server must do about its clock, on %s', async (_, check) => {
    await open(check)

    expect(row(TIMES).textContent).toContain(
      'If a server sends them, its clock must be right and its times in UTC or with an offset.',
    )
    expectDocs(TIMES, 'Events API', 'https://docs.pug.sh/api/events/')
  })

  it('says nothing about servers when a few events are ahead', async () => {
    await open(fewAhead)

    expect(row(TIMES).textContent).not.toContain('server')
    expect(within(row(TIMES)).queryByRole('link')).toBeNull()
  })

  // The server cuts its days in the project's zone, whatever the browser's.
  it("dates a day in the project's zone", async () => {
    await open(badDay)

    expect(row(TIMES).textContent).toContain('On Dec 11, 18% of events')
    expect(row(TIMES).textContent).toContain('The latest is dated Dec 22, 21:40.')
  })
})

describe('Tracking health: email addresses', () => {
  const ADVICE = {
    property: 'Send an ID instead of an address in a property.',
    click: 'Add data-pug-no-capture to an element that shows one, and its clicks still count.',
    url: 'The browser SDK redacts a URL parameter named email since 0.1.0. Anything else in a URL needs a setting.',
  }
  const MORE = 'These are the first 20 places. There may be more.'
  const ago = { newestExternalAddressTime: at('2026-12-22T13:10:00Z') }
  const two = { addressCount: 2n, externalAddressCount: 2n, ...ago }

  const cells = (tr: HTMLElement, cell: string) => [...tr.querySelectorAll(cell)]
  const table = () => within(row(EMAILS)).getAllByRole('row')
  const heads = () => cells(table()[0], 'th').map(th => th.textContent)
  // Without the full time that a hover shows.
  const places = () =>
    table()
      .slice(1)
      .map(tr => cells(tr, 'td').map(td => (td.querySelector('.inline-grid > span') ?? td).textContent))
  const advice = () => Object.values(ADVICE).filter(text => row(EMAILS).textContent?.includes(text))
  const expectHowTo = () => expectDocs(EMAILS, 'How to keep them out', 'https://docs.pug.sh/sdks/web/#redacting-pii')

  it('lists where they were', async () => {
    await open(emails)

    expect(heads()).toEqual(['Where', 'Addresses', 'Last seen'])
    expect(places()).toEqual([
      ['email property', '38', '3h ago'],
      ['Clicked text', "6, plus 14 at the site's own domain", '2d ago'],
      ['Page URL', "9 at the site's own domain", '–'],
    ])
  })

  it("has no Last seen column when every address is the site's own", async () => {
    await open(emailCheck(INFO, { kind: CLICK_TEXT, addressCount: 2n }))

    expect(heads()).toEqual(['Where', 'Addresses'])
    expect(places()).toEqual([['Clicked text', "2 at the site's own domain"]])
  })

  // The server writes an address in a property's name as [email], so two can read the same.
  it('lists two places that share a name', async () => {
    const logged = vi.spyOn(console, 'error')
    const place = { ...two, kind: PROPERTY, name: '[email]' }
    await open(emailCheck(WARN, place, { ...place, addressCount: 5n, externalAddressCount: 5n }))

    expect(places()).toEqual([
      ['[email] property', '2', '3h ago'],
      ['[email] property', '5', '3h ago'],
    ])
    expect(logged).not.toHaveBeenCalled()
  })

  it.each([0, 9])('calls a place of kind %i another part of the event, with no advice for it', async kind => {
    await open(emailCheck(WARN, { ...two, kind }))

    expect(places()).toEqual([['Another part of the event', '2', '3h ago']])
    expect(advice()).toEqual([])
    expectHowTo()
  })

  it("has advice for each kind of place that people's addresses were in", async () => {
    await open(emails)

    expect(advice()).toEqual([ADVICE.property, ADVICE.click])
    expectHowTo()
  })

  it.each([
    [PROPERTY, ADVICE.property],
    [CLICK_TEXT, ADVICE.click],
    [URL, ADVICE.url],
  ])('gives the advice for kind %i once', async (kind, text) => {
    await open(emailCheck(WARN, { ...two, kind, name: 'a' }, { ...two, kind, name: 'b' }))

    expect(advice()).toEqual([text])
    expect(row(EMAILS).textContent?.split(text)).toHaveLength(2)
  })

  it('has only the link on a note about an address on its own', async () => {
    await open(oneEmail)

    expect(places()).toEqual([['contact property', '1', '5d ago']])
    expect(advice()).toEqual([])
    expectHowTo()
  })

  it.each([
    [19, false],
    [20, true],
  ])('at %i places, says there may be more: %s', async (count, more) => {
    const names = Array.from({ length: count }, (_, i) => ({ ...two, kind: PROPERTY, name: `p${i}` }))
    await open(emailCheck(WARN, ...names))

    expect(places()).toHaveLength(count)
    expect(!!screen.queryByText(MORE)).toBe(more)
  })
})
