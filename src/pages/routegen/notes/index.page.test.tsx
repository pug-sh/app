import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Link } from 'wouter'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  type Annotation,
  type ListRequest,
  ListResponseSchema,
  type Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { rereadNotesAtom } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { rpc } from '@/test/annotations-rpc'
import { personNote, pugNote, rangeNote, renderPage, serveNotes } from '@/test/note-charts'
import { dropNote, surgeNote } from '@/test/pug-notes'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'
import NotesPage from './index.page'
import { readPeriod } from './period'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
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
const remove = async (name: string) => {
  press(name, part('All notes'))
  const panel = within(await screen.findByRole('dialog'))
  press('Delete', panel)
  press('Delete?', panel)
  await closed()
}

beforeEach(() => {
  for (const call of Object.values(rpc)) call.mockReset()
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  window.history.replaceState(null, '', '/p/p1/notes')
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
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
      expect.stringMatching(/^1500 visitors from ads\.example/),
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
  it('lists a note newer than this build as one of pug’s', async () => {
    const odd = { category: 99 as Category }
    await open([pugNote('Something new happened.', '2026-12-01T00:00:00Z', 99 as Origin, odd)])
    const row = part('All notes')
      .getByRole('button', { name: /^Something new/ })
      .closest('li')
    expect(row?.textContent).toMatch(/· pug$/)
  })

  it('holds a long list back, and shows the rest when asked', async () => {
    const day = (i: number) => new Date(Date.UTC(2026, 11, 20) - i * 60 * 60_000).toISOString()
    await open(Array.from({ length: 130 }, (_, i) => personNote(`Note ${i}`, day(i))))
    const rows = () => part('All notes').getAllByRole('listitem')
    expect(rows()).toHaveLength(100)
    expect(screen.queryByRole('button', { name: 'Note 100' })).toBeNull()
    press('Show older notes')
    expect(rows()).toHaveLength(130)
    expect(screen.queryByRole('button', { name: 'Show older notes' })).toBeNull()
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

  it('says it can’t tell where pug never saw a next step', async () => {
    await open([surgeNote('forum.example', 900, { did: 0, usualDid: 0 })])
    expect(part('What worked').queryByRole('columnheader', { name: 'Took a next step' })).toBeNull()
    expect(part('What worked').getByText(/can’t tell which of them worked/)).toBeTruthy()
  })

  it('claims nothing where pug never counted', async () => {
    await open([surgeNote('forum.example', 900)])
    expect(part('What worked').queryByRole('columnheader', { name: 'Took a next step' })).toBeNull()
    expect(part('What worked').queryByText(/can’t tell/)).toBeNull()
  })

  // The icon service is outside the network that such a name is from.
  it('asks for no icon of a site that only a private network knows', async () => {
    await open([surgeNote('forum.example', 900), surgeNote('wiki.internal', 300)])
    const asked = [...document.querySelectorAll('img')].map(({ src }) => src).filter(src => src.includes('favicons'))
    expect([...new Set(asked)]).toEqual(['https://favicons.pug.sh/forum.example'])
  })

  it('isn’t there without a source to show', async () => {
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

  it.each([
    ['its name', () => press('forum.example', table())],
    ['anywhere else in its row', () => fireEvent.click(table().getByRole('cell', { name: '900' }))],
  ])('opens from its source, by %s', async (_name, pressSource) => {
    await open(NOTES)
    pressSource()
    expect(within(await screen.findByRole('dialog')).getByText(/^900 visitors from forum\.example/)).toBeTruthy()
  })

  it('leaves the focus on the next one once it is deleted', async () => {
    await open(NOTES)
    await remove('New prices')
    expect(screen.queryByRole('button', { name: 'New prices' })).toBeNull()
    expect(document.activeElement?.textContent).toMatch(/^Visitors fell/)
  })

  it('leaves the focus past one that is still being saved, which can’t take it', async () => {
    await open(NOTES)
    rpc.create.mockReturnValue(new Promise(() => {}))
    await add('Price test')
    expect(part('All notes').getByRole<HTMLButtonElement>('button', { name: 'Price test' }).disabled).toBe(true)
    await remove('Winter sale starts')
    expect(document.activeElement?.textContent).toBe('New prices')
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

  it('can’t be added by a viewer', async () => {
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

    await act(async () => press('Show all time'))
    expect(loading()).toBeTruthy()
    expect(saysNone()).toBeNull()

    await act(async () => answers[1]([personNote('Old', '2025-03-01T00:00:00Z')]))
    expect(part('All notes').getByRole('button', { name: 'Old' })).toBeTruthy()
  })

  it('leaves the last period’s notes up while another is read, and says that it is', async () => {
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
    expect(screen.getByText('Couldn’t load the notes.')).toBeTruthy()
    expect(saysNone()).toBeNull()
    expect(loading()).toBeNull()

    serveNotes(NOTES)
    await act(async () => press('Retry'))
    expect(part('All notes').getAllByRole('listitem')).toHaveLength(NOTES.length)
    expect(screen.queryByText('Couldn’t load the notes.')).toBeNull()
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
})

it('marks its own text', async () => {
  speakTestLanguage()
  await open([...NOTES, surgeNote('old.example', 300)])
  expect(screen.getByRole('button', { name: wide('Add note') })).toBeTruthy()

  // Not its own: what folders nobody has marked yet say here, and pug's sentences, which the server writes.
  const others = ['time', 'Last 3 months', 'Campaign', 'Data', 'Incident', 'Release', 'Traffic']
  const isAnothers = (text: string) =>
    others.includes(text) || /^((Jan|Oct|Nov|Dec) \d|\d+ visitors from |Visitors fell to )/.test(text)
  expect(unmarkedTexts().filter(text => !isAnothers(text))).toEqual([])
})
