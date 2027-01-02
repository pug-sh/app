import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, useLayoutEffect } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ActivityEvent, GetActivityFeedResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { ev, feed, passive } from './test-events'

const { getActivityFeed, params, trackFeature } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  params: { profileId: 'user-1', sessionId: 's-1' },
  trackFeature: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getActivityFeed }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ ...params }) }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))

const SessionView = (await import('./index.page')).default

const VIEW = ev(0, 'page_view', { $url: 'https://pug.sh/pricing', $pageTitle: 'Pricing' })
const CLICK = ev(3, 'click', { $url: 'https://pug.sh/pricing' }, { x: 1, y: 1, text: 'Start free' })
const respond = (events: ActivityEvent[], nextPageToken = '') =>
  getActivityFeed.mockResolvedValueOnce(create(GetActivityFeedResponseSchema, { events, nextPageToken }))
const SESSION = '/p/p1/profiles/user-1/sessions/s-1'
const open = (address = '') => {
  window.history.replaceState(null, '', `${SESSION}${address}`)
  render(<SessionView />, { wrapper: TooltipProvider })
}
const loaded = () => waitFor(() => expect(screen.queryByRole('status', { name: /^Loading/ })).toBeNull())
const mount = async (address = '') => {
  open(address)
  await loaded()
}
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed')
const CUT = "The start of this session isn't shown: only its last 5,000 events are."

beforeEach(() => {
  getActivityFeed.mockReset()
  trackFeature.mockReset()
  params.sessionId = 's-1'
})

describe('session view', () => {
  it("never shows one session's events under another's id", async () => {
    let drawn = ''
    // Each commit, before the effect that asks for the next session clears the last one's rows.
    const Commit = ({ children }: { children: ReactNode }) => {
      useLayoutEffect(() => void (drawn = document.body.textContent ?? ''))
      return <TooltipProvider>{children}</TooltipProvider>
    }
    respond(feed(VIEW, CLICK))
    window.history.replaceState(null, '', SESSION)
    const { rerender } = render(<SessionView />, { wrapper: Commit })
    await loaded()
    expect(screen.getByText('+3s')).toBeTruthy()

    getActivityFeed.mockReturnValue(new Promise(() => {}))
    params.sessionId = 's-2'
    rerender(<SessionView />)
    expect(drawn).not.toContain('+3s')
  })

  // The first commit alone: an effect starts the request, and render() would have run it.
  it('never says there are none in its first commit', () => {
    window.history.replaceState(null, '', SESSION)
    const html = renderToString(<SessionView />)
    expect(html).not.toContain('No events found')
    expect(html).toContain('Loading events')
  })

  it('draws its frame before the events land, and never says there are none', async () => {
    let land = (_: ReturnType<typeof create<typeof GetActivityFeedResponseSchema>>) => {}
    getActivityFeed.mockImplementationOnce(() => new Promise(resolve => (land = resolve)))
    open()
    expect(screen.getByText('Duration')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy for AI' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Save as PDF' }).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByText('No events found')).toBeNull()

    await act(async () => land(create(GetActivityFeedResponseSchema, {})))
    expect(screen.getByText('No events found')).toBeTruthy()
  })

  it('opens on Timeline by default', async () => {
    respond(feed(VIEW, CLICK))
    await mount()
    expect(pressed('Timeline')).toBe('true')
    expect(screen.getByText('+3s')).toBeTruthy()
  })

  it('opens Journey at /journey', async () => {
    respond(feed(VIEW, CLICK))
    await mount('/journey')
    expect(pressed('Journey')).toBe('true')
    expect(screen.getByText('Pricing')).toBeTruthy()
    expect(screen.queryByText('+3s')).toBeNull()
  })

  it('follows the requested view on navigation within the session', async () => {
    respond(feed(VIEW, CLICK))
    await mount('/journey')
    act(() => window.history.pushState(null, '', SESSION))
    expect(pressed('Timeline')).toBe('true')
    act(() => window.history.pushState(null, '', `${SESSION}/journey`))
    expect(pressed('Journey')).toBe('true')
  })

  it('rewrites the address and reports the feature on a switch', async () => {
    respond(feed(VIEW, CLICK))
    await mount('?source=profile')
    fireEvent.click(screen.getByRole('button', { name: 'Journey' }))
    expect(window.location.pathname).toBe(`${SESSION}/journey`)
    expect(window.location.search).toBe('?source=profile')
    expect(trackFeature).toHaveBeenLastCalledWith({ featureId: 'session.journey', featureName: 'Session journey' })
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    expect(window.location.pathname).toBe(SESSION)
    expect(window.location.search).toBe('?source=profile')
    expect(trackFeature).toHaveBeenLastCalledWith({ featureId: 'session.timeline', featureName: 'Session timeline' })
  })

  it('reads every page of the session for Journey', async () => {
    respond([CLICK], 't2')
    respond([VIEW])
    await mount('/journey')
    expect(getActivityFeed.mock.calls[1][0]).toMatchObject({
      distinctId: 'user-1',
      sessionId: 's-1',
      pageSize: 1000,
      pageToken: 't2',
      includeBots: true,
    })
    expect(screen.getByText('Pricing')).toBeTruthy()
  })

  it('says why the session could not be loaded', async () => {
    getActivityFeed.mockRejectedValueOnce(refusedBecause('QUERY_OUT_OF_TIME', Code.DeadlineExceeded))
    open()
    expect(await screen.findByText("This query didn't finish in time. Try again in a moment.")).toBeTruthy()
  })

  it('shows the error when a later page fails, and Retry starts over', async () => {
    respond([CLICK], 't2')
    getActivityFeed.mockRejectedValueOnce(new Error('offline'))
    open()
    await screen.findByText('Failed to load session')
    respond(feed(VIEW, CLICK))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await loaded()
    expect(screen.getByText('+3s')).toBeTruthy()
    expect(getActivityFeed.mock.calls[2][0].pageToken).toBe('')
  })

  it('draws the timeline a thousand events at a time, and the rest on request', async () => {
    const newestFirst = Array.from({ length: 1500 }, (_, i) => ev(1500 - i, 'scroll', { $url: 'https://pug.sh/' }))
    respond(newestFirst.slice(0, 1000), 't2')
    respond(newestFirst.slice(1000))
    await mount('?view=timeline')
    const peeks = () => document.querySelectorAll('[aria-label="Event details"]').length
    expect(peeks()).toBe(1000)
    fireEvent.click(screen.getByRole('button', { name: 'Show more events' }))
    expect(peeks()).toBe(1500)
  }, 15_000)

  it('says in both views when the session is cut at 5,000 events', async () => {
    getActivityFeed.mockImplementation(async ({ pageSize }) =>
      create(GetActivityFeedResponseSchema, {
        events: Array.from({ length: pageSize }, (_, i) =>
          ev(5000 - i, 'scroll', { $url: 'https://pug.sh/' }, { percent: 10 }),
        ),
        nextPageToken: 'more',
      }),
    )
    await mount()
    expect(getActivityFeed).toHaveBeenCalledTimes(6)
    expect(screen.getByText(CUT)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Journey' }))
    expect(screen.getByText(CUT)).toBeTruthy()
  }, 15_000)
})

const BOX = 'Leave out details that could identify the visitor'
const openCopy = () => fireEvent.click(screen.getByRole('button', { name: 'Copy for AI' }))
const box = () => screen.getByRole('checkbox', { name: BOX })

describe('copy for AI', () => {
  it('copies the session without the profile id, the box ticked to begin with', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    respond(feed(VIEW, CLICK))
    await mount()
    openCopy()
    expect(box().getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText(/KB\. That may be more/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }))
    await screen.findByRole('button', { name: 'Copied' })
    const text = writeText.mock.calls[0][0]
    const copied = JSON.parse(text)
    expect(text).toBe(JSON.stringify(copied, null, 2))
    expect(copied.session.id).toBe('s-1')
    expect(copied.session).not.toHaveProperty('profile')
    expect(text).not.toContain('user-1')
    expect(trackFeature).toHaveBeenLastCalledWith({
      featureId: 'session.copy_for_ai',
      featureName: 'Session copy for AI',
    })
  })

  it('names the profile once the box is unticked, and ticks it again on the next open', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    respond(feed(VIEW, CLICK))
    await mount()
    openCopy()
    fireEvent.click(box())
    expect(box().getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }))
    await screen.findByRole('button', { name: 'Copied' })
    expect(JSON.parse(writeText.mock.calls[0][0]).session.profile).toBe('user-1')
    openCopy()
    openCopy()
    expect(box().getAttribute('aria-checked')).toBe('true')
  })

  it('says Copied on a page the browser has translated', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    respond(feed(VIEW, CLICK))
    await mount()
    openCopy()
    translatePage(document.body)
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
  })

  it('says how big a large copy is', async () => {
    const searches = Array.from({ length: 600 }, (_, i) =>
      ev(i + 1, 'search', { $url: 'https://pug.sh/' }, { query: `${'x'.repeat(400)} ${i}` }),
    )
    respond(feed(VIEW, ...searches))
    await mount()
    openCopy()
    expect(screen.getByText(/^\d[\d,]* KB\. That may be more than your AI chat takes in one message\.$/)).toBeTruthy()
  }, 15_000)
})

describe('save as PDF', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reports the feature, then opens the print dialog', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    respond(feed(VIEW, CLICK))
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Save as PDF' }))
    expect(print).toHaveBeenCalledOnce()
    expect(trackFeature).toHaveBeenLastCalledWith({ featureId: 'session.pdf', featureName: 'Session PDF' })
    expect(trackFeature.mock.invocationCallOrder.at(-1)).toBeLessThan(print.mock.invocationCallOrder[0])
  })

  it('dates the print as it starts, whatever started it', async () => {
    respond(feed(VIEW, CLICK))
    await mount()
    expect(screen.queryByText(/^Saved from Pug on /)).toBeNull()
    act(() => {
      window.dispatchEvent(new Event('beforeprint'))
      // Read before the act ends, which flushes what React scheduled: the browser lays the print out as soon as the
      // listeners return, so the line has to be in the page by then.
      const line = screen.getByText(/^Saved from Pug on \w{3} \d{1,2}, \d{4}, \d{2}:\d{2} GMT/)
      expect(line.className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'print:block']))
    })
  })

  // What Chrome reports when the system names no zone. Intl refuses it back.
  it('dates the print where the browser has no zone', async () => {
    respond(feed(VIEW, CLICK))
    await mount()
    const options = { ...new Intl.DateTimeFormat().resolvedOptions(), timeZone: 'Etc/Unknown' }
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(options)
    act(() => void window.dispatchEvent(new Event('beforeprint')))
    expect(screen.getByText(/^Saved from Pug on .* GMT/)).toBeTruthy()
  })
})

describe('printing the timeline', () => {
  const scrolls = (count: number) =>
    Array.from({ length: count }, (_, i) => ev(count - i, 'scroll', { $url: 'https://pug.sh/' }))

  it('prints what the timeline holds back as a line, and leaves the switch and the icons off', async () => {
    const newestFirst = scrolls(1500)
    respond(newestFirst.slice(0, 1000), 't2')
    respond(newestFirst.slice(1000))
    await mount('?view=timeline')
    const line = screen.getByText('500 earlier events not shown')
    expect(line.className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'print:block']))
    expect(screen.getByRole('group', { name: 'Session view' }).closest('.print\\:hidden')).toBeTruthy()
    expect(document.querySelector('[aria-label="Event details"]')?.closest('.print\\:hidden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more events' }))
    expect(screen.queryByText('500 earlier events not shown')).toBeNull()
  }, 15_000)

  it('says one held-back event in the singular', async () => {
    const newestFirst = scrolls(1001)
    respond(newestFirst.slice(0, 1000), 't2')
    respond(newestFirst.slice(1000))
    await mount('?view=timeline')
    expect(screen.getByText('1 earlier event not shown')).toBeTruthy()
  }, 15_000)
})

describe('in another language', () => {
  const at = { $url: 'https://pug.sh/pricing' }
  const visit = feed(
    ev(0, 'page_view', {
      ...at,
      $pageTitle: 'Pricing',
      $utmSource: 'newsletter',
      $utmCampaign: 'spring',
      $browser: 'Chrome',
      $city: 'Pune',
    }),
    ev(2, 'page_view', { ...at, $pageTitle: 'Pricing' }),
    ...Array.from({ length: 30 }, (_, i) => ev(i + 3, 'click', at, { x: 1, y: i * 50, text: 'Go' })),
    ev(90, 'page_view', { $url: 'https://pug.sh/docs' }),
  )

  // The city, and the source the visit came from.
  it.each([
    ['Timeline', '', ['Pune']],
    ['Journey', '/journey', ['Pune', 'newsletter']],
  ])('marks its own text on the %s', async (_, address, values) => {
    speakTestLanguage()
    respond(visit)
    open(address)
    await screen.findByText('Chrome')
    expect(unmarkedTexts()).toEqual(values)

    fireEvent.click(screen.getByRole('button', { name: wide('Copy for AI') }))
    await screen.findByText(wide('Copy JSON'))
    expect(unmarkedTexts()).toEqual(values)
  })
})

// What a figure of the session says, such as its number of events.
const figure = (label: string) => screen.getByText(label, { selector: 'p' }).nextElementSibling?.textContent

describe('a passive event in a session', () => {
  const FAILED = passive(5, 'payment_failed', { $url: 'https://pug.sh/pricing', $passive: 'true' })
  const PAID = passive(3600, 'invoice_paid')

  it('is shown with its word, and counts in none of the numbers', async () => {
    respond(feed(passive(-60, 'app_update', { $browser: 'Firefox' }), VIEW, CLICK, FAILED, PAID))
    await mount()
    expect(['Duration', 'Events', 'Entry', 'Exit'].map(figure)).toEqual(['3s', '2', 'page_view', 'click'])
    expect(screen.getByText('2 event types')).toBeTruthy()
    expect(screen.queryByText('Firefox')).toBeNull()

    expect(screen.getAllByText('passive')).toHaveLength(3)
    expect(screen.getByText('+5s')).toBeTruthy()
    expect(screen.getByText('+60m0s')).toBeTruthy()
    // One from before its first event isn't before its start.
    expect(screen.getAllByText('+0s')).toHaveLength(2)
  })

  it('is in its journey too', async () => {
    respond(feed(VIEW, CLICK, FAILED))
    await mount('/journey')
    expect(screen.getByText('payment_failed')).toBeTruthy()
    expect(screen.getByText('passive')).toBeTruthy()
  })

  // The Events page links each event to its session, and a push alone is none.
  it('leaves it without numbers where nothing else is in it', async () => {
    respond(feed(passive(0, 'notification_received'), passive(60, 'notification_received')))
    await mount()
    expect(['Duration', 'Events', 'Entry', 'Exit'].map(figure)).toEqual(['–', '0', '–', '–'])
    expect(screen.getAllByText('passive')).toHaveLength(2)
    expect(screen.getByText('+1m0s')).toBeTruthy()
  })
})

describe("an assistant's session", () => {
  const call = (s: number) => ev(s, 'mcp_tool_called', {}, { toolName: 'search', clientName: 'claude-ai' })

  it('has the name of the assistant', async () => {
    respond(feed(passive(0, 'mcp_tools_listed', {}, { clientName: 'claude-ai' }), call(4), call(9)))
    await mount()
    expect(screen.getByText('Claude')).toBeTruthy()
  })

  // It opens there from the list of sessions, and no page of it went unrecorded.
  it('has the name in its journey too, where a visit has its pages', async () => {
    respond(feed(call(4), call(9)))
    await mount('/journey')
    expect(screen.getAllByText('Claude')).toHaveLength(2)
    expect(screen.queryByText('No page or screen recorded')).toBeNull()
  })

  it('is a visit when they did anything else in it', async () => {
    respond(feed(ev(0, 'page_view', { $url: 'https://pug.sh/', $browser: 'Firefox' }), call(4)))
    await mount()
    expect(screen.queryByText('Claude')).toBeNull()
    expect(screen.getByText('Firefox')).toBeTruthy()
  })

  // What is missing can be the page view that makes it a visit.
  it('is not taken for one when its start is missing', async () => {
    getActivityFeed.mockImplementation(async ({ pageSize }) =>
      create(GetActivityFeedResponseSchema, {
        events: Array.from({ length: pageSize }, (_, i) => call(5000 - i)),
        nextPageToken: 'more',
      }),
    )
    await mount('/journey')
    expect(screen.getByText(CUT)).toBeTruthy()
    expect(screen.queryByText('Claude')).toBeNull()
  }, 15_000)
})
