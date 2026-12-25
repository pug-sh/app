import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GoalView, ListResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { rpc } from '@/test/annotations-rpc'
import { goalsRPC } from '@/test/goals-rpc'
import { renderPage } from '@/test/note-charts'
import { goalSurgeNote, surgeNote } from '@/test/pug-notes'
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
      ['early.example', '248%Demo', 'Not counted'],
      ['forum.example', '147%', '21%'],
    ])
    expect(part().getAllByRole('listitem')[0].textContent).toBe(
      'early.exampleOct 20Visitors300Demo24 (8%)PricingNot counted',
    )
  })

  // Nothing else there would say that they counted another event.
  it('say that they were counted before the goal changed, where its name is the same', async () => {
    const start = '2026-10-20T00:00:00Z'
    const early = goalSurgeNote('early.example', 300, [{ id: 'g1', name: 'Contact', etag: '0', did: 24 }], { start })
    await open([FORUM, early])
    expect(rows()).toEqual([
      ['early.example', '248%Goal changed since', 'Not counted'],
      ['forum.example', '147%', '21%'],
    ])
    expect(part().getAllByRole('listitem')[0].textContent).toBe(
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
    expect(link()?.getAttribute('href')).toBe('/p/p1/settings/project')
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

it('marks its own text', async () => {
  speakTestLanguage()
  await open([FORUM, BLOG, BEFORE])
  // Not its own: what folders nobody has marked yet say here, and the site in a title of pug's.
  const isAnothers = (text: string) =>
    ['time', 'Last 3 months', 'Traffic'].includes(text) || /^((Oct|Nov) \d|\w+\.example$)/.test(text)
  expect(unmarkedTexts().filter(text => !isAnothers(text))).toEqual([])
})
