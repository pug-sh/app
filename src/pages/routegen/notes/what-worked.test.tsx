import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { GoalView, ListResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { rpc } from '@/test/annotations-rpc'
import { goalsRPC } from '@/test/goals-rpc'
import { renderPage } from '@/test/note-charts'
import { contentNote, goalSurgeNote, surgeNote } from '@/test/pug-notes'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import NotesPage from './index.page'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  const { goalsRPC } = await import('@/test/goals-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc), goalsRPCAtom: atom(goalsRPC) }
})

// Every site, goal and count here is made up.
const FORUM = goalSurgeNote('forum.example', 200, [
  { id: 'g1', name: 'Contact', did: 14 },
  { id: 'g2', name: 'Pricing', did: 2 },
])
const BLOG = goalSurgeNote('blog.example', 300, [
  { id: 'g1', name: 'Contact' },
  { id: 'g2', name: 'Pricing', did: 24, pending: 3 },
])
const BEFORE = surgeNote('before.example', 400, { did: 9 }, { start: '2026-10-20T00:00:00Z' })
// As many as the page shows before it is asked for the rest.
const TEN = Array.from({ length: 10 }, (_, i) =>
  goalSurgeNote(`site${i}.example`, 300, [
    { id: 'g1', name: 'Contact', did: 60 - i },
    { id: 'g2', name: 'Pricing', did: 10 },
  ]),
)

const open = (notes: Annotation[], role = OrgRole.MEMBER) => renderPage(role, notes, <NotesPage />)
const part = () => within(screen.getByRole('region', { name: 'What worked' }))
// The sources are in the page twice, as a table and for a narrow page as blocks. A browser shows one of them.
const table = () => within(part().getByRole('table'))
const heads = () => table().getAllByRole('columnheader')
const texts = (elements: HTMLElement[]) => elements.map(({ textContent }) => textContent)
const rows = () =>
  table()
    .getAllByRole('row')
    .slice(1)
    .map(row => [within(row).getByRole('button').textContent, ...texts(within(row).getAllByRole('cell').slice(3))])
const description = () => part().getByText(/^Sources that sent far more/)
const link = () => part().queryByRole('link', { name: 'Pick what counts' })
const hasGoals = (count: number) =>
  goalsRPC.list.mockResolvedValue(
    create(ListResponseSchema, {
      goals: Array.from({ length: count }, (_, i) => ({ id: `g${i}`, displayName: 'A goal' })),
    }),
  )

beforeEach(() => {
  for (const call of [...Object.values(rpc), ...Object.values(goalsRPC)]) call.mockReset()
  hasGoals(0)
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  window.history.replaceState(null, '', '/p/p1/notes')
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('goals', () => {
  it('have a column each, in place of a next step', async () => {
    await open([FORUM, BLOG])
    expect(texts(heads())).toEqual(['Source', 'When', 'Visitors', expect.stringContaining('Contact'), 'Pricing'])
    expect(description().textContent).toContain('reached each goal within a day')
  })

  it("say how many reached them, and where pug can't tell", async () => {
    await open([FORUM, BLOG])
    expect(rows()).toEqual([
      ['forum.example', '147%', '21%'],
      ['blog.example', 'Not seen', '248% so far'],
    ])
    expect(part().getByText(/^Not seen:/)).toBeTruthy()
  })

  it('order the sources, the first one until another heading is pressed', async () => {
    await open([FORUM, BLOG])
    const [contact, pricing] = heads().slice(3)
    expect([contact, pricing].map(head => head.getAttribute('aria-sort'))).toEqual(['descending', null])

    fireEvent.click(within(pricing).getByRole('button'))

    expect(rows().map(([site]) => site)).toEqual(['blog.example', 'forum.example'])
    expect([contact, pricing].map(head => head.getAttribute('aria-sort'))).toEqual([null, 'descending'])
  })

  // An open goal on the Goals page leads here so.
  it('order the sources by the one that the address names, which another heading changes', async () => {
    // Since October 1.
    const period = 'tf=1790812800000&tt=4102444800000'
    window.history.replaceState(null, '', `/p/p1/notes?${period}&goal=g2`)
    await open([FORUM, BLOG])
    expect(rows().map(([site]) => site)).toEqual(['blog.example', 'forum.example'])
    expect(heads()[4].getAttribute('aria-sort')).toBe('descending')

    fireEvent.click(within(heads()[3]).getByRole('button'))

    expect(rows().map(([site]) => site)).toEqual(['forum.example', 'blog.example'])
    expect(window.location.search).toBe(`?${period}&goal=g1`)
  })

  it('go by the first one where the address names none that was counted', async () => {
    window.history.replaceState(null, '', '/p/p1/notes?goal=gone')
    await open([FORUM, BLOG])
    expect(rows().map(([site]) => site)).toEqual(['forum.example', 'blog.example'])
  })

  // Its table's headings, which it has no room for, are what a wide page is sorted by.
  it('order the sources of a narrow page, too', async () => {
    await open([FORUM, BLOG])
    const sort = (goal: string) =>
      within(part().getByRole('group', { name: 'Sort by' })).getByRole('button', { name: goal })
    const pressed = () => ['Contact', 'Pricing'].map(goal => sort(goal).getAttribute('aria-pressed'))
    expect(pressed()).toEqual(['true', 'false'])

    fireEvent.click(sort('Pricing'))

    const sites = part().getAllByRole('listitem')
    expect(sites.map(site => within(site).getByRole('button').textContent)).toEqual(['blog.example', 'forum.example'])
    expect(pressed()).toEqual(['false', 'true'])
    expect(sort('Pricing').textContent).toBe('Pricing↓')
  })

  it('order the sources that are held back, too', async () => {
    const late = goalSurgeNote('late.example', 300, [
      { id: 'g1', name: 'Contact', did: 20 },
      { id: 'g2', name: 'Pricing', did: 90 },
    ])
    await open([...TEN, late])
    const shown = () => rows().map(([site]) => site)
    expect(shown()).toEqual(TEN.map((_, i) => `site${i}.example`))

    fireEvent.click(within(heads()[4]).getByRole('button'))

    expect(shown()).toHaveLength(10)
    expect(shown()[0]).toBe('late.example')
  })

  it('have nothing to press where there is only one', async () => {
    await open([goalSurgeNote('forum.example', 200, [{ name: 'Contact', did: 14 }])])
    expect(within(heads()[3]).queryByRole('button')).toBeNull()
    expect(part().queryByRole('group', { name: 'Sort by' })).toBeNull()
  })

  it('stand beside what older surges counted', async () => {
    await open([FORUM, BEFORE])
    expect(rows()).toEqual([
      ['forum.example', '147%', '21%'],
      ['before.example', '92%Took a next step'],
    ])
    expect(table().getAllByRole('cell').at(-1)?.style.getPropertyValue('--count')).toBe('2ch')
    // Its row says what it counted, so that needs no column.
    expect(heads()).toHaveLength(5)
    expect(table().getAllByRole('cell').at(-1)?.getAttribute('colspan')).toBe('2')
  })

  // Such a project is the one that sets goals.
  it('keep the page from saying that nobody took a next step', async () => {
    await open([FORUM, surgeNote('before.example', 400, { did: 0, usualDid: 0 }, { start: '2026-10-20T00:00:00Z' })])
    expect(description().textContent).not.toMatch(/nobody|can't tell/)
    expect(rows().at(-1)).toEqual(['before.example', 'Not counted'])
  })

  it("weren't counted for a surge from before they were set", async () => {
    const start = '2026-10-20T00:00:00Z'
    await open([FORUM, goalSurgeNote('early.example', 300, [{ id: 'g1', name: 'Contact', did: 3 }], { start })])
    expect(rows().at(-1)).toEqual(['early.example', '31%', 'Not counted'])
  })

  // An edited goal keeps its id, and a note whose days are over keeps what it counted. 24 who reached Demo aren't 24 who
  // reached Contact.
  it('keep the name they were counted by', async () => {
    const start = '2026-10-20T00:00:00Z'
    const early = goalSurgeNote('early.example', 300, [{ id: 'g1', name: 'Demo', etag: '0', did: 24 }], { start })
    await open([FORUM, early])
    expect(texts(heads()).slice(3)).toEqual([expect.stringContaining('Contact'), 'Pricing'])
    expect(rows()).toEqual([
      ['forum.example', '147%', '21%'],
      ['early.example', '248%Demo', 'Not counted'],
    ])
    expect(part().getAllByRole('listitem')[1].textContent).toBe(
      'early.exampleOct 20Visitors300Demo24 (8%)PricingNot counted',
    )
  })

  // Nothing else there would say that they counted another event.
  it('say that they were counted before the goal changed, where its name is the same', async () => {
    const start = '2026-10-20T00:00:00Z'
    const early = goalSurgeNote('early.example', 300, [{ id: 'g1', name: 'Contact', etag: '0', did: 24 }], { start })
    await open([FORUM, early])
    expect(rows()).toEqual([
      ['forum.example', '147%', '21%'],
      ['early.example', '248%Goal changed since', 'Not counted'],
    ])
    expect(part().getAllByRole('listitem')[1].textContent).toBe(
      'early.exampleOct 20Visitors300Contact24 (8%)Goal changed sincePricingNot counted',
    )
  })

  it('are named under each source on a narrow page', async () => {
    await open([FORUM, BLOG, BEFORE])
    expect(texts(part().getAllByRole('listitem'))).toEqual([
      'forum.exampleNov 4Visitors200Contact14 (7%)Pricing2 (1%)',
      'before.exampleOct 20Visitors400Took a next step9 (2%)',
      'blog.exampleNov 4Visitors300ContactNot seenPricing24 (8% so far)',
    ])
  })

  it("draw an emoji in their names as the app's own", async () => {
    await open([goalSurgeNote('forum.example', 200, [{ name: `${String.fromCodePoint(0x1f680)} Contact`, did: 14 }])])
    // In the heading, and under the source on a narrow page.
    expect(document.querySelectorAll('img[src="/twemoji/1f680.svg"]')).toHaveLength(2)
  })

  it('explain only what is on the page', async () => {
    const start = '2026-10-20T00:00:00Z'
    await open([
      goalSurgeNote('forum.example', 200, [
        { name: 'Contact', did: 14 },
        { name: 'Pricing', did: 12 },
        { name: 'Docs', did: 11 },
      ]),
      // Removed since: the three above have the columns.
      goalSurgeNote('early.example', 300, [{ name: 'Demo' }], { start }),
    ])
    expect(rows().at(-1)).toEqual(['early.example', 'Not counted', 'Not counted', 'Not counted'])
    expect(part().queryByText(/^(Not seen|Too few):/)).toBeNull()
  })

  it('explain a source that is held back once it is shown', async () => {
    await open([
      ...TEN,
      surgeNote('few.example', 60, { did: 4 }),
      goalSurgeNote('unseen.example', 300, [{ id: 'g1', name: 'Contact' }]),
    ])
    const lines = () => part().queryAllByText(/^(Not seen|Too few):/)
    expect(lines()).toHaveLength(0)

    fireEvent.click(part().getByRole('button', { name: 'Show 2 more' }))

    expect(rows().slice(10)).toEqual([
      ['few.example', '4too fewTook a next step'],
      ['unseen.example', 'Not seen', 'Not counted'],
    ])
    expect(lines()).toHaveLength(2)
  })

  it('that few reached say so', async () => {
    await open([goalSurgeNote('forum.example', 60, [{ name: 'Contact', did: 4 }])])
    expect(rows()).toEqual([['forum.example', '4too few']])
    expect(part().getByText(/^Too few:/)).toBeTruthy()
  })
})

describe('the way to pick goals', () => {
  it('is offered where the project has none', async () => {
    await open([BEFORE])
    expect(link()?.getAttribute('href')).toBe('/p/p1/goals')
    expect(goalsRPC.list).toHaveBeenCalledExactlyOnceWith(
      { view: GoalView.BASIC },
      { headers: { 'x-project-id': 'p1' } },
    )
  })

  it('is offered where pug never saw a next step', async () => {
    await open([surgeNote('before.example', 400, { did: 0, usualDid: 0 })])
    expect(link()).toBeTruthy()
  })

  it('is not offered where the project has some', async () => {
    hasGoals(1)
    await open([BEFORE])
    expect(link()).toBeNull()
    // Counting who reached them reads a month of events, for numbers this page doesn't show.
    expect(goalsRPC.list).toHaveBeenCalledOnce()
  })

  it('is offered where the surges show some that the project has no more', async () => {
    await open([FORUM])
    expect(link()).toBeTruthy()
  })

  // Held room would leave a gap on the page of every project with goals.
  it('has no room beside the counts of goals', async () => {
    hasGoals(1)
    await open([FORUM])
    expect(part().queryByText('Pick what counts')).toBeNull()
  })

  it("is not offered to someone who can't set one", async () => {
    await open([BEFORE], OrgRole.VIEWER)
    expect(part().queryByText('Pick what counts')).toBeNull()
    expect(goalsRPC.list).not.toHaveBeenCalled()
  })

  it('is not offered on a server without goals', async () => {
    goalsRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    await open([BEFORE])
    expect(link()).toBeNull()
  })

  // Nothing on the page may move when the answer is in.
  it('has its room before the answer is in', async () => {
    let land = (_: unknown) => {}
    goalsRPC.list.mockReturnValue(
      new Promise(done => {
        land = done
      }),
    )
    await open([BEFORE])
    const waiting = part().getByText('Pick what counts')
    expect(waiting.className).toContain('invisible')

    await act(async () => land(create(ListResponseSchema, {})))
    expect(part().getByText('Pick what counts').className).not.toContain('invisible')
  })
})

describe('new content', () => {
  const film = (
    name: string,
    visitors: number,
    [contact, pricing]: (number | undefined)[] = [],
    {
      start = '2026-12-16T00:00:00Z',
      pending = 0,
      ...rest
    }: Parameters<typeof contentNote>[3] & { pending?: number } = {},
  ) =>
    contentNote(
      name,
      visitors,
      [
        { id: 'g1', name: 'Contact', did: contact, pending },
        { id: 'g2', name: 'Pricing', did: pricing, pending },
      ],
      { start, ...rest },
    )
  const LIGHTS = film('Harbour Lights', 1200, [60, 36])
  const MOON = film('Paper Moon', 1480, [74, 31], {
    start: '2026-12-08T00:00:00Z',
    details: { peakDayAppVisitorCount: 4350n },
  })
  // As an app sends it that gives no name.
  const NUMBERED = film('', 955, [48], {
    id: 'id-71288',
    start: '2026-11-24T00:00:00Z',
    details: { contentId: '71288', peakDayAppVisitorCount: 3411n },
  })
  const UNREADABLE = contentNote('', 412, [], {
    id: 'id-product',
    details: { idProperty: 'product_id', contentId: '7f9c24e1-5b0a-4c38-9d52-0a7be1c4f613' },
  })
  const cells = () =>
    table()
      .getAllByRole('row')
      .slice(1)
      .map(row => texts(within(row).getAllByRole('cell')))
  const contentDescription = () => part().getByText(/^New content that drew/)

  it('has its busiest day, its part of the app, and how many reached each goal', async () => {
    await open([NUMBERED, LIGHTS, MOON])
    expect(texts(heads())).toEqual([
      'New content',
      'Busiest day',
      'Visitors',
      expect.stringContaining('Contact'),
      'Pricing',
    ])
    expect(cells()).toEqual([
      ["Paper Moon34% of the app's visitors", 'Dec 8', '1,480', '745%', '312%'],
      ["Harbour Lights31% of the app's visitors", 'Dec 16', '1,200', '605%', '363%'],
      ["7128828% of the app's visitors", 'Nov 24', '955', '485%', 'Not seen'],
    ])
    expect(contentDescription().textContent).toMatch(
      /^New content that drew many of the app's visitors, and how many of those visitors reached each goal within a day\./,
    )
  })

  it('has the same on a narrow page', async () => {
    await open([NUMBERED, LIGHTS])
    expect(texts(part().getAllByRole('listitem'))).toEqual([
      "Harbour LightsDec 1631% of the app's visitorsVisitors1,200Contact60 (5%)Pricing36 (3%)",
      "71288Nov 2428% of the app's visitorsVisitors955Contact48 (5%)PricingNot seen",
    ])
  })

  it('says that its numbers still grow while its busiest day runs', async () => {
    const today = { peakDayOtherLaunchCount: undefined, peakDayAppVisitorCount: 1560n }
    await open([film('The Quiet Coast', 640, [32, 19], { start: '2026-12-24T00:00:00Z', pending: 9, details: today })])
    expect(cells()).toEqual([
      ["The Quiet Coast41% of the app's visitors so far", 'Dec 24', '640', '325% so far', '193% so far'],
    ])
  })

  it("has its busiest day on the project's calendar", async () => {
    // Midnight in Kolkata.
    const { store } = await open([film('Harbour Lights', 1200, [60, 36], { start: '2026-12-15T18:30:00Z' })])
    expect(cells()[0][1]).toBe('Dec 15')
    act(() => store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' })))
    expect(cells()[0][1]).toBe('Dec 16')
  })

  it('has no word on goals in a project without any', async () => {
    await open([contentNote('Paper Moon', 1480, [], { details: { peakDayAppVisitorCount: 0n } })])
    expect(texts(heads())).toEqual(['New content', 'Busiest day', 'Visitors'])
    // Nor on its part of the app, where the note has no number for that.
    expect(cells()).toEqual([['Paper Moon', 'Dec 16', '1,480']])
    expect(contentDescription().textContent).toBe("New content that drew many of the app's visitors. Pick what counts")
    expect(link()).toBeTruthy()
  })

  // It has the most visitors and comes last, which nothing else there would explain.
  it('says that it was not counted before the project had goals', async () => {
    await open([LIGHTS, contentNote('Old Town', 2100, [], { start: '2026-10-20T00:00:00Z' })])
    expect(cells()[1].slice(2)).toEqual(['2,100', 'Not counted'])
    expect(part().getAllByRole('listitem')[1].textContent).toMatch(/Visitors2,100ContactNot countedPricingNot counted$/)
  })

  it('ends the counts of a column under each other, however long they are', async () => {
    await open([film('Paper Moon', 1480, [1302, 31]), film('Harbour Lights', 1200, [60, 360])])
    const room = (cell: HTMLElement) => cell.style.getPropertyValue('--count')
    const rooms = table()
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getAllByRole('cell').slice(3).map(room))
    expect(rooms).toEqual([
      ['5ch', '3ch'],
      ['5ch', '3ch'],
    ])
  })

  it("is called what it is where a person can read neither a name nor an id, in the app's own words", async () => {
    await open([UNREADABLE, LIGHTS])
    const isCustomers = (text: string) => Boolean(table().getByText(text).closest('[translate="no"]'))
    expect(['New product', 'Harbour Lights'].map(isCustomers)).toEqual([false, true])
  })

  it("has its note's mark, and draws an emoji in its name as the app's own", async () => {
    const [clapper, moon] = [0x1f3ac, 0x1f319].map(point => String.fromCodePoint(point))
    await open([film(`Paper Moon ${moon}`, 1480, [74], { emoji: clapper })])
    const drawn = [...part().getByRole('table').querySelectorAll('tbody img')].map(img => img.getAttribute('src'))
    expect(drawn).toEqual(['/twemoji/1f3ac.svg', '/twemoji/1f319.svg'])
  })

  it('opens its note from its row', async () => {
    await open([LIGHTS])
    fireEvent.click(table().getByRole('cell', { name: '1,200' }))
    expect((await screen.findByRole('dialog')).textContent).toMatch(
      /New content “Harbour Lights”.*Visitors1,200 on Dec 16/,
    )
  })

  describe('beside the sources of a project with a site', () => {
    const tables = () => part().getAllByRole('table')
    const buttons = (each: HTMLElement) => texts(within(each).getAllByRole('button', { name: /example|Moon|Lights/ }))

    it('has a table of its own, in the order of the same goal', async () => {
      await open([MOON, FORUM, LIGHTS, BLOG])
      expect(tables().map(buttons)).toEqual([
        ['forum.example', 'blog.example'],
        ['Paper Moon', 'Harbour Lights'],
      ])

      fireEvent.click(within(tables()[1]).getByRole('button', { name: 'Pricing' }))

      expect(tables().map(buttons)).toEqual([
        ['blog.example', 'forum.example'],
        ['Harbour Lights', 'Paper Moon'],
      ])
    })

    // The notes about content are from before Pricing was dropped.
    describe('once a project has changed its goals', () => {
      const counts = (goals: Record<string, number>) => Object.entries(goals).map(([name, did]) => ({ name, did }))
      const EARLIER = { start: '2026-12-08T00:00:00Z' }
      const FILMS = [
        contentNote('Harbour Lights', 1200, counts({ Pricing: 90, Contact: 30 }), EARLIER),
        contentNote('Paper Moon', 1200, counts({ Pricing: 40, Contact: 60 }), EARLIER),
      ]
      const forum = (goals: Record<string, number>) =>
        goalSurgeNote('forum.example', 200, counts(goals), { start: '2026-12-18T00:00:00Z' })
      const blog = goalSurgeNote('blog.example', 300, counts({ Pricing: 24, Contact: 5 }), EARLIER)
      const pick = (each: number, goal: string) =>
        fireEvent.click(within(tables()[each]).getByRole('button', { name: goal }))
      const sorted = () => tables().map(each => each.querySelector('[aria-sort] button')?.textContent)

      it.each([
        ['the first of the newest count', [forum({ Contact: 14, Signup: 3 })]],
        ['the second in both', [forum({ Signup: 3, Contact: 14 })]],
        ['the one it still has, of two', [forum({ Contact: 14, Signup: 3 }), blog]],
      ])('goes by the goal that both have: %s', async (_which, sources) => {
        await open([...FILMS, ...sources])
        expect(sorted()).toEqual(['Contact↓', 'Contact↓'])
        expect(buttons(tables()[1])).toEqual(['Paper Moon', 'Harbour Lights'])
      })

      it('stays with that one where the goal picked was never counted for it', async () => {
        await open([...FILMS, forum({ Contact: 14, Signup: 3 })])
        pick(0, 'Signup')
        expect(sorted()).toEqual(['Signup↓', 'Contact↓'])
        pick(1, 'Pricing')
        expect(sorted()).toEqual(['Contact↓', 'Pricing↓'])
      })

      it('goes by its own first where they share none', async () => {
        await open([...FILMS, forum({ Signup: 3, Trial: 1 })])
        expect(sorted()).toEqual(['Signup↓', 'Pricing↓'])
      })
    })

    it('says what it is, and what "Not seen" means for it', async () => {
      await open([NUMBERED, FORUM, BLOG])
      expect(description().compareDocumentPosition(tables()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(contentDescription().compareDocumentPosition(tables()[0])).toBe(Node.DOCUMENT_POSITION_PRECEDING)
      expect(contentDescription().compareDocumentPosition(tables()[1])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(texts(part().getAllByText(/^Not seen:/))).toEqual([
        expect.stringMatching(/nor anyone like them in the 28 days before/),
        "Not seen: none of them did it, or Pug couldn't see it.",
      ])
    })

    it('leaves one way to pick goals', async () => {
      await open([BEFORE, contentNote('Paper Moon', 1480)])
      expect(part().getAllByRole('link', { name: 'Pick what counts' })).toHaveLength(1)
      expect(contentDescription().textContent).toBe("New content that drew many of the app's visitors.")
    })
  })
})

it('marks its own text', async () => {
  speakTestLanguage()
  const running = { peakDayOtherLaunchCount: undefined }
  await open([
    FORUM,
    BLOG,
    BEFORE,
    contentNote('Harbour Lights', 1200, [{ id: 'g1', name: 'Contact' }]),
    contentNote('Paper Moon', 640, [], { details: running }),
    contentNote('', 412, [], { id: 'id-product', details: { idProperty: 'product_id', contentId: 'a1b2c3d4e5f6' } }),
  ])
  // The site in a title of pug's.
  expect(unmarkedTexts().filter(text => !/^\w+\.example$/.test(text))).toEqual([])
})
