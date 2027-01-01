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
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import {
  answer,
  at,
  badDay,
  beforeCheck,
  type Check,
  clocksCheck,
  emailCheck,
  emails,
  failed,
  fewAhead,
  fewPageViews,
  manyAhead,
  NOW,
  namesCheck,
  noEvents,
  noneToJudge,
  noPageViews,
  oldSdk,
  oldSite,
  oneEmail,
  otherNames,
  otherSite,
  repeats,
  repeatsCheck,
  stopped,
  stoppedCheck,
  updatedSite,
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
const REPEATS = 'Repeated page views'
const EMAILS = 'Email addresses in events'
const TIMES = 'Event times'
const NAMES = 'Event and property names'
const STOPPED = 'Events that stopped'
const BEFORE = 'Events from before this project'
const TITLES = [SDK, REPEATS, EMAILS, TIMES, NAMES, STOPPED, BEFORE]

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

const cells = (tr: HTMLElement, cell: string) => [...tr.querySelectorAll(cell)]
const heads = (title: string) => cells(within(row(title)).getAllByRole('row')[0], 'th').map(th => th.textContent)
// Without the full time that a hover shows.
const lines = (title: string) =>
  within(row(title))
    .getAllByRole('row')
    .slice(1)
    .map(tr => cells(tr, 'td').map(td => (td.querySelector('.inline-grid > span') ?? td).textContent))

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
  // The server runs its seven checks in turn, 8 seconds each at most, and the transport gives up after a minute.
  it('asks once when it opens, for the project on screen, and waits longer than the server may take', () => {
    mount()

    expect(getTrackingHealth).toHaveBeenCalledExactlyOnceWith(
      {},
      { headers: { 'x-project-id': 'p1' }, signal: expect.any(AbortSignal), timeoutMs: 75_000 },
    )
  })

  it('names the checks while the first one runs', () => {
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

  it('holds Retry while it checks, so a second press sends nothing and the focus stays', async () => {
    await open(oldSdk)
    fireEvent.click(again())
    await requests[1].fail(down())

    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(held(retry)).toBe(false)
    retry.focus()
    fireEvent.click(retry)
    expect(held(retry)).toBe(true)
    fireEvent.click(retry)
    expect(requests).toHaveLength(3)
    expect(document.activeElement).toBe(retry)

    await requests[2].fail(down())
    expect(held(retry)).toBe(false)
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
  it('draws the top line and the rows', async () => {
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
    [REPEATS, 'To fix', repeats],
    [REPEATS, 'To look at', repeatsCheck(INFO, updatedSite)],
    [REPEATS, "Can't tell yet", fewPageViews],
    [EMAILS, 'To look at', oneEmail],
    [TIMES, 'Note', fewAhead],
    [NAMES, 'Note', otherNames],
    [STOPPED, 'To look at', stopped],
    [STOPPED, "Can't tell yet", noneToJudge],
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

describe('Tracking health: repeated page views', () => {
  const ARE = 'repeats: the same page again within 10 seconds, in the same visit.'
  const SO =
    'So your pageviews and pages per session are too high, and your bounce rate is too low. The repeats count toward your usage too.'
  const CAUSES =
    'Your own code may send page_view too, as in many Next.js apps: take that out. Or the tracking code is on the page twice: then every click comes twice as well.'
  const text = () => row(REPEATS).textContent
  const advice = () => [...row(REPEATS).querySelectorAll('p')].slice(1).map(p => p.textContent)
  const expectNotes = () => expectDocs(REPEATS, 'upgrade notes', 'https://docs.pug.sh/sdks/web/#upgrading')

  it('says how many there were on the only site, and to update', async () => {
    await open(repeats)

    expect(text()).toContain(
      `In the last 7 days, about 7 in 10 page views on help.example.com were ${ARE} ${SO} Last seen 4m ago.`,
    )
    expect(within(row(REPEATS)).queryByRole('table')).toBeNull()
    expect(advice()).toEqual([
      'The browser SDK on this site, 0.1.11, can count one page several times. Update it to 0.1.16 or later. Read the upgrade notes first.',
    ])
    expectNotes()
  })

  it.each<[name: string, site: typeof updatedSite | typeof otherSite, advice: string]>([
    [
      'a browser SDK that counts each page once',
      updatedSite,
      `The browser SDK on this site counts each page once by itself, so look for another cause. ${CAUSES}`,
    ],
    [
      'something else',
      otherSite,
      'Most of the repeats on blog.example.com come from something other than the browser SDK, so look in your own code for what sends page_view.',
    ],
  ])('says where to look when they come from %s', async (_, site, said) => {
    await open(repeatsCheck(INFO, site))

    expect(advice()).toEqual([said])
    expect(within(row(REPEATS)).queryByRole('link')).toBeNull()
  })

  it('lists several sites, and says once what to do about all of them', async () => {
    await open(repeatsCheck(WARN, oldSite, { ...oldSite, hostname: 'shop.example.com', repeatCount: 180n }))

    expect(text()).toContain(`Many page views on 2 sites are ${ARE} ${SO} Last seen 4m ago.`)
    expect(heads(REPEATS)).toEqual(['Site', 'Repeats', 'Browser SDK'])
    expect(lines(REPEATS)).toEqual([
      ['help.example.com', '7 in 10', '0.1.11'],
      ['shop.example.com', '2 in 10', '0.1.11'],
    ])
    expect(advice()).toEqual([
      'The browser SDK before 0.1.16 can count one page several times. Update it to 0.1.16 or later on these sites. Read the upgrade notes first.',
    ])
    expectNotes()
  })

  it('names the sites when their causes differ', async () => {
    const more = { ...updatedSite, hostname: 'news.example.com' }
    await open(repeatsCheck(WARN, oldSite, updatedSite, more, otherSite))

    expect(lines(REPEATS).map(([, , version]) => version)).toEqual(['0.1.11', '0.1.17', '0.1.17', '–'])
    expect(advice()).toEqual([
      'The browser SDK before 0.1.16 can count one page several times. On help.example.com, update it to 0.1.16 or later. Read the upgrade notes first.',
      `The browser SDK on shop.example.com and news.example.com counts each page once by itself, so look for another cause. ${CAUSES}`,
      'Most of the repeats on blog.example.com come from something other than the browser SDK, so look in your own code for what sends page_view.',
    ])
  })

  it('says when there may be more sites', async () => {
    const sites = Array.from({ length: 20 }, (_, i) => ({ ...oldSite, hostname: `s${i}.example.com` }))
    await open(repeatsCheck(WARN, ...sites))

    expect(lines(REPEATS)).toHaveLength(20)
    expect(text()).toContain('There may be more.')
  })

  it("wraps a site's name between its parts where there is little room", async () => {
    await open(repeatsCheck(WARN, oldSite, updatedSite))

    expect(row(REPEATS).querySelector('td')?.innerHTML).toBe('help.<wbr>example.<wbr>com')
  })

  it("keeps the sites' names out of a page translator's reach", async () => {
    const kept = () => [...row(REPEATS).querySelectorAll('[translate="no"]')].map(name => name.textContent)
    const { unmount } = await open(repeats)
    expect(kept()).toEqual(['help.example.com'])
    unmount()

    requests = []
    await open(repeatsCheck(WARN, oldSite, updatedSite))
    const names = ['help.example.com', 'shop.example.com']
    expect(kept()).toEqual([...names, ...names, 'page_view'])
  })

  it('leaves no space after a full stop in Chinese, which brings its own', async () => {
    speak('zh')
    await open(repeats)

    expect(row('重复的页面浏览').textContent).not.toMatch(/。\s/)
  })

  it('follows a new answer on a page the browser has translated', async () => {
    const { container } = await open(repeats)
    translatePage(container)

    fireEvent.click(again())
    const changed = { ...oldSite, repeatCount: 300n, browserSdkVersion: '0.1.14' }
    await requests[1].land(answer(repeatsCheck(WARN, changed)))

    expect(text()).toContain(`about 3 in 10 page views on help.example.com were ${ARE} ${SO}`)
    expect(advice()[0]).toContain('The browser SDK on this site, 0.1.14,')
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

  const places = () => lines(EMAILS)
  const advice = () => Object.values(ADVICE).filter(text => row(EMAILS).textContent?.includes(text))
  const expectHowTo = () => expectDocs(EMAILS, 'How to keep them out', 'https://docs.pug.sh/sdks/web/#redacting-pii')

  it('lists where they were', async () => {
    await open(emails)

    expect(heads(EMAILS)).toEqual(['Where', 'Addresses', 'Last seen'])
    expect(places()).toEqual([
      ['email property', '38', '3h ago'],
      ['Clicked text', "6, plus 14 at the site's own domain", '2d ago'],
      ['Page URL', "9 at the site's own domain", '–'],
    ])
  })

  it("has no Last seen column when every address is the site's own", async () => {
    await open(emailCheck(INFO, { kind: CLICK_TEXT, addressCount: 2n }))

    expect(heads(EMAILS)).toEqual(['Where', 'Addresses'])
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

describe('Tracking health: other names than Pug has', () => {
  const INSTEAD = "Send Pug's name instead."
  const DROP =
    "Pug's name comes as often from the same visitors, so this is probably the same action twice. If it is, stop sending the other one."
  const LOOK = "Look first, since Pug's name comes too."
  const VIEWS = 'Pug counts arrivals, pages and where visitors come from by page_view and screen_view alone.'
  const other = (eventKind: string, wellKnownEventKind: string, wellKnownEventCount = 0n, duplicate = false) => ({
    eventKind,
    wellKnownEventKind,
    eventCount: 9n,
    wellKnownEventCount,
    duplicate,
    lastEventTime: at('2026-12-15T10:00:00Z'),
  })
  const property = { eventKind: 'screen_view', name: 'Name', wellKnownName: 'name' }
  const text = () => row(NAMES).textContent
  // Each row of the table under its headings, a group's advice as a row of one.
  const rows = () =>
    within(row(NAMES))
      .getAllByRole('row')
      .slice(1)
      .map(tr => cells(tr, 'th, td').map(cell => (cell.querySelector('.inline-grid > span') ?? cell).textContent))

  it('lists them under what to do about them', async () => {
    await open(otherNames)

    expect(heads(NAMES)).toEqual(['You send', "Pug's name", 'Last seen'])
    expect(rows()).toEqual([
      [INSTEAD],
      ['Sign-Up', 'signup', '3d ago'],
      ['ProductID on add_to_cart', 'productId', '7d ago'],
      [DROP],
      ['pageview', 'page_view', '2h ago'],
      [expect.stringContaining(LOOK)],
      ['order_completed', 'purchase', '1d ago'],
    ])
  })

  it('says what a new name costs, and where all of them are', async () => {
    await open(namesCheck([other('sign_up', 'signup')]))

    expect(rows()).toEqual([[INSTEAD], ['sign_up', 'signup', '7d ago']])
    expect(text()).toContain(
      "Past events keep their name, so charts, dashboards and goals that use it need Pug's name too.",
    )
    expectDocs(NAMES, "All of Pug's names", 'https://docs.pug.sh/reference/well-known-events/')
  })

  it('leaves no space after a full stop in Chinese, which brings its own', async () => {
    speak('zh')
    await open(namesCheck([other('sign_up', 'signup')]))

    expect(row('事件和属性名称').textContent).toContain('从此列表中消失。Pug 使用的所有名称')
  })

  it.each<[name: string, check: Check, says: boolean]>([
    ['a page view', namesCheck([other('pageview', 'page_view', 9n, true)]), true],
    ['a screen view', namesCheck([other('sign_up', 'signup'), other('screenview', 'screen_view')]), true],
    ['another event', namesCheck([other('sign_up', 'signup')]), false],
    ["a screen view's property", namesCheck([], [property]), false],
  ])('says what goes by views alone, for %s: %s', async (_, check, says) => {
    await open(check)

    expect(text()?.includes(VIEWS)).toBe(says)
  })

  it("keeps the names out of a page translator's reach", async () => {
    await open(namesCheck([other('screenview', 'screen_view')], [property]))

    const names = [...row(NAMES).querySelectorAll('[translate="no"]')].map(name => name.textContent)
    expect(names).toEqual(['screenview', 'screen_view', 'Name', 'screen_view', 'name', 'page_view', 'screen_view'])
  })

  it('says when there may be more', async () => {
    await open(namesCheck(Array.from({ length: 20 }, (_, i) => other(`page${'_'.repeat(i + 2)}view`, 'page_view'))))

    expect(rows()).toHaveLength(21)
    expect(text()).toContain('There may be more.')
  })

  it('has no table when all go by the names Pug has', async () => {
    await open()

    expect(within(row(NAMES)).queryByRole('table')).toBeNull()
    expect(text()).toContain('Everything you send that Pug has a name for goes by that name.')
  })
})

describe('Tracking health: events that stopped', () => {
  const event = (eventKind: string, autoCaptured = false) => ({
    eventKind,
    visitorCount: 60n,
    lastEventTime: at('2026-12-15T10:00:00Z'),
    autoCaptured,
  })
  const text = () => row(STOPPED).textContent
  const GONE = 'If you removed one on purpose, it leaves this list 90 days after it was last seen.'

  it('lists them, and says when one leaves the list', async () => {
    await open(stopped)

    expect(heads(STOPPED)).toEqual(['Event', 'People in the 4 weeks before', 'Last seen'])
    expect(lines(STOPPED)).toEqual([
      ['scroll', '5,000', '7d ago'],
      ['Sign up', '60', '3d ago'],
      ['form_start', '20', '7d ago'],
    ])
    expect(text()).toContain(GONE)
    expect(text()).not.toContain('These are the')
  })

  it("keeps an event's name out of a page translator's reach", async () => {
    await open(stopped)

    const names = [...row(STOPPED).querySelectorAll('[translate="no"]')].map(name => name.textContent)
    expect(names).toEqual(['scroll', 'Sign up', 'form_start', 'scroll', 'form_start'])
  })

  it("names under one the new version that went out last before, on the reader's clock", async () => {
    const lastRelease = { hostname: 'shop.example.com', releaseTime: at('2026-12-15T09:40:00Z') }
    await inZoneAsync('Asia/Kolkata', async () => {
      await open(stoppedCheck([{ ...event('scroll'), lastRelease }, event('Sign up')]))

      expect(lines(STOPPED).map(([name]) => name)).toEqual([
        'scrollA new version of shop.example.com went out on Dec 15 around 15:10.',
        'Sign up',
      ])
    })
  })

  it('says how many it lists when there are more', async () => {
    const names = Array.from({ length: 20 }, (_, i) => event(`event_${i}`))
    await open(stoppedCheck(names, 21n))

    expect(lines(STOPPED)).toHaveLength(20)
    expect(text()).toContain('21 events stopped')
    expect(text()).toContain('These are the 20 sent by the most people.')
  })

  it.each<[names: string[], sent: string]>([
    [['scroll'], 'scroll'],
    [['scroll', 'form_start'], 'scroll and form_start'],
    [['scroll', 'form_start', 'click'], 'scroll, form_start, and click'],
  ])('says the browser SDK sends %s by itself, with the docs on choosing', async (names, sent) => {
    await open(stoppedCheck([event('Sign up'), ...names.map(name => event(name, true))]))

    expect(text()).toContain(`The browser SDK sends ${sent} by itself, unless its settings say otherwise.`)
    expectDocs(STOPPED, 'Auto-tracking', 'https://docs.pug.sh/sdks/web/#auto-tracking')
  })

  it('says nothing of the browser SDK when it sends none of them by itself', async () => {
    await open(stoppedCheck([event('Sign up')]))

    expect(text()).not.toContain('SDK')
    expect(within(row(STOPPED)).queryByRole('link')).toBeNull()
  })

  it('has no table when none stopped, or none can be judged', async () => {
    const { unmount } = await open()
    expect(within(row(STOPPED)).queryByRole('table')).toBeNull()
    unmount()

    requests = []
    await open(noneToJudge)
    expect(within(row(STOPPED)).queryByRole('table')).toBeNull()
    expect(text()).not.toContain(GONE)
  })
})

describe('Tracking health: its text', () => {
  const ago = { newestExternalAddressTime: at('2026-12-22T13:10:00Z') }
  const everyPlace = [PROPERTY, CLICK_TEXT, URL, 9].map(kind => ({
    ...ago,
    kind,
    name: 'email',
    addressCount: 9n,
    externalAddressCount: 2n,
  }))
  const site = { kind: URL, addressCount: 9n }
  const lastRelease = { hostname: 'shop.example.com', releaseTime: at('2026-12-15T09:40:00Z') }
  const manyStopped = stoppedCheck([{ eventKind: 'scroll', visitorCount: 60n, autoCaptured: true, lastRelease }], 21n)
  const signups = Array.from({ length: 18 }, (_, i) => `sign${'_'.repeat(i + 1)}up`)
  const manyNames = namesCheck(
    ['pageview', 'order_completed', ...signups].map((eventKind, i) => ({
      eventKind,
      wellKnownEventKind: ['page_view', 'purchase'][i] ?? 'signup',
      eventCount: 9n,
      wellKnownEventCount: i < 2 ? 9n : 0n,
      duplicate: i === 0,
      lastEventTime: at('2026-12-15T10:00:00Z'),
    })),
    [{ eventKind: 'add_to_cart', name: 'ProductID', wellKnownName: 'productId' }],
  )

  const others = Array.from({ length: 18 }, (_, i) => ({ ...otherSite, hostname: `s${i}.example.com` }))
  const oldSites = [oldSite, { ...oldSite, hostname: 'shop.example.com' }]

  it('is marked while the first checks run', () => {
    speakTestLanguage()
    mount()

    expect(titles()).toEqual(TITLES.map(wide))
    expect(row(wide(BEFORE)).querySelector('.invisible')?.textContent).toContain('2026年9月2日')
    expect(unmarkedTexts()).toEqual([])
  })

  it.each<[name: string, checks: Check[], title: string]>([
    ['nothing found', [], 'Nothing to fix'],
    ['problems', [oldSdk, repeats, emailCheck(WARN, ...everyPlace, site), badDay, manyStopped], '4 things to fix'],
    ['notes', [oneEmail, manyAhead, manyNames, noneToJudge, beforeCheck(2n)], '2 things to look at'],
    ['repeats on several sites', [oldSdk, repeatsCheck(WARN, oldSite, updatedSite, ...others)], '2 things to fix'],
    ['repeats that an update ends on every site', [oldSdk, repeatsCheck(WARN, ...oldSites)], '2 things to fix'],
    ["repeats that an update doesn't end", [manyAhead, repeatsCheck(INFO, updatedSite)], '2 things to look at'],
    ['too few page views', [fewPageViews], 'Nothing to fix'],
    ['no page views', [noPageViews], 'Nothing to fix'],
    ['a check that failed', [failed(TrackingCheckKind.CLOCKS_AHEAD)], 'Nothing to fix in what Pug could check'],
    ['no events', [noEvents, beforeCheck(2n)], 'No events in the last 30 days'],
  ])('is marked with %s', async (_, checks, title) => {
    speakTestLanguage()
    await open(...checks)

    expect(top()).toBe(wide(title))
    expect(unmarkedTexts()).toEqual([])
  })

  it("dates a day in the language, in the project's zone", async () => {
    speakTestLanguage()
    await open(badDay)

    expect(row(wide(TIMES)).textContent).toContain('12月11日')
    expect(row(wide(TIMES)).textContent).toContain('21:40')
  })

  it.each([
    [new ConnectError('old', Code.Unimplemented), "This Pug server can't check tracking health yet."],
    [down(), FAILED],
  ])('is marked when the first check fails: %s', async (err, text) => {
    speakTestLanguage()
    mount()
    await requests[0].fail(err)

    expect(screen.getByText(wide(text), { selector: 'p' })).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('is marked when a later one fails', async () => {
    speakTestLanguage()
    await open()
    fireEvent.click(screen.getByRole('button', { name: wide('Check again') }))
    await requests[1].fail(down())

    expect(said()).toBe(wide(FAILED_AGAIN))
    expect(unmarkedTexts()).toEqual([])
  })

  it('follows a new answer on a page the browser has translated', async () => {
    const { container } = await open(fewAhead)
    translatePage(container)

    fireEvent.click(again())
    await requests[1].land(answer(clocksCheck(INFO, 200n, { checkedEventCount: 80_000n })))

    expect(row(TIMES).textContent).toContain('200 events')
  })
})
