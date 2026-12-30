import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Link } from 'wouter'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { AlertKind, GetSubscriptionResponseSchema } from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import {
  type Annotation,
  type ListRequest,
  ListResponseSchema,
  type Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { isDemoSessionAtom } from '@/auth/demo'
import { jwtAtom } from '@/auth/jwt.atoms'
import { rereadNotesAtom } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { rpc } from '@/test/annotations-rpc'
import { jwtFor } from '@/test/jwt'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { personNote, pugNote, rangeNote, renderPage, serveNotes, trendsOf, weekAfter } from '@/test/note-charts'
import { appReleaseNote, contentNote, dropNote, surgeNote } from '@/test/pug-notes'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import NotesPage from './index.page'
import { readPeriod } from './period'

const { getSubscription } = vi.hoisted(() => ({ getSubscription: vi.fn() }))
vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return {
    ...actual,
    alertsRPCAtom: atom({ getSubscription }),
    annotationsRPCAtom: atom(rpc),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
})

// Everything here is made up.
const NOTES = [
  surgeNote('forum.example', 900, { did: 45 }, { start: '2026-10-20T00:00:00Z' }),
  personNote('Checkout failed\nThe provider was down.', '2026-10-28T14:10:00Z', { category: Category.INCIDENT }),
  surgeNote('ads.example', 1500, { did: 0 }, { start: '2026-11-07T00:00:00Z' }),
  surgeNote('blog.example', 30, { did: 2 }, { start: '2026-12-02T00:00:00Z' }),
  dropNote(3, 0, 80, '2026-12-05T00:00:00Z'),
  personNote('New prices', '2026-12-10T15:00:00Z', { category: Category.RELEASE }),
  personNote('Winter sale starts', '2027-01-06T10:00:00Z', { category: Category.CAMPAIGN }),
]

const open = (notes?: Annotation[], role = OrgRole.MEMBER) => renderPage(role, notes, <NotesPage />)
// As someone signed in, whose choice about the weekly email the page asks for.
const openSignedIn = async (notes: Annotation[], role = OrgRole.MEMBER, isDemo = false) => {
  const { store, redraw } = await renderPage(role, notes, <></>)
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(isDemoSessionAtom, isDemo)
  await redraw(<NotesPage />)
}
const weeklyEmail = (subscribed: boolean, deliveryEnabled = true) =>
  create(GetSubscriptionResponseSchema, {
    subscriptions: [{ kind: AlertKind.WEEK_SUMMARY, subscribed, deliveryEnabled }],
  })
const part = (name: string) => within(screen.getByRole('region', { name }))
const texts = (elements: HTMLElement[]) => elements.map(({ textContent }) => textContent)
// The sources are in the page twice, as a table and for a narrow page as blocks. A browser shows one of them.
const table = () => within(part('What worked').getByRole('table'))
const press = (name: string | RegExp, inside: Pick<typeof screen, 'getByRole'> = screen) =>
  fireEvent.click(inside.getByRole('button', { name }))
const loading = () => screen.queryByRole('status', { name: 'Loading notes' })
const saysNone = () => screen.queryByText(/^No notes/)
const pickPeriod = async (name: string) => {
  press(/^time/)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))
}
// The panel hides the page from a screen reader while it is open, and so from the queries here.
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const add = async (text: string) => {
  press('Add note')
  const form = within(await screen.findByRole('dialog', { name: 'Add note' }))
  fireEvent.change(form.getByRole('textbox', { name: 'Note' }), { target: { value: text } })
  press('Save', form)
  await closed()
}
// pug's own notes are dismissed.
const remove = async (name: string, inside = part('All notes'), word = 'Delete') => {
  press(name, inside)
  const panel = within(await screen.findByRole('dialog'))
  press(word, panel)
  press(`${word}?`, panel)
  await closed()
}
// The section the focus is in, and what it is on.
const focused = () => {
  const on = document.activeElement
  return [on?.closest('section')?.getAttribute('aria-label'), on?.textContent]
}
// As many sources, the one that did most first, and as many incidents, the latest first.
const sources = (count: number) =>
  Array.from({ length: count }, (_, i) => surgeNote(`site${i}.example`, 2000, { did: 100 - i }))
const incidents = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    personNote(`Incident ${i}`, new Date(Date.UTC(2026, 11, 20 - i, 9)).toISOString(), { category: Category.INCIDENT }),
  )

beforeEach(() => {
  for (const call of [...Object.values(rpc), getSubscription]) call.mockReset()
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  window.history.replaceState(null, '', '/p/p1/notes')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
  window.getSelection()?.removeAllRanges()
})

describe('the list', () => {
  it('has what is planned first, and then every month, the newest on top', async () => {
    await open(NOTES)
    const all = part('All notes')
    expect(texts(all.getAllByRole('heading'))).toEqual(['Coming up', 'December 2026', 'November 2026', 'October 2026'])
    expect(texts(all.getAllByRole('button'))).toEqual([
      'Winter sale starts',
      'New prices',
      expect.stringMatching(/^Visitors fell/),
      expect.stringMatching(/^30 visitors from blog\.example/),
      expect.stringMatching(/^1,500 visitors from ads\.example/),
      'Checkout failed',
      expect.stringMatching(/^900 visitors from forum\.example/),
    ])
  })

  it('says who wrote a note, what it is about and its next line', async () => {
    await open(NOTES)
    const row = part('All notes').getByRole('button', { name: 'Checkout failed' }).closest('li')
    expect(row?.textContent).toMatch(/Oct 28, 14:10.* · Ada · Incident/)
    expect(row?.textContent).toContain('The provider was down.')
  })

  it('names the app that added a note for its author', async () => {
    await open([personNote('Launch', '2026-12-10T15:00:00Z', { clientHost: 'assistant.example' })])
    const row = part('All notes').getByRole('button', { name: 'Launch' }).closest('li')
    expect(row?.textContent).toMatch(/· Ada via assistant\.example$/)
  })

  it("tells times where the project is, and names its zone where the reader's clock says another", async () => {
    await inZoneAsync('UTC', async () => {
      // The second starts between two minutes, as a burst does.
      const { store } = await open([
        personNote('Late', '2026-11-30T20:00:00Z'),
        personNote('Later', '2026-11-30T21:30:10.500Z'),
      ])
      expect(screen.getByRole('heading', { name: 'November 2026' })).toBeTruthy()
      expect(screen.getByText(/^Nov 30, 20:00$/)).toBeTruthy()
      expect(screen.getByText(/^Nov 30, 21:30$/)).toBeTruthy()

      const project = create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' })
      act(() => store.set(activeProjectAtom, project))
      expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy()
      expect(screen.getByText(/^Dec 1, 01:30 (GMT\+5:30|IST)$/)).toBeTruthy()
    })
  })

  it("names the zone where the reader's clock says another only by a note's end", async () => {
    await inZoneAsync('Europe/London', async () => {
      // London's clocks go forward on Mar 28.
      await open([rangeNote('Spring sale', '2027-03-26T09:00:00Z', '2027-03-29T09:00:00Z')])
      expect(screen.getByText(/^Mar 26, 2027, 09:00 to Mar 29, 2027, 09:00 UTC, 3 days$/)).toBeTruthy()
    })
  })

  // The server learns of a new kind of note before an open tab does.
  it("lists a note newer than this build as one of pug's", async () => {
    const odd = { category: 99 as Category }
    await open([pugNote('Something new happened.', '2026-12-01T00:00:00Z', 99 as Origin, odd)])
    const row = part('All notes')
      .getByRole('button', { name: /^Something new/ })
      .closest('li')
    expect(row?.textContent).toMatch(/· pug$/)
  })

  it('keeps a page translator off the name of new content, and off nothing else', async () => {
    await open([contentNote('Harbour Lights', 1200)])
    const row = part('All notes').getByRole('button', { name: 'New content “Harbour Lights”' })
    expect(row.closest('[translate]')).toBeNull()
    expect(texts([...row.querySelectorAll<HTMLElement>('[translate="no"]')])).toEqual(['“Harbour Lights”'])
    expect(row.closest('li')?.textContent).toMatch(/· pug · Traffic$/)
  })

  it("keeps a page translator off the name of an app's new version, and off nothing else", async () => {
    await open([appReleaseNote('2.4.0', { android: [214, 1840] })])
    const row = part('All notes').getByRole('button', { name: 'Version 2.4.0 on Android' })
    expect(row.closest('[translate]')).toBeNull()
    expect(texts([...row.querySelectorAll<HTMLElement>('[translate="no"]')])).toEqual(['2.4.0'])
    expect(row.closest('li')?.textContent).toMatch(/· pug · Release$/)
  })

  const longList = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      personNote(`Note ${i}`, new Date(Date.UTC(2026, 11, 20) - i * 60 * 60_000).toISOString()),
    )

  it('holds a long list back, and shows the rest when asked', async () => {
    await open(longList(130))
    const rows = () => part('All notes').getAllByRole('listitem')
    expect(rows()).toHaveLength(100)
    expect(screen.queryByRole('button', { name: 'Note 100' })).toBeNull()
    press('Show older notes')
    expect(rows()).toHaveLength(130)
    expect(screen.queryByRole('button', { name: 'Show older notes' })).toBeNull()
  })

  // The button goes with the last of them. Until then it is below them all.
  it.each([130, 230])('goes on from the first of the older notes, with %s in all', async count => {
    await open(longList(count))
    press('Show older notes')
    expect(focused()).toEqual(['All notes', 'Note 100'])
  })

  it('shows a member every note, and lets them add one, with notes turned off on their charts', async () => {
    const { store } = await open(NOTES)
    act(() => store.set(activeNotesPrefsAtom, { on: false }))
    expect(part('All notes').getAllByRole('listitem')).toHaveLength(NOTES.length)
    expect(screen.getByRole('button', { name: 'Add note' })).toBeTruthy()
  })
})

describe('what worked', () => {
  const rows = () =>
    table()
      .getAllByRole('row')
      .slice(1)
      .map(row => {
        const cells = within(row).getAllByRole('cell')
        return [within(row).getByRole('button').textContent, cells.at(-1)?.textContent]
      })

  it('puts the source that brought the most people to a next step first, not the one with the most visitors', async () => {
    await open(NOTES)
    expect(rows()).toEqual([
      ['forum.example', '455%'],
      ['blog.example', '2too few'],
      ['ads.example', '00%'],
    ])
    expect(screen.getByText(/^Too few: under 100 visitors/)).toBeTruthy()
  })

  it('gives a narrow page the same, a source under the other', async () => {
    await open([
      surgeNote('forum.example', 900, { did: 45, pending: 30 }, { start: '2026-10-20T00:00:00Z' }),
      surgeNote('old.example', 300),
    ])
    expect(texts(part('What worked').getAllByRole('listitem'))).toEqual([
      'forum.exampleOct 20Visitors900Took a next step45 (5% so far)',
      'old.exampleNov 4Visitors300Took a next stepNot counted',
    ])
  })

  it('explains no "too few" where there is none', async () => {
    await open([surgeNote('forum.example', 900, { did: 45 })])
    expect(screen.queryByText(/^Too few/)).toBeNull()
  })

  it('says when a count may still grow, and when there is none', async () => {
    await open([surgeNote('forum.example', 900, { did: 45, pending: 30 }), surgeNote('old.example', 300)])
    expect(rows()).toEqual([
      ['forum.example', '455% so far'],
      ['old.example', 'Not counted'],
    ])
  })

  it("says it can't tell where pug never saw a next step", async () => {
    await open([surgeNote('forum.example', 900, { did: 0, usualDid: 0 })])
    expect(part('What worked').queryByRole('columnheader', { name: 'Took a next step' })).toBeNull()
    expect(part('What worked').getByText(/can't tell which of them worked/)).toBeTruthy()
  })

  it('claims nothing where pug never counted', async () => {
    await open([surgeNote('forum.example', 900)])
    expect(part('What worked').queryByRole('columnheader', { name: 'Took a next step' })).toBeNull()
    expect(part('What worked').queryByText(/can't tell/)).toBeNull()
  })

  // The icon service is outside the network that such a name is from.
  it('asks for no icon of a site that only a private network knows', async () => {
    const ask = vi.fn(async () => new Response())
    vi.stubGlobal('fetch', ask)
    await open([surgeNote('public.example', 900), surgeNote('wiki.internal', 300)])
    expect(ask.mock.calls).toEqual([['https://favicons.pug.sh/public.example']])
  })

  it('starts with the ten that did most, and shows the rest when asked', async () => {
    await open(sources(13))
    const blocks = () => part('What worked').getAllByRole('listitem')
    expect([rows(), blocks()].map(({ length }) => length)).toEqual([10, 10])
    expect(rows().at(-1)?.[0]).toBe('site9.example')
    expect(part('What worked').getByText("3 more aren't shown")).toBeTruthy()

    press('Show 3 more')
    expect([rows(), blocks()].map(({ length }) => length)).toEqual([13, 13])
    expect(focused()).toEqual(['What worked', 'site10.example'])
    expect(part('What worked').queryByText(/^(Show )?\d+ more/)).toBeNull()
  })

  it.each([
    ['its sources', 'Show 2 more', [12, 10], 'site10.example'],
    ['its new content', 'Show 3 more', [10, 13], 'Film 10'],
  ])('shows the rest of %s alone, and leaves the focus among them', async (_what, button, lengths, first) => {
    const films = Array.from({ length: 13 }, (_, i) => contentNote(`Film ${i}`, 900 - i))
    await open([...sources(12), ...films])
    press(button)
    const tables = part('What worked').getAllByRole('table')
    expect(tables.map(each => within(each).getAllByRole('row').length - 1)).toEqual(lengths)
    expect(focused()).toEqual(['What worked', first])
  })

  it("has a site's icon as a note that links to the site has it", async () => {
    vi.stubGlobal('fetch', async () => new Response('', { headers: { 'content-type': 'image/png' } }))
    await open([
      surgeNote('board.example', 900),
      personNote('Our post', '2026-12-10T15:00:00Z', { uri: 'https://board.example/t/1' }),
    ])
    const icons = () => [...document.querySelectorAll('img[src="https://favicons.pug.sh/board.example"]')]
    // The list has it once, and What worked twice.
    await waitFor(() => expect(icons()).toHaveLength(3))
    expect(new Set(icons().map(({ outerHTML }) => outerHTML)).size).toBe(1)
  })

  it("isn't there without a source to show", async () => {
    await open([personNote('New prices', '2026-12-10T15:00:00Z')])
    expect(screen.queryByRole('region', { name: 'What worked' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'What went wrong' })).toBeNull()
  })
})

it('says what went wrong, and how bad it was', async () => {
  await open(NOTES)
  const [drop, incident] = part('What went wrong').getAllByRole('listitem')
  expect(drop.textContent).toMatch(/^Visitors fell far below usualDec 5.* · pug · Data3 visitors in the first 24 hours/)
  expect(drop.textContent?.match(/80 a day/g)).toHaveLength(1)
  expect(incident.textContent).toMatch(/^Checkout failed.*The provider was down\.$/)
})

it('starts with the ten latest things that went wrong, and shows the rest when asked', async () => {
  await open(incidents(12))
  const wrong = part('What went wrong')
  expect(wrong.getAllByRole('listitem')).toHaveLength(10)
  press('Show 2 more')
  expect(wrong.getAllByRole('listitem')).toHaveLength(12)
  expect(focused()).toEqual(['What went wrong', 'Incident 10'])
})

describe('the filter of a long list', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      personNote(`Note ${i}`, `2026-12-01T${String(i).padStart(2, '0')}:00:00Z`, {
        category: i % 3 === 0 ? Category.INCIDENT : Category.RELEASE,
      }),
    )
  const filter = () => screen.queryByRole('button', { name: /^notes/ })
  const pick = async (name: string) => {
    if (!screen.queryByRole('dialog')) fireEvent.click(filter() as HTMLElement)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('checkbox', { name }))
  }
  const listed = () => part('All notes').queryAllByRole('listitem')

  it('is there past 20 notes', async () => {
    const { store } = await open(many(20))
    expect(filter()).toBeNull()

    serveNotes(many(21))
    await act(async () => store.set(rereadNotesAtom))
    expect(filter()?.textContent).toBe('notesAll')
  })

  it('leaves in what is picked, of the list alone', async () => {
    const { store } = await open(many(21))
    const wrong = part('What went wrong').getAllByRole('listitem').length
    const charts = store.get(activeNotesPrefsAtom)

    await pick('Release')
    expect(listed()).toHaveLength(14)
    expect(filter()?.textContent).toBe('notesRelease')
    expect(part('All notes').getByText('14 of 21')).toBeTruthy()
    expect(part('What went wrong').getAllByRole('listitem')).toHaveLength(wrong)
    expect(store.get(activeNotesPrefsAtom)).toEqual(charts)

    await pick('pug')
    expect(listed()).toHaveLength(0)
    expect(filter()?.textContent).toBe('notes2 filters')
    expect(part('All notes').getByText('No notes match these filters.')).toBeTruthy()
  })

  it('keeps the tab from reloading by itself while something is picked, which the address leaves out', async () => {
    await open(many(21))
    expect(holdsReloadBack()).toBe(false)
    await pick('Release')
    expect(holdsReloadBack()).toBe(true)
    await pick('Release')
    expect(holdsReloadBack()).toBe(false)
  })

  // The filter is out of sight then, and still there for the next period.
  it('keeps the tab from reloading in a period without notes, too', async () => {
    await open(many(21))
    await pick('Release')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await closed()
    await pickPeriod('Last 7 days')
    await waitFor(() => expect(saysNone()).toBeTruthy())
    expect(filter()).toBeNull()
    expect(holdsReloadBack()).toBe(true)

    await pickPeriod('All time')
    await waitFor(() => expect(filter()?.textContent).toBe('notesRelease'))
  })

  it('leaves the focus on the section above once the only note it leaves in is deleted', async () => {
    const sale = personNote('Sale', '2026-12-02T10:00:00Z', { category: Category.CAMPAIGN })
    await open([...many(21), sale])
    await pick('Campaign')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await closed()
    await remove('Sale')
    expect(focused()).toEqual(['What went wrong', 'Note 0'])
  })

  // Or there would be no way back to the rest.
  it('stays while something is picked, however few notes are left', async () => {
    const { store } = await open(many(21))
    await pick('Release')
    serveNotes(many(6))
    await act(async () => store.set(rereadNotesAtom))
    expect(listed()).toHaveLength(4)
    expect(filter()).toBeTruthy()
  })
})

describe('a note', () => {
  it('opens from its row in the list', async () => {
    await open(NOTES)
    press('New prices', part('All notes'))
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Edit' })).toBeTruthy()
  })

  // No chart is open here, so its own says what to compare.
  it('is compared by the chart it was written on', async () => {
    const chartQuery = trendsOf('signup')
    await open([personNote('New prices', '2026-12-10T15:00:00Z', { chartQuery })])
    press('New prices', part('All notes'))
    await waitFor(() => expect(rpc.compare).toHaveBeenCalled())
    expect(rpc.compare.mock.calls.map(([request]) => request)).toEqual([{ id: 'id-New prices', chartQuery }])
  })

  // As the page shows every note, whatever the charts leave out.
  it('names every other note of its days, with notes turned off on the charts', async () => {
    const prices = personNote('New prices', '2026-12-10T15:00:00Z', { chartQuery: trendsOf('signup') })
    const { store, redraw } = await renderPage(OrgRole.MEMBER, [prices], <></>)
    rpc.compare.mockResolvedValue(weekAfter(prices, [personNote('Checkout failed', '2026-12-12T14:10:00Z')]))
    store.set(activeNotesPrefsAtom, { on: false })
    await redraw(<NotesPage />)

    press('New prices', part('All notes'))

    const named = await screen.findByText(/^Also in these days/)
    expect(named.textContent).toBe('Also in these days: Checkout failed (Dec 12).')
  })

  it.each([
    ['its name', () => press('forum.example', table())],
    ['anywhere else in its row', () => fireEvent.click(table().getByRole('cell', { name: '900' }))],
  ])('opens from its source, by %s', async (_name, pressSource) => {
    await open(NOTES)
    pressSource()
    expect(within(await screen.findByRole('dialog')).getByText(/^900 visitors from forum\.example/)).toBeTruthy()
  })

  it("stays closed as some of its source's row is selected, and opens by the name all the same", async () => {
    await open(NOTES)
    const visitors = table().getByRole('cell', { name: '900' })
    window.getSelection()?.selectAllChildren(visitors)
    fireEvent.click(visitors)
    expect(screen.queryByRole('dialog')).toBeNull()

    // In a browser that press leaves the selection as it was.
    press('forum.example', table())
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('opens from its source with something else selected', async () => {
    await open(NOTES)
    window.getSelection()?.selectAllChildren(table().getByRole('cell', { name: '1,500' }))
    fireEvent.click(table().getByRole('cell', { name: '900' }))
    expect(within(await screen.findByRole('dialog')).getByText(/^900 visitors from forum\.example/)).toBeTruthy()
  })

  it('leaves the focus on the next one once it is deleted', async () => {
    await open(NOTES)
    await remove('New prices')
    expect(screen.queryByRole('button', { name: 'New prices' })).toBeNull()
    expect(document.activeElement?.textContent).toMatch(/^Visitors fell/)
  })

  it("leaves the focus past one that is still being saved, which can't take it", async () => {
    await open(NOTES)
    rpc.create.mockReturnValue(new Promise(() => {}))
    await add('Price test')
    expect(part('All notes').getByRole<HTMLButtonElement>('button', { name: 'Price test' }).disabled).toBe(true)
    await remove('Winter sale starts')
    expect(document.activeElement?.textContent).toBe('New prices')
  })

  it('leaves the focus on the next section once its own has no other, and else on "Add note"', async () => {
    await open([
      surgeNote('forum.example', 900),
      personNote('Checkout failed', '2026-10-28T14:10:00Z', { category: Category.INCIDENT }),
      personNote('New prices', '2026-12-10T15:00:00Z'),
    ])
    await remove('forum.example', table(), 'Dismiss')
    expect(focused()).toEqual(['What went wrong', 'Checkout failed'])
    await remove('Checkout failed', part('What went wrong'))
    expect(focused()).toEqual(['All notes', 'New prices'])
    await remove('New prices')
    expect(focused()).toEqual([undefined, 'Add note'])
  })

  describe('that a link names', () => {
    const LINKED = personNote('New prices', '2026-12-10T15:00:00Z', { id: 'a'.repeat(20) })
    beforeEach(() => window.history.replaceState(null, '', `/p/p1/notes?note=${LINKED.id}`))

    it('opens', async () => {
      await open([LINKED])
      expect(await screen.findByRole('dialog', { name: 'New prices' })).toBeTruthy()
    })

    it('opens once the notes load, where they first failed to', async () => {
      rpc.list.mockRejectedValueOnce(new Error('unavailable'))
      await open([LINKED])
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => press('Retry'))
      expect(await screen.findByRole('dialog', { name: 'New prices' })).toBeTruthy()
    })
  })

  it('is on the page as soon as it is saved, at the minute it was started on', async () => {
    vi.setSystemTime(new Date('2026-12-24T12:00:40Z'))
    await open([])
    expect(saysNone()).toBeTruthy()
    await add('Price test')

    expect(await part('All notes').findByRole('button', { name: 'Price test' })).toBeTruthy()
    const { startTime } = rpc.create.mock.calls[0][0]
    expect(timestampDate(startTime)).toEqual(new Date('2026-12-24T12:00:00Z'))
  })

  it("can't be added by a viewer", async () => {
    await open(NOTES, OrgRole.VIEWER)
    expect(part('All notes').getAllByRole('listitem')).toHaveLength(NOTES.length)
    expect(screen.queryByRole('button', { name: 'Add note' })).toBeNull()
  })
})

describe('until the notes are read', () => {
  it('holds their room, and says there are none only of a period that answered', async () => {
    const answers: ((notes: Annotation[]) => void)[] = []
    rpc.list.mockImplementation(
      () => new Promise(resolve => answers.push(notes => resolve(create(ListResponseSchema, { annotations: notes })))),
    )
    await open()
    expect(loading()).toBeTruthy()
    expect(saysNone()).toBeNull()

    await act(async () => answers[0]([]))
    expect(loading()).toBeNull()
    expect(saysNone()?.textContent).toBe('No notes in this period.')
    expect(saysNone()?.nextElementSibling?.textContent).toBe(
      "Pug adds one when a site sends far more visitors than usual, when many of an app's visitors open something new, or when visitors stop coming.",
    )

    await act(async () => press('Show all time'))
    expect(loading()).toBeTruthy()
    expect(saysNone()).toBeNull()

    await act(async () => answers[1]([personNote('Old', '2025-03-01T00:00:00Z')]))
    expect(part('All notes').getByRole('button', { name: 'Old' })).toBeTruthy()
  })

  it("leaves the last period's notes up while another is read, and says that it is", async () => {
    await open(NOTES)
    expect(loading()).toBeNull()

    let answer: (notes: Annotation[]) => void = () => {}
    rpc.list.mockImplementation(
      () =>
        new Promise(resolve => {
          answer = notes => resolve(create(ListResponseSchema, { annotations: notes }))
        }),
    )
    await pickPeriod('All time')
    expect(part('All notes').getByRole('button', { name: 'New prices' })).toBeTruthy()
    expect(loading()).toBeTruthy()

    await act(async () => answer([personNote('Old', '2025-03-01T00:00:00Z')]))
    expect(texts(part('All notes').getAllByRole('button'))).toEqual(['Old'])
    expect(loading()).toBeNull()
  })

  it('offers no longer period than all time', async () => {
    await open([])
    press('Show all time')
    expect((await screen.findByText(/^No notes/)).textContent).toBe('No notes yet.')
    expect(screen.queryByRole('button', { name: 'Show all time' })).toBeNull()
  })

  it('says when they failed to load, and reads them again when asked', async () => {
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    await open()
    expect(screen.getByText("Couldn't load the notes.")).toBeTruthy()
    expect(saysNone()).toBeNull()
    expect(loading()).toBeNull()

    serveNotes(NOTES)
    await act(async () => press('Retry'))
    expect(part('All notes').getAllByRole('listitem')).toHaveLength(NOTES.length)
    expect(screen.queryByText("Couldn't load the notes.")).toBeNull()
  })
})

it('reads the period picked, what is planned included, and keeps it in the address', async () => {
  const read = () => {
    const { startTime, endTime } = rpc.list.mock.lastCall?.[0] as ListRequest
    return [startTime, endTime].map(time => time && timestampDate(time).getUTCFullYear())
  }
  await open(NOTES)
  expect(read()).toEqual([2026, 2100])

  await pickPeriod('All time')
  await waitFor(() => expect(read()).toEqual([2000, 2100]))
  expect(readPeriod()).toBeUndefined()
})

it('follows the address, which a press on Notes in the sidebar takes the period out of', async () => {
  const page = (
    <>
      <Link href="/p/p1/notes">Notes</Link>
      <NotesPage />
    </>
  )
  await renderPage(OrgRole.MEMBER, NOTES, page)
  const listed = () => texts(part('All notes').getAllByRole('button'))
  await pickPeriod('Last 7 days')
  await waitFor(() => expect(listed()).toEqual(['Winter sale starts']))
  // The address says since when, and not what that was called.
  expect(screen.getByText('Last 7 days')).toBeTruthy()

  fireEvent.click(screen.getByRole('link', { name: 'Notes' }))
  await waitFor(() => expect(listed()).toHaveLength(NOTES.length))
  expect(screen.getByText('Last 3 months')).toBeTruthy()

  await act(async () => window.history.back())
  await waitFor(() => expect(listed()).toEqual(['Winter sale starts']))
  expect(screen.getByText('Last 7 days')).toBeTruthy()
})

it('opens on the period picked once it is loaded again, up to today, and so does whoever is sent its address', async () => {
  const { unmount } = await open(NOTES)
  await pickPeriod('Last 7 days')
  unmount()

  vi.setSystemTime(new Date(2026, 11, 26, 12))
  await open(NOTES)
  expect(screen.getByText('Last 7 days')).toBeTruthy()
  expect(readPeriod(window.location.search)?.from).toEqual(new Date(2026, 11, 19))
})

describe('the line about the weekly email', () => {
  const line = () => screen.queryByRole('link', { name: 'Get this by email on Mondays' })

  it.each([
    ['a member', OrgRole.MEMBER],
    ['a viewer', OrgRole.VIEWER],
  ])("leads %s who doesn't get it to the switch", async (_, role) => {
    getSubscription.mockResolvedValue(weeklyEmail(false))
    await openSignedIn(NOTES, role)
    expect(line()?.getAttribute('href')).toBe('/p/p1/settings/notifications')
  })

  const olderServer = create(GetSubscriptionResponseSchema, {
    subscriptions: [{ kind: AlertKind.TRAFFIC_GAP, deliveryEnabled: true }],
  })
  it.each([
    ['for someone who gets it', () => Promise.resolve(weeklyEmail(true))],
    ["where the server doesn't send it", () => Promise.resolve(weeklyEmail(false, false))],
    ['where the server is too old to', () => Promise.resolve(olderServer)],
    ['until the choice is read', () => new Promise(() => {})],
    ["when the choice can't be read", () => Promise.reject(new ConnectError('down', Code.Unavailable))],
  ])("isn't there %s", async (_, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getSubscription.mockImplementation(answer)
    await openSignedIn(NOTES)
    expect(getSubscription).toHaveBeenCalledOnce()
    expect(line()).toBeNull()
  })

  // It has no settings.
  it("isn't there in the demo", async () => {
    getSubscription.mockResolvedValue(weeklyEmail(false))
    await openSignedIn(NOTES, OrgRole.VIEWER, true)
    expect(part('All notes').getAllByRole('listitem')).toHaveLength(NOTES.length)
    expect(line()).toBeNull()
  })
})

it('marks its own text', async () => {
  speakTestLanguage()
  getSubscription.mockResolvedValue(weeklyEmail(false))
  const films = Array.from({ length: 11 }, (_, i) => contentNote(`Film ${i}`, 900 - i))
  await openSignedIn([...NOTES, surgeNote('old.example', 300), ...sources(11), ...incidents(11), ...films])
  expect(screen.getByRole('button', { name: wide('Add note') })).toBeTruthy()
  expect(screen.getByRole('link', { name: wide('Get this by email on Mondays') })).toBeTruthy()

  // The site in a title of pug's.
  const unmarked = () => unmarkedTexts().filter(text => !/^\w+\.example$/.test(text))
  expect(unmarked()).toEqual([])

  // The rows a long section holds back say more than its first ones.
  for (const more of screen.getAllByRole('button', { name: new RegExp(`^${wide('Show')} \\d`) })) fireEvent.click(more)
  expect(unmarked()).toEqual([])
})
