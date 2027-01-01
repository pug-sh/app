import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { createValidator } from '@bufbuild/protovalidate'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import type { ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  type Annotation,
  AnnotationSchema,
  CreateRequestSchema,
  type ListResponse,
  ListResponseSchema,
  Origin,
  UpdateRequestSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ListResponseSchema as GoalsListResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import IdentityAvatar from '@/components/identity-avatar'
import { annotationsRevisionAtom, rereadNotesAtom } from '@/data/annotations.atoms'
import { includeBotsAtom } from '@/data/bots.atoms'
import { activeNotesPrefsAtom, type NotesPrefs } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { BREAKDOWN_RESPONSE_LIMIT, readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { categoryLabel, NOTE_CATEGORIES } from '@/lib/note-categories'
import { rpc, size } from '@/test/annotations-rpc'
import { fakeResponse } from '@/test/fake-response'
import { goalsRPC } from '@/test/goals-rpc'
import {
  burstNote,
  chipsDrawn,
  clickWith,
  findChips,
  keepFading,
  lineChart,
  marker,
  markerOf,
  may,
  openComposer,
  openNotes,
  pageNote,
  personNote,
  pugNote,
  RISING,
  rangeNote,
  renderChart,
  renderPage,
  serveNotes,
  settle,
  startingOn,
  trendsOf,
  weekAfter,
  withNotes,
} from '@/test/note-charts'
import { appReleaseNote, goalSurgeNote, siteReleaseNote, surgeNote } from '@/test/pug-notes'
import { refusedBecause } from '@/test/rpc-errors'
import { READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { tap } from '@/test/tap'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  const { goalsRPC } = await import('@/test/goals-rpc')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    ...actual,
    annotationsRPCAtom: atom(rpc),
    goalsRPCAtom: atom(goalsRPC),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const [ROCKET, PARTY, FIRE, PUSHPIN, WARNING] = [0x1f680, 0x1f389, 0x1f525, 0x1f4cc, 0x26a0].map(codePoint =>
  String.fromCodePoint(codePoint),
)
const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z')
const SECOND_OF_MAY = { start: '2026-05-02T00:00:00Z' }
// Close enough in time to share a chip.
const STACK = [
  burstNote('Bots', '2026-05-02T10:40:00Z'),
  personNote('Ship', '2026-05-02T10:00:00Z'),
  personNote('Fix', '2026-05-02T10:20:00Z'),
]

// What a save says of a note that the page, of charts or a list, doesn't show.
const ELSEWHERE = "Note saved, at a time that isn't shown here."
const HIDDEN = 'Note saved, but your notes settings hide it.'
const UNREAD = "Note saved, but the notes couldn't be loaded."

const drawer = () => screen.getByRole('dialog')
const sheet = () => document.querySelector('[data-slot="sheet-content"]')
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const press = (name: string | RegExp, inside = within(drawer())) =>
  fireEvent.click(inside.getByRole('button', { name }))
const write = (text: string) => fireEvent.change(box(), { target: { value: text } })
const link = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Link' })
const writeLink = (uri: string) => fireEvent.change(link(), { target: { value: uri } })
const emojiButton = () => screen.getByRole('button', { name: /^Emoji: / })
// The emoji a note being written has, by name.
const emoji = () => emojiButton().getAttribute('aria-label')?.replace('Emoji: ', '')
const category = (name: string) => screen.getByRole('button', { name })
const pickEmoji = async (name: string) => {
  fireEvent.click(emojiButton())
  const suggested = await screen.findByRole('group', { name: 'Suggested' })
  fireEvent.click(within(suggested).getByRole('button', { name }))
  await waitFor(() => expect(suggested.isConnected).toBe(false))
}
type Row = 'Start' | 'End'
const dayOf = (row: Row) => screen.getByRole('button', { name: new RegExp(`^${row} date: `) })
const pickDay = async (row: Row, name: RegExp, monthsOn = 0) => {
  fireEvent.click(dayOf(row))
  const calendar = within(await screen.findByRole('dialog', { name: `${row} date` }))
  // Looked up once: finding a button by its name among a month of them is slow.
  const next = calendar.getByRole('button', { name: /Next Month/ })
  for (let month = 0; month < monthsOn; month++) fireEvent.click(next)
  press(name, calendar)
  await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))
}
const typeTime = (row: Row, value: string) =>
  fireEvent.change(screen.getByLabelText(`${row} time`), { target: { value } })
const escape = () => fireEvent.keyDown(drawer(), { key: 'Escape' })
const pressOutside = () => {
  fireEvent.pointerDown(document.body)
  fireEvent.click(document.body)
}
const deleteNote = () => {
  press('Delete')
  press('Delete?')
}
// What the drawer says is wrong.
const alerts = () =>
  within(drawer())
    .queryAllByRole('alert')
    .map(alert => alert.textContent)

// The toast saying message. The chart's hover box and the drawer, which fade out slowly, can say the same.
const toasted = async (message: string, type?: 'success') => {
  const toast = type ? `[data-sonner-toast][data-type="${type}"]` : '[data-sonner-toast]'
  const said = await screen.findByText(message, { selector: `${toast} *` })
  return within(said.closest('[data-sonner-toast]') as HTMLElement)
}

const toastSaying = (message: RegExp) => screen.queryByText(message, { selector: '[data-sonner-toast] *' })

// Holds a write's answer back until the test gives it.
const hold = (write: typeof rpc.create) => {
  let land = () => {}
  let refuse = () => {}
  const held = new Promise<void>((resolve, reject) => {
    land = resolve
    refuse = () => reject(new Error('unavailable'))
  })
  write.mockImplementationOnce(async (...request) => {
    await held
    return write.getMockImplementation()?.(...request)
  })
  return { land: () => act(async () => land()), refuse: () => act(async () => refuse()) }
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  toast.dismiss()
})

describe('reading', () => {
  it('a click opens the drawer with the note in full', async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('**Launch** [v2](https://x.dev)\nOn *every* plan', '2026-05-02T09:00:00Z'),
    ])

    const note = within(await openNotes(/^Launch v2/))

    screen.getByRole('dialog', { name: 'Launch v2' })
    expect(sheet()).toBeNull()
    expect(note.getByRole('link', { name: 'v2' }).getAttribute('href')).toBe('https://x.dev')
    expect(note.getByText('every').localName).toBe('em')
    expect(note.getByText(/^May 2, (2026, )?09:00 UTC$/)).toBeTruthy()
    expect(note.getByText('Ada')).toBeTruthy()
  })

  it('Enter on a focused chip opens it, and Esc closes it and refocuses the chip', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH])
    const chip = await marker(/^Launch/)
    act(() => chip.focus())

    // What a browser sends for Enter: a click that names no pointer.
    clickWith(chip, '')
    await screen.findByRole('dialog', { name: 'Launch' })
    await waitFor(() => expect(document.activeElement).not.toBe(chip))

    escape()
    await closed()
    expect(document.activeElement).toBe(chip)
  })

  // Held down, Enter presses whatever has the focus again and again: on Dismiss it would ask, then dismiss.
  it('starts with the focus on none of its actions', async () => {
    await renderChart(OrgRole.MEMBER, [burstNote('Bots', '2026-05-02T09:00:00Z')])

    const note = await openNotes(/^Bots/)

    await waitFor(() => expect(document.activeElement).toBe(note))
  })

  it("a stack lists its notes, people's latest first, and each opens in place", async () => {
    await renderChart(OrgRole.VIEWER, STACK)

    const list = within(await openNotes(/^3 notes/))
    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
    expect(list.getByText(/^May 2(, 2026)?$/)).toBeTruthy()
    const rows = list.getAllByRole('listitem').map(row => row.textContent)
    expect(rows).toEqual([
      expect.stringMatching(/^Fix/),
      expect.stringMatching(/^Ship/),
      expect.stringMatching(/^Bots/),
    ])

    press(/Ship/)
    expect(screen.getByRole('dialog', { name: 'Ship' })).toBeTruthy()
    expect(within(drawer()).queryByText(/Fix/)).toBeNull()

    press('Back to 3 notes')
    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
  })

  it("draws a person's avatar from their name, and pug's own mark", async () => {
    const { container } = render(<IdentityAvatar id="Ada" />)
    const avatar = container.querySelector('img')?.getAttribute('src')
    await renderChart(OrgRole.VIEWER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    const note = await openNotes(/^Launch/)
    await waitFor(() => expect(note.querySelector(`img[src="${avatar}"]`)).not.toBeNull())
    escape()
    await closed()

    expect((await openNotes(/^Bots/)).querySelector('img[src="/logo.svg"]')).not.toBeNull()
  })

  it("names the app that added a person's note, under the person's own avatar", async () => {
    const { container } = render(<IdentityAvatar id="Ada" />)
    const avatar = container.querySelector('img')?.getAttribute('src')
    await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-02T09:00:00Z', { clientHost: 'assistant.example' }),
    ])

    const note = await openNotes(/^Launch/)

    expect(within(note).getByText('Ada via assistant.example')).toBeTruthy()
    await waitFor(() => expect(note.querySelector(`img[src="${avatar}"]`)).not.toBeNull())
  })

  it("draws the note's emoji, and leaves those in its title in its name", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote(`Launch ${PARTY}`, '2026-05-02T09:00:00Z', { category: Category.RELEASE }),
    ])

    const note = await openNotes(/^Launch/)

    const drawn = [...note.querySelectorAll('img[src^="/twemoji/"]')].map(img => img.getAttribute('alt'))
    expect(drawn).toEqual([ROCKET, PARTY])
    expect(screen.getByRole('dialog', { name: `Launch ${PARTY}` })).toBeTruthy()
  })

  it("says a note's category, when it has one", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('v2', '2026-05-02T09:00:00Z', { category: Category.RELEASE }),
      personNote('Plain', '2026-05-03T09:00:00Z'),
    ])

    expect(within(await openNotes(/^v2/)).getByText('Release')).toBeTruthy()
    escape()
    await closed()

    const labels = NOTE_CATEGORIES.map(({ category }) => categoryLabel(category))
    expect(within(await openNotes(/^Plain/)).queryByText(text => labels.includes(text))).toBeNull()
  })

  it("the drawer shows the link's site", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('v2', '2026-05-02T09:00:00Z', { uri: 'https://www.x.dev/blog/v2' }),
      // The server takes such a link from an API key.
      personNote('Plain', '2026-05-03T09:00:00Z', { uri: 'https://' }),
    ])

    const site = within(await openNotes(/^v2/)).getByRole('link', { name: 'x.dev' })
    expect(site.getAttribute('href')).toBe('https://www.x.dev/blog/v2')
    expect([site.getAttribute('target'), site.getAttribute('rel')]).toEqual(['_blank', 'noreferrer'])
    expect(site.querySelector('img')?.getAttribute('src')).toBe('https://favicons.pug.sh/x.dev')
    escape()
    await closed()

    expect(within(await openNotes(/^Plain/)).queryByRole('link')).toBeNull()
  })

  // The icon service is outside the reader's network, so a private host's name stays in the browser.
  it.each([
    ['https://localhost:3000/a', 'localhost'],
    ['https://10.0.0.5/a', '10.0.0.5'],
    ['https://[::1]/a', '[::1]'],
    ['https://grafana.internal/d', 'grafana.internal'],
  ])('the drawer asks for no icon for %s', async (uri, site) => {
    await renderChart(OrgRole.VIEWER, [personNote('Ops', '2026-05-02T09:00:00Z', { uri })])

    const link = within(await openNotes(/^Ops/)).getByRole('link', { name: site })

    expect(link.getAttribute('href')).toBe(uri)
    expect(document.querySelector('img[src*="favicons.pug.sh"]')).toBeNull()
  })

  it('titles a burst with its count, and has the rest under it', async () => {
    const counts = { newVisitorCount: 222n, pageViewCount: 230n, os: 'Linux' }
    await renderChart(OrgRole.VIEWER, [burstNote('Bots', '2026-05-02T09:00:00Z', counts)])

    const note = within(await openNotes(/^222 new visitors, likely automated/))

    expect(screen.getByRole('dialog', { name: '222 new visitors, likely automated' })).toBeTruthy()
    expect(note.getByText('Usual').nextElementSibling?.textContent).toBe('at most 3 in half an hour')
    const setup = note.getByText('Setup').nextElementSibling
    expect(setup?.textContent).toBe('Linux')
    // A visitor's browser sent it, so a page translator leaves it alone.
    expect(setup?.getAttribute('translate')).toBe('no')
  })

  it("draws pug's note as a title and rows, and nothing in them as Markdown", async () => {
    const path = `/**a**/[b](https://x.dev)/${PARTY}`
    await renderChart(OrgRole.VIEWER, [pageNote('New page drew 24 visitors.', '2026-05-02T00:00:00Z', path)])

    const note = await openNotes(/^New page/)

    expect(within(note).getByText('Visitors').nextElementSibling?.textContent).toBe('24')
    expect(within(note).queryByText('New page drew 24 visitors.')).toBeNull()
    expect(note.textContent).toContain('New page /**a**/[b](https://x.dev)/')
    expect(note.querySelector('strong, b, a[href^="https:"]')).toBeNull()
    expect(note.querySelector('img[src="/twemoji/1f389.svg"]')).not.toBeNull()
  })

  it("leads from pug's note to its events and its chart, where pages can show them", async () => {
    const source = { case: 'trafficSource' as const, value: { referrerDomain: 'x.dev', visitorCount: 20n } }
    const best = {
      case: 'milestone' as const,
      value: { milestone: { case: 'bestDay' as const, value: { peakDayVisitorCount: 90n } } },
    }
    const { store } = await renderChart(OrgRole.VIEWER, [
      pugNote('Source', '2026-05-01T00:00:00Z', Origin.TRAFFIC_SOURCE, { details: source }),
      pugNote('Best', '2026-05-03T00:00:00Z', Origin.MILESTONE, { details: best }),
    ])
    store.set(includeBotsAtom, true)
    const links = (note: HTMLElement) =>
      within(note)
        .queryAllByRole('link')
        .map(link => link.textContent)

    const note = await openNotes(/^20 visitors from x\.dev/)
    expect(links(note)).toEqual(['See events', 'Open in Insights'])
    const [events, insights] = within(note)
      .getAllByRole('link')
      .map(link => link.getAttribute('href') ?? '')
    expect(events).toMatch(/\/events\?.*x\.dev/)
    expect(insights).toMatch(/\/insights\?.*x\.dev/)
    // The list leaves bots out, as the note's count does.
    fireEvent.click(within(note).getByRole('link', { name: 'See events' }))
    expect(store.get(includeBotsAtom)).toBe(false)
    escape()
    await closed()

    expect(links(await openNotes(/^Best day yet/))).toEqual([])
  })

  it('leads on to goals from a note that counted next steps', async () => {
    goalsRPC.list.mockResolvedValue(create(GoalsListResponseSchema))
    await renderChart(OrgRole.MEMBER, [surgeNote('x.dev', 20, { did: 3 }, SECOND_OF_MAY)])

    const link = await within(await openNotes(/^20 visitors/)).findByRole('link', { name: 'Pick what counts' })

    expect(link.getAttribute('href')).toBe('/p/p1/goals')
  })

  // Nothing in the note may move when the answer is in.
  it('has room for the way to goals until it knows whether there are any', async () => {
    goalsRPC.list.mockReturnValue(new Promise(() => {}))
    await renderChart(OrgRole.MEMBER, [surgeNote('x.dev', 20, { did: 3 }, SECOND_OF_MAY)])

    const note = within(await openNotes(/^20 visitors/))

    expect(note.getByText('Pick what counts').className).toContain('invisible')
  })

  it.each([
    ['counted goals', goalSurgeNote('x.dev', 20, [{ name: 'Contact', did: 3 }], SECOND_OF_MAY)],
    ['counted neither', surgeNote('x.dev', 20, undefined, SECOND_OF_MAY)],
  ])("doesn't from one that %s", async (_name, surge) => {
    await renderChart(OrgRole.MEMBER, [surge])

    const note = within(await openNotes(/^20 visitors/))

    expect(note.queryByText('Pick what counts')).toBeNull()
    expect(goalsRPC.list).not.toHaveBeenCalled()
  })

  it("leads from a site's new version to the site", async () => {
    await renderChart(OrgRole.VIEWER, [siteReleaseNote('app.example.com', 7, { start: '2026-05-02T08:57:00Z' })])

    const note = within(await openNotes(/^7 new versions of app\.example\.com/))

    const link = note.getByRole('link')
    expect([link.textContent, link.getAttribute('href')]).toEqual(['app.example.com', 'https://app.example.com/'])
    expect(link.querySelector('img')?.getAttribute('src')).toBe('https://favicons.pug.sh/app.example.com')
    expect(link.querySelector('[translate="no"]')?.textContent).toBe('app.example.com')
    expect(note.getByText('Release')).toBeTruthy()
  })

  it("leads from an app's new version to its people by version", async () => {
    const systems: Record<string, [number, number]> = { android: [214, 1840], ios: [40, 320] }
    await renderChart(OrgRole.VIEWER, [appReleaseNote('2.4.0', systems, { start: '2026-05-02T08:57:00Z' })])

    const note = within(await openNotes(/^Version 2\.4\.0 on Android and iOS/))

    expect(note.getByText('iOS').nextElementSibling?.textContent).toBe('40 of 320 people')
    const link = note.getByRole('link')
    expect(link.textContent).toBe('Open in Insights')
    expect(link.getAttribute('href')).toMatch(/\/insights\?.*appVersion/)
  })

  it.each([
    ["a site's", 'app.example.com', siteReleaseNote('app.example.com', 1, { start: '2026-05-02T08:57:00Z' })],
    ["an app's", '2.4.0', appReleaseNote('2.4.0', { android: [214, 1840] }, { start: '2026-05-02T08:57:00Z' })],
  ])(
    'keeps a page translator off %s name in the title of its new version, and off nothing else',
    async (_, name, note) => {
      await renderChart(OrgRole.VIEWER, [note])
      await openNotes(/ersion/)

      const title = screen.getByRole('heading', { name: /ersion/ })
      expect(title.closest('[translate]')).toBeNull()
      expect([...title.querySelectorAll('[translate="no"]')].map(({ textContent }) => textContent)).toEqual([name])
    },
  )

  it("puts a note's links under pug's own text, where that stands in for rows", async () => {
    // As from a newer server, which may count something this build has no words for.
    const value = { referrerDomain: 'x.dev', visitorCount: 20n, outcome: { visitorCount: 20n } }
    const details = { case: 'trafficSource' as const, value }
    const text = '20 visitors from x.dev on May 2. 3 of them signed up.'
    await renderChart(OrgRole.VIEWER, [pugNote(text, '2026-05-02T00:00:00Z', Origin.TRAFFIC_SOURCE, { details })])

    const note = within(await openNotes(/^20 visitors/))

    const link = note.getByRole('link', { name: 'See events' })
    const rest = note.getByText('3 of them signed up.')
    expect(rest.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("ends pug's note with what no row can say", async () => {
    const details = { case: 'trafficGap' as const, value: { usualDailyVisitorCount: 120n } }
    await renderChart(OrgRole.VIEWER, [pugNote('Gap', '2026-05-02T00:00:00Z', Origin.TRAFFIC_GAP, { details })])

    const note = within(await openNotes(/^Visitors fell far below usual/))

    expect(note.getByText('Usual').nextElementSibling?.textContent).toBe('about 120 a day')
    expect(note.getByText('Tracking may have stopped.')).toBeTruthy()
  })

  it("titles pug's other notes with their first sentence, and a person's with their first line", async () => {
    await renderChart(OrgRole.VIEWER, [
      pugNote('5 visitors from b.example.com on May 1.', '2026-05-01T00:00:00Z', Origin.TRAFFIC_SOURCE),
      pugNote(
        '20 visitors from a.example.com on May 2, usually none. Top landing page: /b.',
        '2026-05-02T00:00:00Z',
        Origin.TRAFFIC_SOURCE,
      ),
      personNote('Shipped. All of it', '2026-05-03T09:00:00Z'),
    ])

    await openNotes(/^5 visitors/)
    expect(screen.getByRole('dialog', { name: '5 visitors from b.example.com on May 1' })).toBeTruthy()
    escape()
    await closed()

    const note = within(await openNotes(/^20 visitors/))
    expect(screen.getByRole('dialog', { name: '20 visitors from a.example.com on May 2, usually none' })).toBeTruthy()
    expect(note.getByText('Top landing page: /b.')).toBeTruthy()
    escape()
    await closed()

    await openNotes(/^Shipped/)
    expect(screen.getByRole('dialog', { name: 'Shipped. All of it' })).toBeTruthy()
  })

  it('keeps a page whole in the title, whatever its path holds', async () => {
    const page = 'New page /docs/1. Getting started'
    const text = `${page} drew 24 visitors on May 3`
    await renderChart(OrgRole.VIEWER, [
      pageNote('New page.', '2026-05-02T00:00:00Z', '/docs/1. Getting started'),
      // Without its numbers, all there is to show is the text.
      pugNote(`${text}.`, '2026-05-03T00:00:00Z', Origin.PAGE_LAUNCH),
    ])

    await openNotes(new RegExp(`^${page}(?! drew)`))
    expect(screen.getByRole('dialog', { name: page })).toBeTruthy()
    escape()
    await closed()

    await openNotes(new RegExp(`^${text}`))
    expect(screen.getByRole('dialog', { name: text })).toBeTruthy()
  })

  // Its first item names it, but would be missing from the list if it were taken out as the title.
  it('keeps a list whole under its title', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('- Tweet\n- Mail', '2026-05-02T09:00:00Z')])

    const note = within(await openNotes(/^Tweet/))

    expect(note.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Tweet', 'Mail'])
  })

  it('one drawer a page', async () => {
    const charts = (
      <>
        {withNotes(lineChart(RISING))}
        {withNotes(lineChart(RISING))}
      </>
    )
    await renderPage(OrgRole.VIEWER, [LAUNCH], charts)
    const [first, second] = await findChips()

    fireEvent.click(first)
    await screen.findByRole('dialog')
    fireEvent.click(second)

    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))
    escape()
    await closed()
    expect(document.activeElement).toBe(second)
  })

  // Each of these goes once it is pressed, and the focus with it. Chrome says so, and Firefox and happy-dom don't.
  it('keeps the keyboard in it as it shows something else', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    for (const name of [/Ship/, /^Back/, /Fix/, 'Edit', 'Cancel']) {
      const button = within(drawer()).getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
      expect(button.isConnected).toBe(false)
      expect(document.activeElement).toBe(name === 'Edit' ? box() : drawer())
    }
  })

  it('a phone gets a bottom sheet', async () => {
    vi.stubGlobal('innerWidth', 400)
    await renderChart(OrgRole.VIEWER, [LAUNCH])

    expect(await openNotes(/^Launch/)).toBe(sheet())
    screen.getByRole('dialog', { name: 'Launch' })
  })

  it('opens at the marker pressed, and moves to the next one pressed', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Sale', '2026-05-01T09:00:00Z'), LAUNCH])
    const chips = await findChips()
    chips.forEach((chip, i) => {
      chip.getBoundingClientRect = () => DOMRect.fromRect({ x: 100 + 400 * i, y: 100, width: 28, height: 28 })
    })
    const placed = async () => {
      await settle()
      return Number(drawer().parentElement?.style.transform.match(/translate\((-?[\d.]+)px/)?.[1])
    }

    fireEvent.click(chips[0])
    await screen.findByRole('dialog')
    const first = await placed()
    fireEvent.click(chips[1])
    const second = await placed()

    expect(second - first).toBe(400)
  })

  it('opens again where its marker has moved to', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH])
    const [chip] = await findChips()
    let x = 100
    chip.getBoundingClientRect = () => DOMRect.fromRect({ x, y: 100, width: 28, height: 28 })
    const placed = async () => {
      await settle()
      return Number(drawer().parentElement?.style.transform.match(/translate\((-?[\d.]+)px/)?.[1])
    }

    fireEvent.click(chip)
    const first = await placed()
    escape()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    x = 150
    fireEvent.click(chip)

    expect((await placed()) - first).toBe(50)
  })

  // It is portaled out of <main>, which carries the app's own marker.
  it('keeps its text out of click capture', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH])

    const note = await openNotes(/^Launch/)

    expect(note.closest('main')).toBeNull()
    expect(note.closest('[data-pug-no-capture]')).not.toBeNull()
  })

  // React bubbles a portal's events to what its parent sits in, and a press on a dashboard tile selects it.
  it('keeps its presses from the tile its chart is in', async () => {
    const pressed = vi.fn()
    await renderPage(OrgRole.VIEWER, [LAUNCH], <div onMouseDown={pressed}>{withNotes(lineChart(RISING))}</div>)

    fireEvent.mouseDown(await openNotes(/^Launch/))

    expect(pressed).not.toHaveBeenCalled()
  })

  it("stays on its note when the chart's buckets change under it", async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [LAUNCH])
    await openNotes(/^Launch/)

    await redraw(lineChart(startingOn(10, 11, 12)))
    await settle()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
  })

  it('goes with its page, and stays away when the page comes back', async () => {
    const charts = withNotes(lineChart(RISING))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LAUNCH], charts)
    await openNotes(/^Launch/)

    await redraw(<p>Another page</p>)
    expect(screen.queryByRole('dialog')).toBeNull()

    await redraw(charts)
    await marker(/^Launch/)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('acting on a note', () => {
  const actions = () =>
    within(drawer())
      .queryAllByRole('button')
      .map(button => button.textContent)

  it('a viewer sees no Edit, Delete or Dismiss', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    await openNotes(/^Launch/)
    expect(actions()).toEqual(['Copy link', 'Close'])
    escape()
    await closed()

    await openNotes(/^Bots/)
    expect(actions()).toEqual(['Copy link', 'Close'])
  })

  it("a burst offers Dismiss, a person's note Delete", async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    await openNotes(/^Launch/)
    expect(actions()).toEqual(['Edit', 'Copy link', 'Delete', 'Add note', 'Close'])
    escape()
    await closed()

    await openNotes(/^Bots/)
    expect(actions()).toEqual(['Copy link', 'Dismiss', 'Add note', 'Close'])
  })

  it("treats every note pug writes as a burst: Dismiss, no Edit, pug's mark", async () => {
    await renderChart(OrgRole.MEMBER, [
      pugNote('Fewer visitors', '2026-05-03T09:00:00Z', Origin.TRAFFIC_GAP, { category: Category.DATA }),
    ])

    const note = await openNotes(/^Fewer visitors/)
    expect(actions()).toEqual(['Copy link', 'Dismiss', 'Add note', 'Close'])
    expect(note.querySelector('img[src="/logo.svg"]')).not.toBeNull()
  })

  it.each([
    ['the pointer leaves', fireEvent.mouseLeave],
    ['the focus leaves', fireEvent.blur],
    ['something else is tapped', () => tap(within(drawer()).getByRole('heading'))],
  ])('asks before it deletes, until %s', async (_name, leave) => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const note = within(await openNotes(/^Launch/))

    press('Delete')
    leave(note.getByRole('button', { name: 'Delete?' }))

    expect(note.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(rpc.delete).not.toHaveBeenCalled()
  })

  it('closes with its last note, whose chip goes', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    deleteNote()

    await closed()
    expect(chipsDrawn()).toHaveLength(0)
    expect(rpc.delete).toHaveBeenCalledExactlyOnceWith({ id: 'id-Launch' }, { headers: { 'x-project-id': 'p1' } })
  })

  it('shows the note it closes on until it has faded out', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    keepFading()
    const note = await openNotes(/^Launch/)

    deleteNote()

    await waitFor(() => expect(note.hasAttribute('data-closed')).toBe(true))
    expect(within(note).getByRole('heading').textContent).toBe('Launch')
  })

  it('goes back to what is left of a stack, and shows the last one in full', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    press(/Ship/)
    deleteNote()
    await screen.findByRole('dialog', { name: '2 notes' })

    press(/Bots/)
    press('Dismiss')
    press('Dismiss?')
    expect(await screen.findByRole('dialog', { name: 'Fix' })).toBeTruthy()
    expect(within(drawer()).queryByRole('button', { name: /^Back/ })).toBeNull()
  })

  it('says when a note could not be deleted, and lets it be tried again', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    rpc.delete.mockRejectedValueOnce(new Error('unavailable'))
    await openNotes(/^Launch/)

    deleteNote()
    expect((await within(drawer()).findByRole('alert')).textContent).toBe("Couldn't delete the note.")

    press('Delete?')
    await closed()
    expect(rpc.delete).toHaveBeenCalledTimes(2)
  })

  it('says when a note could not be deleted after the drawer closed', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const deletion = hold(rpc.delete)
    await openNotes(/^Launch/)
    deleteNote()
    escape()
    await closed()

    await deletion.refuse()

    expect(await screen.findByText("Couldn't delete the note.")).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes an edit, and keeps the time the note had', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    press('Edit')
    expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeTruthy()
    expect(box().value).toBe('Launch')
    expect(document.activeElement).toBe(box())
    write(' Relaunch ')
    press('Save')

    expect(await screen.findByRole('dialog', { name: 'Relaunch' })).toBeTruthy()
    const [{ id, text, startTime }, options] = rpc.update.mock.calls[0]
    expect({ id, text, startTime }).toEqual({ id: 'id-Launch', text: 'Relaunch', startTime: LAUNCH.startTime })
    expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
  })

  it("Edit sends the form's fields in the mask", async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-02T09:00:00Z', { emoji: PARTY, category: Category.RELEASE, uri: 'https://x.dev' }),
    ])
    await openNotes(/^Launch/)

    press('Edit')
    expect([emoji(), category('Release').getAttribute('aria-pressed'), link().value]).toEqual([
      PARTY,
      'true',
      'https://x.dev',
    ])
    press('Incident')
    writeLink('')
    press('Save')

    await waitFor(() => expect(within(drawer()).queryByText('Incident')).not.toBeNull())
    expect(within(drawer()).queryByRole('link')).toBeNull()
    expect(rpc.update.mock.calls[0][0]).toEqual({
      id: 'id-Launch',
      text: 'Launch',
      startTime: LAUNCH.startTime,
      endTime: undefined,
      ongoing: false,
      emoji: PARTY,
      category: Category.INCIDENT,
      uri: '',
      updateMask: { paths: ['text', 'start_time', 'end_time', 'ongoing', 'emoji', 'category', 'uri'] },
    })
  })

  // A browser leaves it at the start, and happy-dom at the end, so only the call tells them apart.
  it('puts the caret after the text', async () => {
    const select = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange')
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    press('Edit')

    expect(select).toHaveBeenLastCalledWith('Launch'.length, 'Launch'.length)
  })

  // The charts then draw none of their notes, and neither can the drawer. The edit is not lost.
  it('closes when the notes fail to load after an edit, and says that it was saved', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))

    press('Save')

    await toasted(UNREAD, 'success')
    await closed()
  })

  it('keeps the form while an edit is on its way, and says when it fails', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')

    press('Save')
    expect(box().readOnly).toBe(true)
    expect(link().readOnly).toBe(true)
    press('Release')
    expect(category('Release').getAttribute('aria-pressed')).toBe('false')
    press('Save')
    expect(rpc.update).toHaveBeenCalledOnce()

    await edit.refuse()
    expect(within(drawer()).getByRole('alert').textContent).toBe("Couldn't save the note.")
    expect(box().value).toBe('Relaunch')
    expect(box().readOnly).toBe(false)
  })

  it('says so when the server refuses an edited emoji', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    rpc.update.mockRejectedValueOnce(refusedBecause('ANNOTATION_EMOJI_UNSUPPORTED'))
    await openNotes(/^Launch/)
    press('Edit')
    await pickEmoji(PUSHPIN)

    press('Save')

    const refusal = await within(drawer()).findByRole('alert')
    expect(refusal.textContent).toBe("Pug can't draw that emoji yet. Pick another one.")
  })

  it('gives the text back when an edit fails after the drawer closed', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    press('Save')
    press('Close')
    await closed()

    await edit.refuse()

    const failure = await toasted("Couldn't save the note.")
    const text = failure.getByText(/^Relaunch/)
    expect(text.textContent).toMatch(/^Relaunch\nMay 2, (2026, )?09:00 UTC$/)
    expect(text.closest('[data-pug-no-capture]')).not.toBeNull()
  })

  it('leaves the drawer on another note when an edit lands', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH, personNote('Sale', '2026-05-03T09:00:00Z')])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    press('Save')
    press('Close')
    await closed()
    await openNotes(/^Sale/)

    await edit.land()
    await settle()

    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })
})

describe('an ongoing note', () => {
  const at = (time: string) => vi.setSystemTime(new Date(time))
  const since = (start: string, fields?: Parameters<typeof personNote>[2]) =>
    personNote('Campaign', start, { ongoing: true, ...fields })
  const opened = async (note = since('2026-05-02T09:00:00Z'), role = OrgRole.MEMBER) => {
    const view = await renderChart(role, [note])
    await openNotes(/^Campaign/)
    return view
  }
  const button = (name: string) => within(drawer()).queryByRole('button', { name })
  const isOff = (name: string) => button(name)?.getAttribute('aria-disabled') === 'true'
  const alert = () => within(drawer()).queryByRole('alert')?.textContent
  // What was pressed can be gone, and the keyboard stays in the drawer.
  const keepsFocus = () => waitFor(() => expect(drawer().contains(document.activeElement)).toBe(true))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    at('2026-05-03T12:00:41Z')
  })

  it('ends now, at the minute', async () => {
    await opened()
    expect(within(drawer()).getByText(/ to now, 1 day 3 hours$/)).toBeTruthy()
    const end = button('End now')
    end?.focus()

    press('End now')

    await waitFor(() =>
      expect(within(drawer()).getByText(/ to May 3, (2026, )?12:00 UTC, 1 day 3 hours$/)).toBeTruthy(),
    )
    expect(rpc.update).toHaveBeenCalledTimes(1)
    const { id, endTime, ongoing, updateMask } = rpc.update.mock.calls[0][0]
    expect([id, endTime && timestampDate(endTime).toISOString(), ongoing]).toEqual([
      'id-Campaign',
      '2026-05-03T12:00:00.000Z',
      false,
    ])
    expect(updateMask?.paths).toEqual(['end_time', 'ongoing'])
    expect(button('End now')).toBeNull()
    await keepsFocus()
  })

  it('is ended by no viewer, and no other note is', async () => {
    const { unmount } = await opened(undefined, OrgRole.VIEWER)
    expect(button('End now')).toBeNull()
    unmount()

    await renderChart(OrgRole.MEMBER, [rangeNote('Sale', '2026-05-01T09:00:00Z', '2026-05-02T09:00:00Z')])
    await openNotes(/^Sale/)
    expect(button('Edit')).not.toBeNull()
    expect(button('End now')).toBeNull()
  })

  it.each([
    ['in its first minute', '2026-05-03T12:00:00Z', 'A range lasts at least a minute.'],
    // It would end at 12:00, though it has run for longer by now.
    ['at a minute too close to its start', '2026-05-03T11:59:30Z', 'A range lasts at least a minute.'],
  ])('says why it cannot end %s', async (_name, start, reason) => {
    await opened(since(start))
    expect(isOff('End now')).toBe(true)
    expect(button('End now')?.title).toBe(reason)
    expect(alert()).toBeUndefined()

    press('End now')

    expect(alert()).toBe(reason)
    expect(rpc.update).not.toHaveBeenCalled()
  })

  // The server holds a range to 400 days only where a person sets it, and not where an ongoing note ends.
  it('ends now after 400 days', async () => {
    // An id as the server gives them, which the request is checked for.
    await opened(since('2025-03-28T11:00:00Z', { id: 'a'.repeat(20) }))
    expect([isOff('End now'), button('End now')?.title]).toEqual([false, ''])

    press('End now')

    await waitFor(() => expect(button('End now')).toBeNull())
    const request = rpc.update.mock.calls[0][0]
    const { violations = [] } = createValidator().validate(UpdateRequestSchema, create(UpdateRequestSchema, request))
    expect(violations.map(String)).toEqual([])
    expect([request.endTime && timestampDate(request.endTime).toISOString(), request.ongoing]).toEqual([
      '2026-05-03T12:00:00.000Z',
      false,
    ])
  })

  it('can end once its first minute is over, with the drawer open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    at('2026-05-03T12:00:20Z')
    await opened(since('2026-05-03T12:00:00Z'))
    press('End now')
    expect(alert()).toBe('A range lasts at least a minute.')

    await act(() => vi.advanceTimersByTimeAsync(41_000))

    expect(within(drawer()).getByText(/ to now, 1 minute$/)).toBeTruthy()
    expect([isOff('End now'), button('End now')?.title, alert()]).toEqual([false, '', undefined])
  })

  it.each([
    ['why', new ConnectError('the project is read-only', Code.PermissionDenied), 'the project is read-only'],
    ['that', new Error('unavailable'), "Couldn't end the note."],
  ])('says %s it could not be ended, and lets it be tried again', async (_name, refusal, message) => {
    await opened()
    rpc.update.mockRejectedValueOnce(refusal)

    press('End now')
    await waitFor(() => expect(alert()).toBe(message))

    press('End now')
    await waitFor(() => expect(button('End now')).toBeNull())
    expect(alert()).toBeUndefined()
  })

  // An edit would put back the end it had.
  it('is neither edited nor deleted while it ends', async () => {
    await opened()
    const end = hold(rpc.update)
    press('End now')

    for (const name of ['End now', 'Delete', 'Edit']) {
      expect(isOff(name)).toBe(true)
      press(name)
    }
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(button('Delete?')).toBeNull()

    await end.land()
    await waitFor(() => expect(button('End now')).toBeNull())
    expect([isOff('Delete'), isOff('Edit')]).toEqual([false, false])
    expect(rpc.update).toHaveBeenCalledTimes(1)
  })

  it('stays locked while it ends as the window narrows to a phone', async () => {
    await opened()
    const end = hold(rpc.update)
    press('End now')
    await act(async () => (window as unknown as HappyDOMWindow).happyDOM.setInnerWidth(400))

    expect(isOff('Delete')).toBe(true)
    await end.land()
  })

  // Until then its chart still has it as ongoing.
  it('is ended once, however slow its notes are to come back', async () => {
    await opened()
    const read = hold(rpc.list)
    press('End now')
    await waitFor(() => expect(rpc.list).toHaveBeenCalledTimes(2))

    expect(isOff('End now')).toBe(true)

    await read.land()
    await waitFor(() => expect(button('End now')).toBeNull())
  })

  describe('that has run for 14 days', () => {
    const START = '2026-05-02T09:00:00Z'
    const LATER = '2026-05-20T09:00:00Z'
    const asks = () => within(drawer()).queryByText('Still running?') !== null
    // Whether it is asked about when it is opened then.
    const asksAt = async (time: string, note = since(START), role = OrgRole.MEMBER) => {
      at(time)
      const { unmount } = await opened(note, role)
      const asked = asks()
      unmount()
      return asked
    }

    it('is asked about, whether it still does', async () => {
      expect(await asksAt('2026-05-16T08:59:00Z')).toBe(false)
      expect(await asksAt('2026-05-16T09:00:00Z')).toBe(true)
      expect(await asksAt('2026-05-16T09:00:00Z', undefined, OrgRole.VIEWER)).toBe(false)
    })

    // Whoever wrote or changed it then knew that it runs.
    it('is asked about 14 days after it was last changed', async () => {
      const note = since(START, { updateTime: timestampFromDate(new Date('2026-05-10T09:00:00Z')) })
      expect(await asksAt('2026-05-24T08:59:00Z', note)).toBe(false)
      expect(await asksAt('2026-05-24T09:00:00Z', note)).toBe(true)
    })

    it('can be ended from there', async () => {
      at(LATER)
      await opened(since(START))
      press('End now')
      await waitFor(() => expect(asks()).toBe(false))
      expect(rpc.update).toHaveBeenCalledTimes(1)
    })

    it('is asked about no more for 14 days, once told to keep going', async () => {
      at(LATER)
      const { unmount } = await opened(since(START))
      button('Keep going')?.focus()

      press('Keep going')

      expect(asks()).toBe(false)
      expect(button('End now')).not.toBeNull()
      expect(rpc.update).not.toHaveBeenCalled()
      await keepsFocus()
      unmount()

      expect(await asksAt('2026-06-03T08:59:00Z')).toBe(false)
      expect(await asksAt('2026-06-03T09:00:00Z')).toBe(true)
    })

    it('is asked about whatever another was told', async () => {
      at(LATER)
      const trial = personNote('Trial', '2026-05-01T06:00:00Z', { ongoing: true })
      await renderChart(OrgRole.MEMBER, [trial, since('2026-05-02T12:00:00Z')])
      await openNotes(/^Trial/)
      press('Keep going')
      escape()
      await closed()

      await openNotes(/^Campaign/)
      expect(asks()).toBe(true)
    })

    it('keeps going for now where storage takes nothing', async () => {
      at(LATER)
      await opened(since(START))
      const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      })
      // React reports what a handler throws there, and goes on.
      const thrown = vi.fn()
      window.addEventListener('error', thrown)
      press('Keep going')
      window.removeEventListener('error', thrown)
      refusal.mockRestore()

      expect(asks()).toBe(false)
      expect(thrown).not.toHaveBeenCalled()
    })

    it('leaves storage with the others of the last 14 days', async () => {
      const kept = { recent: Date.parse('2026-05-06T09:01:00Z'), old: Date.parse('2026-05-06T09:00:00Z') }
      localStorage.setItem('pug:keptNotes', JSON.stringify(kept))
      at(LATER)
      await opened(since(START))

      press('Keep going')

      expect(JSON.parse(localStorage.getItem('pug:keptNotes') ?? '')).toEqual({
        recent: kept.recent,
        'id-Campaign': Date.parse(LATER),
      })
    })
  })
})

describe('writing a note', () => {
  it('opens on the text box, named, with the time it will have', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])

    const text = await openComposer(container)

    expect(
      within(screen.getByRole('dialog', { name: 'Add note' })).getByText(/^May 2, (2026, )?00:00 UTC$/),
    ).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(text))
  })

  it("saves at its bucket's start", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    write('  Launch  ')
    press('Save')

    await marker(/^Launch, May\s2/)
    const [{ text, startTime }, options] = rpc.create.mock.calls[0]
    expect({ text, at: timestampDate(startTime) }).toEqual({ text: 'Launch', at: new Date('2026-05-02T00:00:00Z') })
    expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
  })

  it('a new note shows at once', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockReturnValue(new Promise(() => {}))
    await openComposer(container)

    write('**Launch** v2')
    press('Save')

    await closed()
    expect(await marker(/^Launch v2, May\s2/)).toBeTruthy()
  })

  it('a new note has its emoji, category and link from the start', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch https://x.dev/v2')
    press('Release')
    await pickEmoji(PARTY)
    const save = hold(rpc.create)

    press('Save')
    await closed()

    expect(markerOf(await marker(/^Launch/)).querySelector('img')?.alt).toBe(PARTY)
    await save.land()
    await openNotes(/^Launch/)
    expect(within(drawer()).getByText('Release')).toBeTruthy()
    expect(within(drawer()).getByRole('link', { name: 'x.dev' }).getAttribute('href')).toBe('https://x.dev/v2')
    expect(rpc.create.mock.calls[0][0]).toMatchObject({
      emoji: PARTY,
      category: Category.RELEASE,
      uri: 'https://x.dev/v2',
    })
  })

  it('a category switches a default emoji, and keeps a chosen one', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    expect(emoji()).toBe(PUSHPIN)

    press('Release')
    expect(emoji()).toBe(ROCKET)
    // Picking the default changes nothing.
    await pickEmoji(ROCKET)
    press('Incident')
    expect(emoji()).toBe(FIRE)
    // A second press takes the category off again.
    press('Incident')
    expect(category('Incident').getAttribute('aria-pressed')).toBe('false')
    expect(emoji()).toBe(PUSHPIN)

    press('Release')
    await pickEmoji(PARTY)
    press('Incident')
    expect(emoji()).toBe(PARTY)
  })

  it("draws its link's icon until an emoji is picked, and offers it back", async () => {
    const ICON = 'https://favicons.pug.sh/github.com'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === ICON
          ? fakeResponse('', { headers: { 'content-type': 'image/png' } })
          : Promise.reject(new TypeError('not stubbed')),
      ),
    )
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch https://github.com/pug-sh/pug/releases/1')
    await waitFor(() => expect(emoji()).toBe("the link's icon"))
    press('Release')
    expect(emoji()).toBe("the link's icon")

    await pickEmoji(PARTY)
    expect(emoji()).toBe(PARTY)
    await pickEmoji("The link's icon")
    expect(emoji()).toBe("the link's icon")
    press('Save')
    await closed()

    expect(rpc.create.mock.calls[0][0].emoji).toBe('')
    expect(
      markerOf(await marker(/^Launch/))
        .querySelector('img')
        ?.getAttribute('src'),
    ).toBe(ICON)
  })

  it('asks for no icon of a link an app chose, until someone writes another', async () => {
    const CHOSEN = 'https://chosen.example.com/v2'
    const fetcher = vi.fn(async (_url: string) => fakeResponse('', { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetcher)
    const asked = () => fetcher.mock.calls.map(([url]) => url).filter(url => url.startsWith('https://favicons.pug.sh/'))
    await renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-02T09:00:00Z', { uri: CHOSEN, uriSetByClient: true }),
    ])

    const site = within(await openNotes(/^Launch/)).getByRole('link', { name: 'chosen.example.com' })
    expect(site.getAttribute('href')).toBe(CHOSEN)
    expect(document.querySelector('img[src*="favicons.pug.sh"]')).toBeNull()

    press('Edit')
    expect(emoji()).toBe(PUSHPIN)
    writeLink('https://gitlab.com/pug-sh')
    await waitFor(() => expect(emoji()).toBe("the link's icon"))
    // Written again, it is the app's as before: the server keeps it so.
    writeLink(CHOSEN)
    await waitFor(() => expect(emoji()).toBe(PUSHPIN))
    expect(asked()).toEqual(['https://favicons.pug.sh/gitlab.com'])
  })

  // The text's other addresses are the app's too.
  it('keeps the link an app chose when its address goes from the text', async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Live at https://chosen.example.com and https://other.example.com', '2026-05-02T09:00:00Z', {
        uri: 'https://chosen.example.com',
        uriSetByClient: true,
      }),
    ])
    await openNotes(/^Live at/)
    press('Edit')

    write('Live at https://other.example.com')
    expect(link().value).toBe('https://chosen.example.com')
  })

  // The same emoji can be spelled with U+FE0F after it, as the default is, or without.
  it('switches a default emoji in its other spelling too', async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Gap', '2026-05-02T09:00:00Z', { emoji: WARNING, category: Category.DATA }),
    ])
    await openNotes(/^Gap/)
    press('Edit')

    press('Release')

    expect(emoji()).toBe(ROCKET)
  })

  it('the link fills from the first https URL, until edited', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    write('Live at http://x.dev, https://x.dev/a and https://x.dev/b')
    expect(link().value).toBe('https://x.dev/a')
    write('Live')
    expect(link().value).toBe('')

    write('Live at https://x.dev/a')
    writeLink('https://pug.sh')
    write('Live at https://x.dev/b')
    expect(link().value).toBe('https://pug.sh')
    writeLink('')
    write('Live at https://x.dev/b!')
    expect(link().value).toBe('')
    // Text without a link has the same empty one, which is no reason to follow it again.
    write('Live')
    write('Live at https://x.dev/c')
    expect(link().value).toBe('')
  })

  it.each([
    ['an http link', 'http://x.dev'],
    // The browser would refuse it too, in words of its own.
    ['a link without https', 'x.dev'],
  ])('%s is refused before saving', async (_name, address) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch')
    writeLink(address)
    expect(within(drawer()).queryByRole('alert')).toBeNull()

    press('Save')

    const problem = within(drawer()).getByRole('alert')
    expect(problem.textContent).toBe('Links must start with https://')
    expect(document.activeElement).toBe(link())
    expect(link().getAttribute('aria-invalid')).toBe('true')
    expect(link().getAttribute('aria-describedby')).toBe(problem.id)
    expect(rpc.create).not.toHaveBeenCalled()

    writeLink(' https://x.dev/?filter[plan]=pro ')
    expect(within(drawer()).queryByRole('alert')).toBeNull()
    press('Save')
    await closed()
    expect(rpc.create.mock.calls[0][0].uri).toBe('https://x.dev/?filter%5Bplan%5D=pro')
  })

  it('a refused emoji says so and keeps the draft', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockRejectedValueOnce(refusedBecause('ANNOTATION_EMOJI_UNSUPPORTED'))
    await openComposer(container)
    write('Launch')
    press('Release')
    await pickEmoji(PARTY)
    writeLink('https://x.dev')

    press('Save')

    expect((await screen.findByRole('alert')).textContent).toBe("Pug can't draw that emoji yet. Pick another one.")
    expect(chipsDrawn()).toHaveLength(0)
    expect([box().value, emoji(), link().value]).toEqual(['Launch', PARTY, 'https://x.dev'])
    expect(category('Release').getAttribute('aria-pressed')).toBe('true')
  })

  it('a save that fails takes the chip away and brings the composer back with the text', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    expect(chipsDrawn()).toHaveLength(1)

    await save.refuse()

    expect((await within(await screen.findByRole('dialog')).findByRole('alert')).textContent).toBe(
      "Couldn't save the note.",
    )
    expect(box().value).toBe('Launch')
    expect(chipsDrawn()).toHaveLength(0)

    press('Save')
    await closed()
    expect(await marker(/^Launch, May\s2/)).toBeTruthy()
    expect(rpc.create.mock.calls[1]).toEqual(rpc.create.mock.calls[0])
  })

  it('comes back from a failed save on the notes it was opened on', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    rpc.create.mockRejectedValueOnce(new Error('unavailable'))
    await openNotes(/^3 notes/)
    press('Add note')
    write('Second')
    press('Save')
    await screen.findByRole('alert')

    press('Cancel')

    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
  })

  // The note being read, or written, has the drawer now.
  it('gives the text back when a save fails while the drawer is on another note', async () => {
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-03T09:00:00Z')])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    writeLink('https://x.dev')
    press('Save')
    await closed()
    await openNotes(/^Sale/)

    await save.refuse()

    const failure = await toasted("Couldn't save the note.")
    const text = failure.getByText(/^Launch/)
    expect(text.textContent).toMatch(/^Launch\nhttps:\/\/x\.dev\nMay 2, /)
    expect(text.closest('[data-pug-no-capture]')).not.toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })

  // The reader has moved on, though the other note's drawer has closed since.
  it('gives the text back when a save fails after another note was opened and closed', async () => {
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-03T09:00:00Z')])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Sale/)
    escape()
    await closed()

    await save.refuse()

    expect(screen.queryByRole('dialog')).toBeNull()
    const failure = await toasted("Couldn't save the note.")
    expect(failure.getByText(/^Launch/).textContent).toMatch(/^Launch\nMay 2, /)
  })

  // Reopened there, the composer would save the text to the other project.
  it.each<[string, (page: Awaited<ReturnType<typeof renderPage>>) => Promise<void>]>([
    ['leaving the page', page => page.redraw(<p>Another page</p>)],
    [
      'a switch to another project',
      page => act(async () => page.store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))),
    ],
  ])('gives the text back when a save fails after %s', async (_name, leave) => {
    render(<Toaster />)
    const page = await renderPage(OrgRole.MEMBER, [], withNotes(lineChart(RISING)))
    const save = hold(rpc.create)
    await openComposer(page.container)
    // The link field has its link too, which the text gives back already.
    write('Launch, see https://x.dev')
    press('Save')
    await closed()

    await leave(page)
    expect(chipsDrawn()).toHaveLength(0)
    await save.refuse()

    const failure = await toasted("Couldn't save the note.")
    expect(failure.getByText(/^Launch/).textContent).toMatch(/^Launch, see https:\/\/x\.dev\nMay 2, /)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
  ])('saves once on %s+Enter, and not on Enter alone', async (_name, modifier) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    keepFading()
    const text = await openComposer(container)
    write('Launch')

    fireEvent.keyDown(text, { key: 'Enter' })
    expect(rpc.create).not.toHaveBeenCalled()

    // The form takes keys until it has faded out.
    fireEvent.keyDown(text, { key: 'Enter', ...modifier })
    await act(async () => {})
    fireEvent.keyDown(text, { key: 'Enter', ...modifier })
    await act(async () => {})
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('saves on Ctrl+Enter anywhere in the form, but not in the emoji picker', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch')
    fireEvent.click(emojiButton())
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Search emoji' }), { key: 'Enter', ctrlKey: true })
    expect(rpc.create).not.toHaveBeenCalled()

    fireEvent.keyDown(category('Release'), { key: 'Enter', ctrlKey: true })

    await closed()
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('takes as long a note as the server does, and no empty one', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { maxLength } = await openComposer(container)
    const check = (length: number) =>
      createValidator().validate(
        CreateRequestSchema,
        create(CreateRequestSchema, { text: 'a'.repeat(length), startTime: timestampFromDate(new Date()) }),
      ).kind
    expect([check(0), check(maxLength), check(maxLength + 1)]).toEqual(['invalid', 'valid', 'invalid'])

    write('  ')
    press('Save')
    expect(rpc.create).not.toHaveBeenCalled()
  })

  // At its bucket's start it would get a chip of its own, beside the one it was added from.
  it("adds to a chip's notes at the chip's own time", async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    press('Add note')
    write('Second')
    press('Save')

    expect(await marker(/^4 notes/)).toBeTruthy()
    expect(timestampDate(rpc.create.mock.calls[0][0].startTime)).toEqual(new Date('2026-05-02T10:00:00Z'))
  })

  // A note at the range's own start would be on no chart of this window, and gone as soon as it was saved. The window
  // starts partway through its first day, which the chart draws whole.
  it.each([
    ['chip', '2026-05-02T12:00:00Z', /^2 notes, May\s1/],
    ['pill', '2026-05-20T00:00:00Z', /^Launch, May\s1/],
  ])("adds to a range from before the window at the chart's start, from its %s", async (_name, end, chip) => {
    const range = { ...may(1, 4), from: new Date('2026-05-01T09:30:00Z') }
    await renderChart(OrgRole.MEMBER, [rangeNote('Sale', '2026-04-20T09:00:00Z', end)], undefined, range)
    await openNotes(/^Sale/)

    press('Add note')
    expect(within(drawer()).getByText(/^May 1, (2026, )?00:00 UTC$/)).toBeTruthy()
    write('Launch')
    press('Save')

    expect(await marker(chip)).toBeTruthy()
    expect(timestampDate(rpc.create.mock.calls[0][0].startTime)).toEqual(new Date('2026-05-01T00:00:00Z'))
  })

  describe('leaves a form the notes it was opened from', () => {
    it.each([
      ['Cancel', () => press('Cancel')],
      ['Esc', escape],
    ])('on %s', async (_name, leave) => {
      await renderChart(OrgRole.MEMBER, STACK)
      await openNotes(/^3 notes/)

      press('Add note')
      write('Second')
      leave()
      await settle()
      screen.getByRole('dialog', { name: '3 notes' })

      press(/Ship/)
      press('Edit')
      leave()
      await settle()
      expect(screen.getByRole('dialog', { name: 'Ship' })).toBeTruthy()

      press('Edit')
      expect(box().value).toBe('Ship')
    })
  })

  it.each([
    ['Cancel', () => press('Cancel')],
    ['Esc', escape],
    ['Close', () => press('Close')],
  ])('closes on %s when it was opened from the chart', async (_name, leave) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    leave()

    await closed()
    expect(rpc.create).not.toHaveBeenCalled()
  })

  it.each<[string, (container: HTMLElement) => unknown]>([
    ['the chart', container => openComposer(container, 1)],
    [
      'a note',
      async () => {
        await openNotes(/^Launch/)
        press('Add note')
      },
    ],
  ])('opened from %s, closes on a press outside, unless that would lose what was typed', async (_name, open) => {
    const { container } = await renderChart(OrgRole.MEMBER, [LAUNCH])
    await open(container)
    pressOutside()
    await closed()

    await open(container)
    write('Sale')
    pressOutside()
    await settle()
    expect(box().value).toBe('Sale')
  })

  // A press there would open what it landed on in place of what was typed.
  it('keeps the page behind from a press while it is open', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Sale')

    const backdrop = document.querySelector<HTMLElement>('[role="presentation"][data-base-ui-inert]')
    expect(backdrop?.style.inset).toBe('0')
    fireEvent.pointerDown(backdrop as HTMLElement)
    fireEvent.click(backdrop as HTMLElement)
    await settle()
    expect(box().value).toBe('Sale')
  })

  describe('on a phone', () => {
    beforeEach(() => vi.stubGlobal('innerWidth', 400))

    it('keeps what was typed on a press outside', async () => {
      const { container } = await renderChart(OrgRole.MEMBER, [])
      await openComposer(container)
      write('Sale')
      const overlay = document.querySelector('[data-slot="sheet-overlay"]') as HTMLElement
      fireEvent.pointerDown(overlay)
      fireEvent.click(overlay)
      await settle()

      expect(box().value).toBe('Sale')
    })

    it('leaves a form for the notes it was opened from on Esc', async () => {
      await renderChart(OrgRole.MEMBER, STACK)
      await openNotes(/^3 notes/)
      press('Add note')
      escape()
      await settle()

      screen.getByRole('dialog', { name: '3 notes' })
    })
  })

  it.each<[string, () => unknown]>([
    ['a category', () => press('Release')],
    ['an emoji', () => pickEmoji(PUSHPIN)],
    ['a link', () => writeLink('https://x.dev')],
    ['an end', () => press('Add an end')],
    ['a start', () => pickDay('Start', /May 1st/)],
  ])('keeps %s on a press outside', async (_name, change) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    await change()
    await settle()

    pressOutside()
    await settle()

    expect(box()).toBeTruthy()
  })

  // A press on a dashboard tile selects it, and React bubbles one in the picker up to it.
  it("keeps the emoji picker's presses from the tile its chart is in", async () => {
    const pressed = vi.fn()
    const tile = <div onMouseDown={pressed}>{withNotes(lineChart(RISING))}</div>
    const { container } = await renderPage(OrgRole.MEMBER, [], tile)
    await openComposer(container)
    fireEvent.click(emojiButton())

    fireEvent.mouseDown(await screen.findByRole('group', { name: 'Suggested' }))

    expect(pressed).not.toHaveBeenCalled()
  })

  it('closes the emoji suggestions on Esc, and not the composer', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write(':roc')
    await screen.findByRole('listbox')

    fireEvent.keyDown(box(), { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box().value).toBe(':roc')

    fireEvent.keyDown(box(), { key: 'Escape' })
    await closed()
  })

  // The server gives a note its id, so until then there is nothing to edit or delete.
  it('opens no note the server has yet to answer for', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-02T01:00:00Z')])
    const save = hold(rpc.create)
    await openNotes(/^Sale/)
    press('Add note')
    write('Launch')
    press('Save')
    await closed()

    fireEvent.click(await marker(/^2 notes/))
    expect(await screen.findByRole('dialog', { name: 'Sale' })).toBeTruthy()
    escape()
    await closed()
    await save.land()
    await openNotes(/^2 notes/)
    expect(within(drawer()).getAllByRole('listitem')).toHaveLength(2)
    escape()
    await closed()

    hold(rpc.create)
    await openComposer(container, 3)
    write('Ship')
    press('Save')
    await closed()
    const chip = await marker(/^Ship/)
    expect(chip.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(chip)
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // A window past 1,000 notes still draws the one just saved, so its writer sees it land.
  it('draws a saved note in a window holding more notes than a read takes', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 500 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await screen.findByText(/^Showing only the earliest notes/)

    hold(rpc.list)
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()

    expect(await marker(/^Launch, May\s3/)).toBeTruthy()
  })

  // The second save has the notes read again before the first one's read has landed.
  it('keeps a saved note on the chart while another is saved', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = async (text: string, day: number) => {
      const read = hold(rpc.list)
      await openComposer(container, day)
      write(text)
      press('Save')
      await closed()
      return read
    }
    const first = await save('Launch', 1)
    const second = await save('Ship', 3)

    await first.land()
    expect(chipsDrawn()).toHaveLength(2)
    await second.land()
    expect(chipsDrawn()).toHaveLength(2)
  })

  // The server had stored it, but not answered yet, when the sale's note was deleted and the notes read again.
  it('draws a saved note once when a read has it before its save is done', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-01T09:00:00Z')])
    const store = rpc.create.getMockImplementation()
    let answer = () => {}
    rpc.create.mockImplementationOnce(async (...request) => {
      const response = await store?.(...request)
      await new Promise<void>(resolve => {
        answer = resolve
      })
      return response
    })
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Sale/)
    deleteNote()
    await closed()

    hold(rpc.list)
    await act(async () => answer())

    expect(await marker(/^Launch, May\s3/)).toBeTruthy()
    expect(chipsDrawn()).toHaveLength(1)
  })

  it("keeps the note's chip in place as the server's note takes over", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    const chip = await marker(/^Launch/)
    const read = hold(rpc.list)

    await save.land()
    expect(chipsDrawn()).toEqual([chip])
    expect(chip.getAttribute('aria-disabled')).toBeNull()

    await read.land()
    expect(chipsDrawn()).toEqual([chip])
    expect(screen.getByRole('button', { name: /^Launch/ })).toBe(chip)
  })

  // The read after its save can land after the one after its delete.
  it('takes a saved note off the chart once it is deleted, though its save is still being read', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const read = hold(rpc.list)
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Launch/)
    deleteNote()

    await waitFor(() => expect(chipsDrawn()).toHaveLength(0))
    await closed()
    await read.land()
    expect(chipsDrawn()).toHaveLength(0)
  })
})

describe('when a note is', () => {
  // An id as the server gives them, which it asks an edit for.
  const id = 'a'.repeat(20)
  const SALE = rangeNote('Sale', '2026-05-01T09:00:00Z', '2026-05-02T09:00:00Z', { id })
  const TRIAL = personNote('Trial', '2026-05-01T09:00:00Z', { ongoing: true, id })
  const compose = async () => {
    const { container, store } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Sale')
    return store
  }
  const edit = async (note = SALE) => {
    const { store } = await renderChart(OrgRole.MEMBER, [note])
    await openNotes(new RegExp(`^${note.text}`))
    press('Edit')
    return store
  }
  const at = (time: string) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(time))
  }
  // What a request says of it, when it is one the server takes.
  const sent = (schema: typeof CreateRequestSchema | typeof UpdateRequestSchema) => {
    const request = (schema === CreateRequestSchema ? rpc.create : rpc.update).mock.calls[0][0]
    const { violations = [] } = createValidator().validate(schema, create(schema, request))
    expect(violations.map(String)).toEqual([])
    const { startTime, endTime, ongoing } = request
    return {
      start: timestampDate(startTime).toISOString(),
      end: endTime && timestampDate(endTime).toISOString(),
      ongoing,
    }
  }
  // On daily buckets a note starts with its day.
  it.each([
    ['1 hour', '2026-05-02T01:00:00.000Z', false],
    ['1 day', '2026-05-03T00:00:00.000Z', false],
    ['1 week', '2026-05-09T00:00:00.000Z', false],
    ['until now', '2026-05-03T12:00:00.000Z', false],
    ['still going', undefined, true],
  ])('each preset sets the end: %s', async (preset, end, ongoing) => {
    at('2026-05-03T12:00:41Z')
    await compose()
    press('Add an end')
    press(preset)

    press('Save')
    await closed()

    expect(sent(CreateRequestSchema)).toEqual({ start: '2026-05-02T00:00:00.000Z', end, ongoing })
  })

  it('a new range has its bar at once', async () => {
    at('2026-05-03T12:00:00Z')
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockReturnValue(new Promise(() => {}))
    await openComposer(container, 1)
    write('Sale')
    press('Add an end')
    await pickDay('End', /May 2nd/)
    press('Save')
    await closed()

    expect(await marker(/^Sale, May\s1 to May\s2/)).toBeTruthy()
    expect(document.querySelectorAll('[data-note-bar]')).toHaveLength(1)
  })

  // The fields have the rest, and a second line of it would move them under the pointer.
  it('heads its form with its start alone', async () => {
    await compose()
    press('Add an end')
    press('1 week')
    expect(within(drawer()).getByText(/^May 2, (2026, )?00:00 UTC$/)).toBeTruthy()

    await pickDay('Start', /May 14th/)
    expect(within(drawer()).getByText(/^May 14, (2026, )?00:00 UTC$/)).toBeTruthy()
  })

  // For a moment it has none there, as typing goes on from the hour to the minute.
  it('keeps the focus in a box that is typed in, in Firefox', async () => {
    await edit()
    const clock = screen.getByLabelText('End time')
    const taken = vi.fn()
    drawer().addEventListener('focus', taken)

    clock.focus()
    clock.blur()
    typeTime('End', '11:30')
    clock.focus()
    await settle()

    expect(taken).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(clock)
  })

  // The app's own calendar draws its days anew for the one picked, and the keyboard's focus goes with the old ones.
  it('has the focus on its date again once a day is picked', async () => {
    await compose()
    fireEvent.click(dayOf('Start'))
    const last = await screen.findByRole('button', { name: /May 2nd.*selected/ })
    await waitFor(() => expect(document.activeElement).toBe(last))

    const next = screen.getByRole('button', { name: /May 1st/ })
    next.focus()
    fireEvent.click(next)
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))

    expect(document.activeElement).toBe(dayOf('Start'))
  })

  it.each<[string, string, () => unknown, string]>([
    [
      'under a minute',
      '2026-05-02T00:00:30Z',
      () => {
        press('Add a time')
        press('until now')
      },
      'A range lasts at least a minute.',
    ],
    [
      '401 days on',
      '2026-05-03T12:00:00Z',
      () => pickDay('End', /June 6th, 2027/, 13),
      'A range can last at most 400 days.',
    ],
  ])('an end %s is refused before saving', async (_name, now, change, reason) => {
    at(now)
    await compose()
    press('Add an end')
    await change()

    press('Save')

    expect(alerts()).toEqual([reason])
    expect(rpc.create).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(dayOf('End'))

    press('1 day')
    press('Save')
    await closed()
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('can last 400 days', async () => {
    await compose()
    press('Add an end')
    await pickDay('End', /June 5th, 2027/, 13)
    press('Save')
    await closed()

    expect(sent(CreateRequestSchema).end).toBe('2027-06-06T00:00:00.000Z')
  })

  // Enter in the box saves, and says there what is wrong.
  it('leaves the focus in a box that is wrong', async () => {
    await edit(rangeNote('Sale', '2026-05-01T09:00:00Z', '2026-05-01T12:00:00Z'))
    const clock = screen.getByLabelText('End time')
    clock.focus()
    typeTime('End', '08:00')
    expect(alerts()).toEqual([])

    fireEvent.submit(clock)

    expect(alerts()).toEqual(['The end must be after the start.'])
    expect(document.activeElement).toBe(clock)
    expect(rpc.update).not.toHaveBeenCalled()
  })

  it('a refused range keeps the draft', async () => {
    await compose()
    rpc.create.mockRejectedValueOnce(refusedBecause('ANNOTATION_RANGE_INVALID'))
    press('Add an end')
    press('1 week')

    press('Save')

    expect((await screen.findByRole('alert')).textContent).toBe('The end must be 1 minute to 400 days after the start.')
    expect(chipsDrawn()).toHaveLength(0)
    expect([box().value, dayOf('Start').textContent, dayOf('End').textContent]).toEqual([
      'Sale',
      expect.stringMatching(/^May 2/),
      expect.stringMatching(/^May 8/),
    ])
  })

  it('Edit sets the start and the end', async () => {
    await edit()
    typeTime('Start', '10:30')
    await pickDay('End', /May 3rd/)
    typeTime('End', '18:00')

    press('Save')

    await waitFor(() => expect(within(drawer()).getByText(/10:30 to May 3, (2026, )?18:00 UTC/)).toBeTruthy())
    expect(sent(UpdateRequestSchema)).toEqual({
      start: '2026-05-01T10:30:00.000Z',
      end: '2026-05-03T18:00:00.000Z',
      ongoing: false,
    })
  })

  // The form takes no change by then, so a box that did would show a time the note hasn't got.
  it('takes no other time while it saves', async () => {
    await edit()
    const save = hold(rpc.update)
    const clocks = ['Start time', 'End time'].map(name => screen.getByLabelText<HTMLInputElement>(name))

    press('Save')
    expect(clocks.map(({ readOnly }) => readOnly)).toEqual([true, true])

    await save.refuse()
    expect(clocks.map(({ readOnly }) => readOnly)).toEqual([false, false])
  })

  it('Edit can turn a range back into a point', async () => {
    await edit()
    press('Remove end')

    press('Save')

    await waitFor(() => expect(within(drawer()).getByText(/^May 1, (2026, )?09:00 UTC$/)).toBeTruthy())
    expect(sent(UpdateRequestSchema)).toEqual({ start: '2026-05-01T09:00:00.000Z', end: undefined, ongoing: false })
    expect(rpc.update.mock.calls[0][0].updateMask?.paths).toEqual(expect.arrayContaining(['end_time', 'ongoing']))
  })

  // The server holds a range to 400 days where a person sets it, so one that ran longer can still end, and keeps its
  // length through later edits. A start can be set that far back.
  describe('that ran past 400 days', () => {
    const MIGRATION = personNote('Migration', '2025-03-01T09:00:00Z', { ongoing: true, id })
    const MIGRATED = rangeNote('Migration', '2025-03-01T09:00:00Z', '2026-05-03T12:00:00Z', { id })

    it('ends until now', async () => {
      at('2026-05-03T12:00:41Z')
      await edit(MIGRATION)
      press('until now')

      press('Save')

      await waitFor(() => expect(rpc.update).toHaveBeenCalledOnce())
      expect(sent(UpdateRequestSchema)).toEqual({
        start: '2025-03-01T09:00:00.000Z',
        end: '2026-05-03T12:00:00.000Z',
        ongoing: false,
      })
    })

    it('takes an edit of its text', async () => {
      await edit(MIGRATED)
      expect(alerts()).toEqual([])
      write('Migration, done')

      press('Save')

      await waitFor(() => expect(rpc.update).toHaveBeenCalledOnce())
      expect(sent(UpdateRequestSchema).end).toBe('2026-05-03T12:00:00.000Z')
    })

    it('refuses a moved end', async () => {
      await edit(MIGRATED)
      await pickDay('End', /May 2nd/)

      press('Save')

      expect(alerts()).toEqual(['A range can last at most 400 days.'])
      expect(rpc.update).not.toHaveBeenCalled()
    })
  })

  it('an edit leaves an ongoing note going', async () => {
    await edit(TRIAL)
    expect(screen.getByText('Still going')).toBeTruthy()
    write('Trial of the new plan')

    press('Save')

    await waitFor(() => expect(rpc.update).toHaveBeenCalledOnce())
    expect(sent(UpdateRequestSchema)).toEqual({ start: '2026-05-01T09:00:00.000Z', end: undefined, ongoing: true })
  })

  it('an edit that changed nothing closes on a press outside', async () => {
    await edit()
    pressOutside()
    await closed()
  })

  it.each<[string, Annotation, () => unknown]>([
    ['start', SALE, () => typeTime('Start', '10:30')],
    ['end', SALE, () => typeTime('End', '10:30')],
    ['end, as it goes on', SALE, () => press('still going')],
    ['end, as it no longer does', TRIAL, () => press('Remove end')],
  ])('an edit stays on a press outside once it changed the %s', async (_name, note, change) => {
    await edit(note)
    await change()
    pressOutside()
    await settle()
    expect(dayOf('Start')).toBeTruthy()
  })

  it.each<[string, () => void, RegExp]>([
    [
      'a time of day',
      () => {
        press('Add a time')
        typeTime('Start', '10:30')
      },
      /^Sale\nMay 1, (2026, )?10:30 UTC$/,
    ],
    [
      'a range',
      () => {
        press('Add an end')
        press('1 week')
      },
      /^Sale\nMay 1(, 2026)? to May 7(, 2026)?, 7\sdays$/,
    ],
    [
      'one still going',
      () => {
        press('Add an end')
        press('still going')
      },
      /^Sale\nMay 1, (2026, )?00:00 UTC to now, 2\sdays$/,
    ],
  ])('is given back with the text when its form is gone: %s', async (_name, change, when) => {
    at('2026-05-03T00:00:00Z')
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [LAUNCH])
    const save = hold(rpc.create)
    await openComposer(container, 1)
    write('Sale')
    change()
    press('Save')
    await closed()
    await openNotes(/^Launch/)

    await save.refuse()

    const failure = await toasted("Couldn't save the note.")
    expect(failure.getByText(/^Sale/).textContent).toMatch(when)
  })

  // Held down, the key would go on to whatever has the focus by then.
  it('takes a held Enter for one press, but not in the text', async () => {
    await compose()
    press('Add an end')
    const isTaken = (element: Element, repeat: boolean) => fireEvent.keyDown(element, { key: 'Enter', repeat })
    expect([isTaken(dayOf('End'), false), isTaken(dayOf('End'), true), isTaken(box(), true)]).toEqual([
      true,
      false,
      true,
    ])
  })

  describe("that its chart doesn't show", () => {
    beforeEach(() => {
      render(<Toaster />)
    })

    it.each([
      ['a new note', compose],
      ['an edit', () => edit(LAUNCH)],
    ])('is saved, and says so: %s', async (_name, open) => {
      await open()
      await pickDay('Start', /April 30th/)
      press('Save')

      await closed()
      expect(await toasted(ELSEWHERE, 'success')).toBeTruthy()
      expect(chipsDrawn()).toHaveLength(0)
    })

    it.each([
      ['a new note', compose],
      ['an edit', () => edit(LAUNCH)],
    ])("is saved, and says when the reader's own settings hide it: %s", async (_name, open) => {
      const store = await open()
      act(() => store.set(activeNotesPrefsAtom, { categories: [Category.INCIDENT] }))
      press('Save')

      await toasted(HIDDEN, 'success')
      expect(chipsDrawn()).toHaveLength(0)
    })

    it('gives no toast for one it shows', async () => {
      const store = await compose()
      act(() => store.set(activeNotesPrefsAtom, { categories: [Category.UNSPECIFIED] }))
      press('Save')
      await marker(/^Sale/)
      await settle()
      expect(toastSaying(/^Note saved/)).toBeNull()
    })

    it.each<[string, typeof rpc.create, (container: HTMLElement) => unknown]>([
      [
        'a new note',
        rpc.create,
        async container => {
          await openComposer(container, 1)
          write('Sale')
        },
      ],
      [
        'an edit',
        rpc.update,
        async () => {
          await openNotes(/^Launch/)
          press('Edit')
        },
      ],
    ])('says nothing of it once the page is left: %s', async (_name, request, open) => {
      const page = await renderPage(OrgRole.MEMBER, [LAUNCH], withNotes(lineChart(RISING)))
      const save = hold(request)
      await open(page.container)
      await pickDay('Start', /April 30th/)
      press('Save')

      await page.redraw(<p>Another page</p>)
      await save.land()
      await settle()

      expect(request).toHaveBeenCalledOnce()
      expect(screen.queryByText(ELSEWHERE)).toBeNull()
    })

    it('says that it was saved when the notes fail to load after it', async () => {
      await compose()
      rpc.list.mockRejectedValueOnce(new Error('unavailable'))
      press('Save')

      await toasted(UNREAD, 'success')
      expect(chipsDrawn()).toHaveLength(0)
    })

    // The charts draw none then, and each says why.
    it('gives no toast for it when the notes are too many', async () => {
      await compose()
      rpc.list.mockResolvedValue(create(ListResponseSchema, { nextPageToken: 'more' }))
      press('Save')
      await closed()
      await settle()
      expect(toastSaying(/^Note saved/)).toBeNull()
    })

    // The read holds the earliest notes, and this one among them.
    it("says when the reader's own settings hide it in a window holding more notes than a read takes", async () => {
      const store = await compose()
      const served = rpc.list.getMockImplementation() as (window: unknown) => Promise<ListResponse>
      rpc.list.mockImplementation(async window =>
        create(ListResponseSchema, { annotations: (await served(window)).annotations, nextPageToken: 'more' }),
      )
      act(() => store.set(activeNotesPrefsAtom, { categories: [Category.INCIDENT] }))
      press('Save')

      await toasted(HIDDEN, 'success')
    })
  })
})

// On screen a chip says so.
describe('to a screen reader, a saved note', () => {
  const region = (container: HTMLElement) => container.querySelector('[aria-live="polite"]') as HTMLElement

  it.each<[string, typeof rpc.create, (container: HTMLElement) => unknown]>([
    [
      'a new one',
      rpc.create,
      async container => {
        await openComposer(container, 3)
        write('Sale')
        press('Save')
      },
    ],
    [
      'an edit',
      rpc.update,
      async () => {
        await openNotes(/^Launch/)
        press('Edit')
        write('Launch day')
        press('Save')
      },
    ],
    [
      'one that ends',
      rpc.update,
      async () => {
        await openNotes(/^Trial/)
        press('End now')
      },
    ],
  ])('is announced: %s', async (_name, request, save) => {
    const trial = personNote('Trial', '2026-05-01T09:00:00Z', { ongoing: true })
    const { container } = await renderChart(OrgRole.MEMBER, [LAUNCH, trial])
    const answer = hold(request)

    await save(container)
    await waitFor(() => expect(request).toHaveBeenCalledOnce())
    expect(region(container).textContent).toBe('')

    await answer.land()
    await waitFor(() => expect(region(container).textContent).toBe('Note saved'))
    // An open drawer hides the page behind it from a screen reader.
    expect(region(container).closest('[aria-hidden="true"]')).toBeNull()
  })

  // It says nothing when a region's words are put back as they were.
  it('is announced again, for each', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = async (text: string, day: number) => {
      await openComposer(container, day)
      write(text)
      press('Save')
      await marker(new RegExp(`^${text}`))
      await waitFor(() => expect(region(container).textContent).toBe('Note saved'))
      return region(container).firstChild
    }

    const first = await save('Sale', 1)
    await closed()
    await save('Launch', 3)

    await waitFor(() => expect(region(container).firstChild).not.toBe(first))
    expect(region(container).textContent).toBe('Note saved')
  })

  it('is told of by the toast alone, where there is one', async () => {
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Sale')
    await pickDay('Start', /April 30th/)
    press('Save')

    await toasted(ELSEWHERE, 'success')
    expect(region(container).textContent).toBe('')
  })

  it('is no note the server refused', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockRejectedValueOnce(new Error('unavailable'))
    await openComposer(container)
    write('Sale')
    press('Save')

    await waitFor(() => expect(alerts()).toEqual(["Couldn't save the note."]))
    expect(region(container).textContent).toBe('')
  })
})

describe('the chart a note is written on', () => {
  const PURCHASES = trendsOf('purchase')
  const onPurchases = (notes: Annotation[] = [], role = OrgRole.MEMBER) =>
    renderChart(role, notes, undefined, undefined, { chartQuery: PURCHASES })
  const chip = () => within(drawer()).queryByRole('button', { name: /^On: / })
  const savedOn = (call = 0) => rpc.create.mock.calls[call][0].chartQuery
  const openChart = { name: 'Open chart' }

  it.each<[string, (container: HTMLElement) => unknown]>([
    ['the chart', container => openComposer(container, 1)],
    [
      'a note',
      async () => {
        await openNotes(/^Launch/)
        press('Add note')
      },
    ],
  ])('is saved with one written from %s', async (_name, open) => {
    const { container } = await onPurchases([LAUNCH])
    await open(container)
    expect(chip()?.textContent).toBe('On: purchase')

    write('Sale')
    press('Save')
    await closed()

    expect(savedOn()).toEqual(PURCHASES)
  })

  it('is left out by a press on its chip, which goes', async () => {
    const { container } = await onPurchases()
    await openComposer(container)
    write('Sale')
    const pressed = chip() as HTMLElement
    act(() => pressed.focus())

    fireEvent.click(pressed)

    expect(chip()).toBeNull()
    // From where the keyboard saves it.
    expect(document.activeElement).toBe(box())
    press('Save')
    await closed()
    expect(savedOn()).toBeUndefined()
  })

  // A phone would open its keyboard over the form.
  it('is left out by a tap without a move to the text', async () => {
    const { container } = await onPurchases()
    await openComposer(container)
    await settle()
    const tapped = chip() as HTMLElement
    act(() => tapped.focus())

    clickWith(tapped, 'touch')

    expect(chip()).toBeNull()
    expect(document.activeElement).toBe(drawer())
  })

  it('is still there when a save fails', async () => {
    const { container } = await onPurchases()
    rpc.create.mockRejectedValueOnce(new Error('unavailable'))
    await openComposer(container)
    write('Sale')
    press('Save')
    await screen.findByRole('alert')

    expect(chip()).toBeTruthy()
    press('Save')
    await closed()
    expect(savedOn(1)).toEqual(PURCHASES)
  })

  it('is named in the drawer, to a viewer as well', async () => {
    const signups = { chartQuery: trendsOf('signup', 'signup_verified') }
    await onPurchases([personNote('Launch', '2026-05-02T09:00:00Z', signups)], OrgRole.VIEWER)

    await openNotes(/^Launch/)

    expect(within(drawer()).getByText(sentence('Written on: signup, signup_verified'))).toBeTruthy()
  })

  it('is named by its saved event, which a page without one has to ask for', async () => {
    savedEventsRPC.list.mockResolvedValue({ savedEvents: [SIGNED_UP] })
    const chart = { chartQuery: trendsOf(SIGNED_UP_KIND) }
    await renderChart(
      OrgRole.MEMBER,
      [personNote('Launch', '2026-05-02T09:00:00Z', chart)],
      undefined,
      undefined,
      chart,
    )
    expect(savedEventsRPC.list).not.toHaveBeenCalled()

    await openNotes(/^Launch/)
    expect(await within(drawer()).findByText(sentence('Written on: Signed up'))).toBeTruthy()
    press('Add note')
    expect(chip()?.textContent).toBe('On: Signed up')
    expect(savedEventsRPC.list).toHaveBeenCalledTimes(1)
  })

  it('opens around the note, for a viewer as well', async () => {
    const signups = { chartQuery: trendsOf('signup') }
    await onPurchases([personNote('Launch', '2026-05-02T09:00:00Z', signups)], OrgRole.VIEWER)

    await openNotes(/^Launch/)

    const { pathname, search } = within(drawer()).getByRole<HTMLAnchorElement>('link', openChart)
    const { eventFilters, timeRange } = readFilterQueryParams(search)
    expect(pathname).toBe('/p/p1/insights')
    expect(eventFilters.map(({ kind }) => kind)).toEqual(['signup'])
    expect(timeRange).toEqual({ from: new Date('2026-04-29T00:00:00Z'), to: new Date('2026-05-05T23:59:59.999Z') })
  })

  // Insights includes them for that event by itself.
  it('opens without bots as a choice where it has them for its saved event', async () => {
    savedEventsRPC.list.mockResolvedValue({ savedEvents: [READ_BY_AI] })
    const chartQuery = { ...trendsOf(READ_BY_AI_KIND), includeBots: true }
    await onPurchases([personNote('Launch', '2026-05-02T09:00:00Z', { chartQuery })])
    await openNotes(/^Launch/)
    expect(await within(drawer()).findByText(sentence('Written on: Read by an assistant'))).toBeTruthy()
    const { search } = within(drawer()).getByRole<HTMLAnchorElement>('link', openChart)
    expect(readIncludeBotsParam(search)).toBe(false)
  })

  it('does not open where the insights page could not draw it', async () => {
    const entryPages = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      session: { metric: SessionMetric.ENTRY, scope: { kind: 'page_view' } },
      breakdowns: [{ property: '$pathname' }],
      breakdownLimit: BREAKDOWN_RESPONSE_LIMIT,
    })
    await onPurchases([personNote('Launch', '2026-05-02T09:00:00Z', { chartQuery: entryPages })])

    await openNotes(/^Launch/)

    expect(within(drawer()).getByText(sentence('Written on: page_view'))).toBeTruthy()
    expect(within(drawer()).queryByRole('link', openChart)).toBeNull()
  })

  // Not changed by someone who edits the note on another.
  it('is neither shown nor sent by an edit', async () => {
    await onPurchases([personNote('Launch', '2026-05-02T09:00:00Z', { chartQuery: trendsOf('signup') })])
    await openNotes(/^Launch/)
    press('Edit')
    expect(chip()).toBeNull()

    write('Relaunch')
    press('Save')

    await waitFor(() => expect(rpc.update).toHaveBeenCalledOnce())
    const [{ chartQuery, updateMask }] = rpc.update.mock.calls[0]
    expect([chartQuery, updateMask.paths.includes('chart_query')]).toEqual([undefined, false])
  })

  it('is nothing to say where nobody tells what is charted', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)
    expect(within(drawer()).queryByText(/^Written on/)).toBeNull()
    press('Close')
    await closed()

    await openComposer(container, 1)
    expect(chip()).toBeNull()
  })
})

describe('a note someone else has changed', () => {
  const OPENED = personNote('Launch', '2026-05-02T09:00:00Z', { etag: '1' })
  const CHANGED = 'This note changed since you opened it.'
  const REFUSED = `${CHANGED} Your edit is below: save again to replace it.`
  // What the server has from now on.
  const change = (text: string, fields?: Parameters<typeof personNote>[2], start = '2026-05-02T10:00:00Z') =>
    serveNotes([personNote(text, start, { id: OPENED.id, etag: '2', ...fields })])
  const edit = async () => {
    const view = await renderChart(OrgRole.MEMBER, [OPENED])
    await openNotes(/^Launch/)
    press('Edit')
    write('Launch, as planned')
    return view
  }
  const refused = () => waitFor(() => expect(alerts()).toEqual([REFUSED]))
  const named = (name: string) => screen.findByRole('dialog', { name })

  it("a save after someone else's change keeps the draft and shows the new note", async () => {
    await edit()
    change('Launch day\nin every region', { category: Category.RELEASE, uri: 'https://x.dev/launch' })

    press('Save')

    await refused()
    expect(box().value).toBe('Launch, as planned')
    const theirs = within(drawer()).getByRole('alert').parentElement as HTMLElement
    const { getByText, getByRole } = within(theirs)
    expect(getByText('Launch day')).toBeTruthy()
    expect(getByText(sentence(/^May 2, (2026, )?10:00 UTC . Ada . Release$/))).toBeTruthy()
    expect(theirs.textContent?.match(/Release/g)).toHaveLength(1)
    expect(getByText('in every region')).toBeTruthy()
    expect(getByRole('link', { name: 'x.dev' })).toBeTruthy()

    press('Save')
    expect(await named('Launch, as planned')).toBeTruthy()
    expect(alerts()).toEqual([])
  })

  // Another chart's write reads every chart's notes again.
  it('is not replaced by an edit begun before, though the chart has it by now', async () => {
    const { store } = await edit()
    change('Launch day')
    act(() => store.set(annotationsRevisionAtom, n => n + 1))
    await waitFor(() => expect(chipsDrawn()[0].getAttribute('aria-label')).toMatch(/^Launch day/))

    press('Save')

    await refused()
  })

  it('is shown anew when it has changed once more', async () => {
    await edit()
    change('Launch day')
    press('Save')
    await refused()
    const said = within(drawer()).getByRole('alert')

    change('Launch week', { etag: '3' })
    press('Save')

    expect(await within(drawer()).findByText('Launch week')).toBeTruthy()
    expect(within(drawer()).queryByText('Launch day')).toBeNull()
    // A screen reader only says what is new.
    expect(alerts()).toEqual([REFUSED])
    expect(said.isConnected).toBe(false)
  })

  it('is still shown when the next save fails', async () => {
    await edit()
    change('Launch day')
    press('Save')
    await refused()
    rpc.update.mockRejectedValueOnce(new Error('unavailable'))

    press('Save')

    await waitFor(() => expect(alerts()).toEqual([REFUSED, "Couldn't save the note."]))
    expect(within(drawer()).getByText('Launch day')).toBeTruthy()
  })

  // The reader can only be told that it changed.
  it("can be replaced where the chart doesn't show it any more", async () => {
    await edit()
    change('Launch day', {}, '2026-06-02T10:00:00Z')
    press('Save')
    await refused()

    press('Save')

    expect(await named('Launch, as planned')).toBeTruthy()
  })

  // Nobody here has seen what that would replace.
  it("isn't replaced while the notes fail to load, and is shown once they do", async () => {
    await edit()
    change('Launch day')
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    press('Save')
    await waitFor(() => expect(alerts()).toHaveLength(1))

    press('Save')

    expect(await within(drawer()).findByText('Launch day')).toBeTruthy()
    expect(alerts()).toEqual([REFUSED])
    expect(box().value).toBe('Launch, as planned')
  })

  it('is said to be out of reach while the notes fail to load, and not that a save replaces it', async () => {
    await edit()
    change('Launch day')
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))

    press('Save')

    const unread = "This note changed since you opened it, but the change couldn't be loaded."
    await waitFor(() => expect(alerts()).toEqual([`${unread} Your edit is below: save again to retry.`]))
  })

  it('comes into view, above the button that was pressed', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    await edit()
    change('Launch day')

    press('Save')

    await refused()
    const said = within(drawer()).getByRole('alert')
    expect((scroll.mock.contexts as Element[]).filter(element => element.contains(said))).toHaveLength(1)
  })

  it('opens no closed drawer, and the text is handed back', async () => {
    render(<Toaster />)
    await edit()
    change('Launch day')
    const save = hold(rpc.update)
    press('Save')
    press('Close')
    await closed()

    await save.land()

    expect((await toasted(CHANGED)).getByText(/^Launch, as planned/)).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // Until then the drawer has only the old one to show.
  it('is read again before the drawer says so', async () => {
    await edit()
    change('Launch day')
    const read = hold(rpc.list)
    press('Save')
    await settle()
    expect([alerts(), box().readOnly]).toEqual([[], true])

    await read.land()

    await refused()
    expect(within(drawer()).getByText('Launch day')).toBeTruthy()
    expect(box().readOnly).toBe(false)
  })

  it('is what the next edit begins from', async () => {
    await edit()
    change('Launch day')
    press('Save')
    await refused()
    press('Cancel')
    await named('Launch day')

    press('Edit')

    expect([box().value, alerts()]).toEqual(['Launch day', []])
    write('Launch week')
    press('Save')
    expect(await named('Launch week')).toBeTruthy()
  })

  it("a delete after someone else's change deletes nothing", async () => {
    await renderChart(OrgRole.MEMBER, [OPENED])
    await openNotes(/^Launch/)
    change('Launch day')

    deleteNote()

    expect(await named('Launch day')).toBeTruthy()
    await waitFor(() => expect(alerts()).toEqual([CHANGED]))
    press('Delete?')
    await closed()
    expect(chipsDrawn()).toEqual([])
  })

  it('is not dismissed unseen either', async () => {
    const burst = (text: string, etag: string) =>
      create(AnnotationSchema, { ...burstNote(text, '2026-05-02T10:40:00Z'), id: 'burst', etag })
    await renderChart(OrgRole.MEMBER, [burst('40 visitors', '1')])
    await openNotes(/^40 visitors/)
    serveNotes([burst('900 visitors', '2')])

    press('Dismiss')
    press('Dismiss?')

    expect(await named('900 visitors')).toBeTruthy()
    await waitFor(() => expect(alerts()).toEqual([CHANGED]))
  })

  it('keeps the end someone else gave it', async () => {
    const campaign = (fields: Parameters<typeof personNote>[2]) =>
      personNote('Campaign', '2026-05-02T09:00:00Z', fields)
    await renderChart(OrgRole.MEMBER, [campaign({ ongoing: true, etag: '1' })])
    await openNotes(/^Campaign/)
    serveNotes([campaign({ endTime: timestampFromDate(new Date('2026-05-02T15:00:00Z')), etag: '2' })])

    press('End now')

    expect(await within(drawer()).findByText(/09:00 to 15:00 UTC, 6 hours$/)).toBeTruthy()
    await waitFor(() => expect(alerts()).toEqual([CHANGED]))
  })

  it("takes the drawer with it to a time the chart doesn't show, and says so", async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [OPENED])
    await openNotes(/^Launch/)
    change('Launch day', {}, '2026-06-02T10:00:00Z')

    deleteNote()

    await toasted(CHANGED)
    await closed()
  })
})

describe('a note someone else has deleted', () => {
  const DELETED = 'This note was deleted.'

  it('goes from the chart, and leaves what was written of an edit', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    serveNotes([])

    press('Save')

    await waitFor(() => expect(alerts()).toEqual([DELETED]))
    expect(box().value).toBe('Relaunch')
    expect(chipsDrawn()).toEqual([])
    press('Cancel')
    await closed()
  })

  it.each<[string, () => void]>([
    ['Delete', deleteNote],
    ['End now', () => press('End now')],
  ])('closes the drawer on %s, and says why', async (_name, act) => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [personNote('Campaign', '2026-05-02T09:00:00Z', { ongoing: true })])
    await openNotes(/^Campaign/)
    serveNotes([])

    act()

    await toasted(DELETED)
    await closed()
    expect(chipsDrawn()).toEqual([])
  })
})

describe('closing', () => {
  // The rail's buttons sit where their styles put them, which happy-dom lays nothing out by.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return Number.parseFloat(this.style.left) || 0
    })
  })

  it('puts the focus on the note it just saved', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-01T00:00:00Z')])
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()

    expect(document.activeElement).toBe(await marker(/^Launch/))
  })

  it('puts the focus on the nearest note when the one it was on is gone', async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Sale', '2026-05-01T00:00:00Z'),
      personNote('Launch', '2026-05-02T12:00:00Z'),
      personNote('Ship', '2026-05-02T20:00:00Z'),
    ])
    await openNotes(/^Launch/)
    deleteNote()
    await closed()

    expect(document.activeElement).toBe(await marker(/^Ship/))
  })

  it('puts the focus in the rail when the last note over the whole window is gone', async () => {
    await renderChart(OrgRole.MEMBER, [
      rangeNote('Winter', '2026-04-20T09:00:00Z', '2026-05-20T00:00:00Z'),
      personNote('Sale', '2026-05-01T12:00:00Z'),
      personNote('Ship', '2026-05-03T00:00:00Z'),
    ])
    await openNotes(/^Winter/)
    deleteNote()
    await closed()

    expect(document.activeElement).toBe(await marker(/^Sale/))
  })
})

describe('a link to a note', () => {
  const LINKED = { ...LAUNCH, id: 'a'.repeat(20) }
  const GONE = 'This note was deleted or moved.'
  const follow = () => window.history.replaceState(null, '', `/p/p1/overview?gr=2&note=${LINKED.id}`)
  // Two charts over windows of their own, the first of which has the note's day.
  const charts = (
    <>
      {withNotes(lineChart(RISING))}
      {withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13))}
    </>
  )

  beforeEach(() => {
    render(<Toaster />)
    follow()
  })
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('opens its note once the notes load', async () => {
    const read = hold(rpc.list)
    await renderChart(OrgRole.VIEWER, [LINKED])
    expect(screen.queryByRole('dialog')).toBeNull()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
    // Reloading the page opens it again.
    expect(window.location.search).toBe(`?gr=2&note=${LINKED.id}`)
  })

  // It is what the reader asked for, whatever else their charts draw.
  it.each<[string, Partial<NotesPrefs>]>([
    ['turned off', { on: false }],
    ['filtered', { categories: [Category.INCIDENT] }],
  ])('opens its note while notes are %s', async (_name, prefs) => {
    const read = hold(rpc.list)
    const { store } = await renderChart(OrgRole.MEMBER, [LINKED])
    act(() => store.set(activeNotesPrefsAtom, prefs))

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
    expect(within(drawer()).getByRole('button', { name: 'Edit' })).toBeTruthy()
    expect(chipsDrawn()).toHaveLength(0)
  })

  it.each<[string, Partial<NotesPrefs>, string | undefined]>([
    ['turned off', { on: false }, undefined],
    ['filtered', { categories: [Category.CAMPAIGN] }, 'Also in these days: Sale (May 4), Advert (May 5), and 1 more.'],
  ])('names no other note of its days that is hidden, with notes %s', async (_name, prefs, named) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-20T12:00:00Z'))
    const others = [
      personNote('Outage', '2026-05-03T09:00:00Z', { category: Category.INCIDENT }),
      personNote('Sale', '2026-05-04T09:00:00Z', { category: Category.CAMPAIGN }),
      personNote('Advert', '2026-05-05T09:00:00Z', { category: Category.CAMPAIGN }),
      personNote('Newsletter', '2026-05-06T09:00:00Z', { category: Category.CAMPAIGN }),
    ]
    const read = hold(rpc.list)
    const page = { chartQuery: trendsOf('sign_up') }
    const { store } = await renderChart(OrgRole.VIEWER, [LINKED], undefined, undefined, page)
    rpc.compare.mockResolvedValue(weekAfter(LINKED, others))
    act(() => store.set(activeNotesPrefsAtom, prefs))

    await read.land()

    const note = within(screen.getByRole('dialog', { name: 'Launch' }))
    await note.findByText('7 days after')
    expect(note.queryByText(/^Also in these days/)?.textContent).toBe(named)
  })

  it('goes from the URL as its note closes', async () => {
    await renderChart(OrgRole.VIEWER, [LINKED])
    await screen.findByRole('dialog', { name: 'Launch' })

    escape()

    await closed()
    expect(window.location.search).toBe('?gr=2')
  })

  it('opens one drawer when two charts hold its note', async () => {
    const both = (
      <>
        {withNotes(lineChart(RISING))}
        {withNotes(lineChart(RISING), may(1, 5))}
      </>
    )
    await renderPage(OrgRole.VIEWER, [LINKED], both)
    expect(await screen.findAllByRole('dialog')).toHaveLength(1)

    escape()

    await closed()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says once that its note is gone, when no chart has it', async () => {
    await renderPage(OrgRole.VIEWER, [LAUNCH], charts)

    await toasted(GONE)
    await settle()
    expect(screen.getAllByText(GONE)).toHaveLength(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe('?gr=2')
  })

  it('waits for every chart before it says so', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED], charts)
    await settle()
    expect(screen.queryByText(GONE)).toBeNull()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
    expect(screen.queryByText(GONE)).toBeNull()
  })

  // The note may well be in it, and each of these has said why the chart shows none.
  it.each<[string, () => Promise<ListResponse>]>([
    ['fails to load', () => Promise.reject(new Error('unavailable'))],
    ['holds too many notes', async () => create(ListResponseSchema, { nextPageToken: 'more' })],
  ])("doesn't say its note is gone when a chart's window %s", async (_name, read) => {
    rpc.list.mockImplementation(read)
    await renderPage(OrgRole.VIEWER, undefined, charts)
    await settle()

    expect(screen.queryByText(GONE)).toBeNull()
    // Reloading the page tries again.
    expect(window.location.search).toBe(`?gr=2&note=${LINKED.id}`)
  })

  it('says that its note is gone once a chart that failed to load has loaded without it', async () => {
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    const { store } = await renderPage(OrgRole.VIEWER, [LAUNCH], withNotes(lineChart(RISING)))
    await settle()
    expect(screen.queryByText(GONE)).toBeNull()

    await act(async () => store.set(rereadNotesAtom))

    await toasted(GONE)
  })

  // It may well be in the range that failed to load.
  it("doesn't say its note is gone when the reader leaves a range that failed to load for one without it", async () => {
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LINKED], withNotes(lineChart(RISING)))
    await settle()

    await redraw(withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13)))
    await settle()

    expect(rpc.list).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(GONE)).toBeNull()
  })

  it('opens its note when it is among the earliest of a window holding more notes than a read takes', async () => {
    // Its first page holds the note, and every page after it another.
    rpc.list.mockImplementation(async ({ pageToken }: { pageToken: string }) =>
      create(ListResponseSchema, {
        annotations: [pageToken ? personNote(`Note ${pageToken}`, '2026-05-02T09:00:00Z') : LINKED],
        nextPageToken: `${pageToken}+`,
      }),
    )
    await renderPage(OrgRole.VIEWER, undefined, charts)

    expect(await screen.findByRole('dialog', { name: 'Launch' })).toBeTruthy()
    expect(screen.queryByText(GONE)).toBeNull()
  })

  it("doesn't say its note is gone when the reader picks a range without it", async () => {
    rpc.list.mockResolvedValueOnce(create(ListResponseSchema, { nextPageToken: 'more' }))
    rpc.list.mockResolvedValueOnce(create(ListResponseSchema, { nextPageToken: 'more' }))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LINKED], withNotes(lineChart(RISING)))
    await screen.findByText(/^Showing only the earliest notes/)

    await redraw(withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13)))
    await settle()

    expect(screen.queryByText(/^Showing only the earliest notes/)).toBeNull()
    expect(screen.queryByText(GONE)).toBeNull()
  })

  it('leaves the drawer on what was opened while its note loaded', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED, personNote('Sale', '2026-05-11T09:00:00Z')], charts)
    await openNotes(/^Sale/)

    await read.land()

    expect(chipsDrawn()).toHaveLength(2)
    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })

  // Done with another note, the reader still followed the link to this one.
  it('opens its note once the notes load, though another was opened and closed meanwhile', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED, personNote('Sale', '2026-05-11T09:00:00Z')], charts)
    await openNotes(/^Sale/)
    escape()
    await closed()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
  })

  it('says nothing when the reader deletes its note', async () => {
    await renderChart(OrgRole.MEMBER, [LINKED])
    await screen.findByRole('dialog', { name: 'Launch' })

    deleteNote()

    await closed()
    await settle()
    expect(screen.queryByText(GONE)).toBeNull()
    expect(window.location.search).toBe('?gr=2')
  })

  // The Overview's rolling window starts inside a bucket, and its notes are read from the bucket's start. A link with
  // that start would be over a day long, and its page would draw days instead of hours. With the buckets the chart
  // drew, the page reads the notes from the same start, though the URL named others.
  it('is copied with the page, the range its chart was given, and the buckets it drew', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    window.history.replaceState(null, '', '/p/p1/overview?gr=2')
    const range = { from: new Date(Date.UTC(2026, 4, 1, 13, 30)), to: may(1, 4).to }
    await renderChart(OrgRole.VIEWER, [LINKED], lineChart(RISING), range)
    await openNotes(/^Launch/)

    press('Copy link')

    expect(await within(drawer()).findByRole('button', { name: 'Copied' })).toBeTruthy()
    const { pathname, searchParams } = new URL(writeText.mock.calls[0][0])
    expect(pathname).toBe('/p/p1/overview')
    expect(Object.fromEntries(searchParams)).toEqual({
      gr: String(Granularity.DAY),
      tf: String(range.from.getTime()),
      tt: String(range.to.getTime()),
      note: LINKED.id,
    })
  })
})
