import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import { type ComponentProps, createRef, useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  type ExplainRequest,
  ExplainResponseSchema,
  type HypothesisSchema,
  type NearbyNoteSchema,
  type ReleaseSchema,
} from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { filterNotes, type NotesPrefs } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { type FindingParts, findingOf, findings, leftOut } from '@/test/findings-rpc'
import { keepFading, personNote, settle } from '@/test/note-charts'
import { dropNote, siteReleaseNote } from '@/test/pug-notes'
import { refusedBecause } from '@/test/rpc-errors'
import { ExplainPanel } from './explain-panel'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { findings } = await import('@/test/findings-rpc')
  return { ...actual, findingsRPCAtom: atom(findings) }
})

const { TOTAL, UNIQUE_USERS, SUM } = AggregationType

const ist = (time: string) => new Date(`2026-11-${time}+05:30`)
const day = (date: number) => ({ start: ist(`${date}T00:00`), end: ist(`${date + 1}T00:00`) })
const counting = (...events: [kind: string, aggregation: AggregationType][]) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: events.map(([kind, aggregation]) => ({ event: { kind }, aggregation })),
  })

type Props = ComponentProps<typeof ExplainPanel>
// A chart of visitors by the day, over two weeks.
const CHART: Props['chart'] = {
  chartQuery: counting(['page_view', UNIQUE_USERS]),
  granularity: Granularity.DAY,
  timeZone: 'Asia/Kolkata',
  range: { from: ist('12T00:00'), to: ist('25T23:59:59.999') },
  notes: [],
  prefs: { on: true, categories: [], origins: [] },
}

// The day a post on X brought people in.
const LAUNCH: FindingParts = {
  from: day(18).start,
  to: day(18).end,
  granularity: Granularity.DAY,
  count: 210,
  weeks: [90, 90, 90, 90],
  dimensions: {
    $referrerDomain: { 't.co': [110, 0.25], '': [90, 70], 'google.com': [12, 18], 'bing.com': [2, 4] },
    $pathname: { '/': [190, 60] },
    $os: { macOS: [80, 35], iOS: [50, 8], Android: [40, 12] },
    $country: { US: [90, 10] },
  },
  lead: ['$referrerDomain', 't.co', 110, 0.25],
}
const TOP_ROWS = [
  ['Value', 'Nov 18', 'Wednesdays before'],
  ['Where they came from'],
  ['t.co', '110', '0.3'],
  ['No referrer', '90', '70'],
  ['google.com', '12', '18'],
  ['Which pages they saw'],
  ['/', '190', '60'],
  ['Who they are'],
  ['macOS', '80', '35'],
  ['iOS', '50', '8'],
  ['Android', '40', '12'],
]

const responseOf = (parts: Partial<FindingParts> = {}) =>
  create(ExplainResponseSchema, { finding: findingOf({ ...LAUNCH, ...parts }) })
const answer = (parts?: Partial<FindingParts>) => findings.explain.mockResolvedValue(responseOf(parts))
// One answer that is on its way until it is told to land.
const answerLater = () => {
  let land = (_: unknown) => {}
  findings.explain.mockReturnValueOnce(new Promise(resolve => (land = resolve)))
  return () => act(async () => land(responseOf()))
}
const asked = (call = 0): ExplainRequest => findings.explain.mock.calls[call][0]
const spanAsked = (call?: number) => {
  const { timeRange } = asked(call)
  return [timeRange?.from, timeRange?.to].map(time => time && timestampDate(time))
}

const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x: 100, y: 100, width: 0, height: 200 }) }

// Opens the panel on a day, as its chart would, which shuts it when told to.
const show = (props?: Partial<Props>) => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'Asia/Kolkata' }))
  const popup = createRef<HTMLDivElement>()
  const onOpenNote = vi.fn()
  function Page(changed: Partial<Props>) {
    const [open, setOpen] = useState(true)
    return (
      <ExplainPanel
        chart={CHART}
        span={day(18)}
        open={open}
        anchor={anchor}
        popup={popup}
        returnFocus={() => undefined}
        onOpenNote={onOpenNote}
        onClose={() => setOpen(false)}
        {...props}
        {...changed}
      />
    )
  }
  const tree = (changed?: Partial<Props>) => (
    <Provider store={store}>
      <button type="button">Elsewhere</button>
      <Page {...changed} />
    </Provider>
  )
  const view = render(tree())
  return { onOpenNote, redraw: (changed: Partial<Props>) => view.rerender(tree(changed)) }
}

const panel = () => screen.getByRole('dialog')
// Some element of the panel says just that.
const says = (text: string) =>
  waitFor(() => expect([...panel().querySelectorAll('*')].map(({ textContent }) => textContent)).toContain(text))
const press = (name: string) => fireEvent.click(within(panel()).getByRole('button', { name }))
const rows = () =>
  [...within(panel()).getByRole<HTMLTableElement>('table').rows].map(row =>
    [...row.cells].map(({ textContent }) => textContent),
  )
// What it says of the count, or how many lines of room it has for that.
const summary = () => [...panel().querySelectorAll('[aria-live="polite"] p')].map(({ textContent }) => textContent)
const waiting = () => panel().querySelectorAll('[aria-live="polite"] [data-slot="skeleton"]').length
// The Insights page a row opens.
const opened = (row: HTMLElement) => {
  const [path, search] = (row.getAttribute('href') ?? '').split('?')
  return { path, ...readFilterQueryParams(`?${search}`) }
}
const lines = () =>
  within(panel())
    .queryAllByRole('listitem')
    .map(({ textContent }) => textContent)

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z'), toFake: ['Date'] })
  return () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

describe('asking', () => {
  it('asks once, for the project, about the day pressed', async () => {
    answer()
    const { redraw } = show()
    await says('More than usual: 210 visitors.')
    // The chart's own redraws, as when its window's notes load, are no new question.
    redraw({ chart: { ...CHART, chartQuery: counting(['page_view', UNIQUE_USERS]) } })
    await settle()

    expect(findings.explain).toHaveBeenCalledOnce()
    expect(findings.explain.mock.calls[0][1].headers).toEqual({ 'x-project-id': 'p1' })
    expect(spanAsked()).toEqual([day(18).start, day(18).end])
    expect([asked().granularity, asked().spec?.events]).toEqual([Granularity.DAY, CHART.chartQuery?.events])
  })

  // The day still open, on a chart that ends now: its bar has no more than that either.
  it("asks about no more than the chart's window has", async () => {
    answer()
    show({ chart: { ...CHART, range: { from: ist('12T00:00'), to: ist('18T15:00') } } })
    await waitFor(() => expect(findings.explain).toHaveBeenCalled())

    expect(spanAsked()).toEqual([ist('18T00:00'), ist('18T15:00')])
    expect(screen.getByRole('dialog', { name: 'Wednesday, Nov 18, until 15:00' })).toBeTruthy()
  })

  it('has its title and headings at once, and room for the rest', async () => {
    const land = answerLater()
    show()
    const popup = screen.getByRole('dialog', { name: 'Wednesday, Nov 18' })
    const heading = screen.getByText('Who they are')
    const said = panel().querySelector('[aria-live="polite"]')
    expect(panel().querySelectorAll('[data-slot="skeleton"]')).not.toHaveLength(0)
    await waitFor(() => expect(findings.explain).toHaveBeenCalled())

    await land()
    await says('More than usual: 210 visitors.')
    expect(panel()).toBe(popup)
    expect(screen.getByText('Who they are')).toBe(heading)
    expect(panel().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0)
    // A screen reader hears of what lands in a region that was there before it.
    expect(said?.textContent).toMatch(/^More than usual/)
  })

  // An hour is compared by the clock as well, which takes a second line.
  it.each([
    ['a day', day(18), Granularity.DAY, 3],
    ['an hour', { start: ist('18T10:00'), end: ist('18T11:00') }, Granularity.HOUR, 4],
  ])('has the room that its answer about %s takes', (_name, span, granularity, count) => {
    answerLater()
    show({ span, chart: { ...CHART, granularity } })
    expect(waiting()).toBe(count)
  })

  // An answer can have fewer lines than that, as an older server's has no range. What is under them stays where it was.
  it.each([
    ['a day', day(18), Granularity.DAY],
    ['an hour', { start: ist('18T10:00'), end: ist('18T11:00') }, Granularity.HOUR],
  ])('keeps that room for an answer about %s', async (_name, span, granularity) => {
    const land = answerLater()
    show({ span, chart: { ...CHART, granularity } })
    const said = panel().querySelector('[aria-live="polite"]')
    const lines = waiting()
    await waitFor(() => expect(findings.explain).toHaveBeenCalled())
    await land()
    await says('More than usual: 210 visitors.')
    // Lines of 20px with two gaps of 4px, in steps of 4px.
    expect(said?.classList).toContain(`min-h-${5 * lines + 2}`)
  })

  // The day still open, once its page reads up to a later time.
  it('has no answer to an earlier question while it waits', async () => {
    const until = (time: string) => ({ chart: { ...CHART, range: { from: CHART.range.from, to: ist(time) } } })
    answer()
    const { redraw } = show(until('18T15:00'))
    await says('More than usual: 210 visitors.')
    answerLater()
    redraw(until('18T16:00'))
    await waitFor(() => expect(findings.explain).toHaveBeenCalledTimes(2))
    expect([summary(), waiting()]).toEqual([[], 4])
  })

  it('drops the answer about a day left behind', async () => {
    const land = answerLater()
    const { redraw } = show()
    await waitFor(() => expect(findings.explain).toHaveBeenCalledOnce())

    answer({ from: day(17).start, to: day(17).end, count: 30 })
    redraw({ span: day(17) })
    await says('Fewer than usual: 30 visitors.')
    await land()
    await settle()

    expect(within(panel()).queryByText(/210 visitors/)).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Tuesday, Nov 17' })).toBeTruthy()
  })
})

describe('what changed', () => {
  const BEFORE = 'The 4 Wednesdays before had 90 on average.'

  it('has how the day compares, and what moved most under each heading', async () => {
    answer()
    show()
    await waitFor(() => expect(summary()).toEqual(['More than usual: 210 visitors.', BEFORE]))
    expect(rows()).toEqual(TOP_ROWS)
  })

  it('has what is usual before the weeks it is compared with', async () => {
    answer({ range: [70, 121] })
    show()
    await waitFor(() => expect(summary()).toEqual(['More than usual: 210 visitors.', 'Usually 70 to 121.', BEFORE]))
  })

  it('has every property by name on Show more, and goes back', async () => {
    answer()
    show()
    await says('More than usual: 210 visitors.')
    press('Show more')
    expect(rows()).toEqual([
      TOP_ROWS[0],
      ['Referrer'],
      ['t.co', '110', '0.3'],
      ['No referrer', '90', '70'],
      ['google.com', '12', '18'],
      ['bing.com', '2', '4'],
      ['Page'],
      ['/', '190', '60'],
      ['OS'],
      ...TOP_ROWS.slice(-3),
      ['Country'],
      ['United States', '90', '10'],
    ])
    press('Show less')
    expect(rows()).toEqual(TOP_ROWS)
  })

  it.each([
    ['nothing is unusual', { count: 93, usual: true }, ['Within the usual range: 93 visitors.', BEFORE]],
    [
      'it moved alike everywhere',
      { count: 5 },
      [
        'Fewer than usual: 5 visitors.',
        BEFORE,
        'About the same everywhere: no source, page or group of people stands out.',
      ],
    ],
  ])('says so where %s, with the rows on Show more alone', async (_name, parts, sentences) => {
    answer({ ...parts, lead: undefined })
    show()
    await waitFor(() => expect(summary()).toEqual(sentences))
    expect(within(panel()).queryByRole('table')).toBeNull()

    press('Show more')
    expect(rows()).toContainEqual(['Referrer'])
  })

  it('has one column where no earlier week counts, and says why', async () => {
    answer({ weeks: [leftOut.byNote(90), leftOut.noDataYet, leftOut.noDataYet, leftOut.noDataYet] })
    show()
    await says('Nothing to compare with: 210 visitors.')
    expect(rows().slice(0, 3)).toEqual([['Value', 'Nov 18'], ['Where they came from'], ['t.co', '110']])
    expect(lines()).toEqual(['Nov 11 doesn’t count: a note marks it as unusual.', 'Nov 4 and before: not tracked yet.'])
  })

  it('names the note that rules a week out, when the chart has it', async () => {
    answer({ weeks: [leftOut.byNote(400), 90, leftOut.unusual(12), 90] })
    show({ chart: { ...CHART, notes: [personNote('**Checkout** outage', '2026-11-11T04:00:00Z', { id: 'note-1' })] } })
    await says('2 of the 4 Wednesdays before had 90 on average.')
    expect(lines()).toEqual([
      'Nov 11 doesn’t count: the note “Checkout outage” marks it as unusual.',
      'Oct 28 doesn’t count: 12 is far from the other weeks.',
    ])
  })

  // Only some answers have these, and above the rows they would push them down as they land.
  it('has what else to know about the count under its rows', async () => {
    answer({ more: { filling: true }, weeks: [90, leftOut.unusual(12), 90, 90] })
    show()
    await says('Events can still come in late, so this may rise.')
    const table = within(panel()).getByRole('table')
    const [late, week] = within(panel()).getAllByRole('listitem')

    expect([late.textContent, week.textContent]).toEqual([
      'Events can still come in late, so this may rise.',
      'Nov 4 doesn’t count: 12 is far from the other weeks.',
    ])
    expect(table.compareDocumentPosition(late)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe('a row', () => {
  it('opens the chart split by it in Insights, over the same days', async () => {
    answer()
    show()
    const row = await screen.findByRole('link', { name: 't.co' })
    const { path, breakdowns, eventFilters, granularity, timeRange } = opened(row)
    expect(path).toBe('/p/p1/insights')
    expect(breakdowns).toEqual(['$referrerDomain'])
    expect(eventFilters.map(({ kind, aggregation }) => [kind, aggregation])).toEqual([['page_view', UNIQUE_USERS]])
    expect([granularity, timeRange?.from, timeRange?.to]).toEqual([Granularity.DAY, CHART.range.from, CHART.range.to])
  })

  it('is no link where Insights has no such chart', async () => {
    answer()
    const filters = [{ property: '$os', value: 'iOS' }]
    const chartQuery = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view' }, aggregation: UNIQUE_USERS }],
      filterGroupsOperator: LogicalOperator.OR,
      filterGroups: [{ filters }, { filters }],
    })
    show({ chart: { ...CHART, chartQuery } })
    await says('More than usual: 210 visitors.')
    expect(rows()).toEqual(TOP_ROWS)
    expect(within(panel()).queryByRole('link')).toBeNull()
  })
})

describe('what was around that time', () => {
  type Near = MessageInitShape<typeof NearbyNoteSchema>
  type Guess = MessageInitShape<typeof HypothesisSchema>
  const near = (id: string, time: string, rest?: Near): Near => ({
    annotationId: id,
    title: `Note ${id}`,
    category: Category.RELEASE,
    startTime: timestampFromDate(ist(time)),
    ...rest,
  })
  const withNotes = (nearby: Near[], hypotheses: Guess[] = [], parts?: Partial<FindingParts>) =>
    answer({ ...parts, more: { nearby, hypotheses } })
  const FOUR = ['18T09:00', '18T10:00', '18T11:00', '18T12:00'].map((time, i) => near(`n${i}`, time))
  const titles = () =>
    within(panel())
      .getAllByText(/^Note n/)
      .map(({ textContent }) => textContent)

  it('has three, those that may explain it first, and the rest on Show more', async () => {
    withNotes(FOUR, [{ annotationId: 'n3', property: '$referrerDomain', value: 't.co' }])
    show()
    await screen.findByText('Around that time')
    expect(titles()).toEqual(['Note n3', 'Note n0', 'Note n1'])
    press('Show more')
    expect(titles()).toEqual(['Note n3', 'Note n0', 'Note n1', 'Note n2'])
  })

  // As for an event that a server sends without any property.
  it('has all of them at once where there are no rows', async () => {
    withNotes(FOUR, [], { dimensions: { $referrerDomain: { '': [210, 90] } }, lead: undefined })
    show()
    await screen.findByText('Around that time')
    expect(titles()).toEqual(['Note n0', 'Note n1', 'Note n2', 'Note n3'])
    expect(within(panel()).queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  describe('that the person hides from their charts', () => {
    const { INCIDENT, RELEASE, UNSPECIFIED } = Category
    // The notes it says anything of, by a title or in a sentence. Those read are the chart's, which draws what it may.
    const namedWith = async (prefs: Partial<NotesPrefs>, read: string[]) => {
      const notes = read.map(id => personNote(`Note ${id}`, '2026-11-18T03:30:00Z', { id, category: RELEASE }))
      const chosen = { ...CHART.prefs, ...prefs }
      show({ chart: { ...CHART, notes: filterNotes(notes, chosen), prefs: chosen } })
      await says('More than usual: 210 visitors.')
      const named = [...new Set(panel().textContent?.match(/Note n\d/g))]
      expect(within(panel()).queryAllByText('Around that time')).toHaveLength(named.length > 0 ? 1 : 0)
      return named
    }

    // A chart has the notes of its own days alone, and of the others a finding doesn't say who wrote them.
    it.each<[string, Partial<NotesPrefs>, string[]]>([
      ['with notes turned off', { on: false }, []],
      ['by another category', { categories: [RELEASE] }, ['Note n0', 'Note n1']],
      ["by who wrote them, with people's picked", { origins: [Origin.PERSON] }, ['Note n0']],
      ["by who wrote them, with pug's picked", { origins: [Origin.BURST] }, []],
    ])('are left out %s', async (_name, prefs, left) => {
      withNotes(
        [near('n0', '18T09:00'), near('n1', '11T10:00'), near('n2', '18T11:00', { category: INCIDENT })],
        ['n0', 'n1', 'n2'].map(annotationId => ({ annotationId, text: `Note ${annotationId} may explain the rise.` })),
      )
      expect(await namedWith(prefs, ['n0'])).toEqual(left)
    })

    // Of one it doesn't list, a finding has a sentence with its title, and nothing of what kind of note it is.
    it.each<[string, Partial<NotesPrefs>, string[], string[]]>([
      ['with notes turned off', { on: false }, [], []],
      ['with those without a category picked', { categories: [UNSPECIFIED] }, [], []],
      ["with pug's picked", { origins: [Origin.BURST] }, [], []],
      ['unless the chart draws it', { categories: [RELEASE] }, ['n9'], ['Note n9']],
    ])("are left out where the finding doesn't list them, %s", async (_name, prefs, read, left) => {
      withNotes([], [{ annotationId: 'n9', text: 'Note n9 may explain the rise.' }])
      expect(await namedWith(prefs, read)).toEqual(left)
    })
  })

  it.each<[string, Near, Guess, Partial<FindingParts>, string]>([
    [
      'by a value, for a rise',
      {},
      { property: '$referrerDomain', value: 't.co' },
      {},
      'May explain the rise: t.co accounts for 110 of the 120 more.',
    ],
    [
      'by a value, for a drop',
      {},
      { property: '$referrerDomain', value: '' },
      { count: 20, lead: ['$referrerDomain', '', 5, 70] },
      'May explain the drop: No referrer accounts for 65 of the 70 fewer.',
    ],
    [
      'by when it started, for a rise',
      { beforeWindow: { seconds: 2820n } },
      {},
      {},
      'May explain the rise: it started 47 minutes before.',
    ],
    [
      'by when it started, for a drop',
      { beforeWindow: { seconds: 7980n } },
      {},
      { count: 14 },
      'May explain the drop: it started 2 hours 13 minutes before.',
    ],
    [
      "in the server's words, by a value it doesn't list",
      { beforeWindow: { seconds: 2400n } },
      { property: '$utmTerm', value: 'shoes', text: 'Note n0 may explain the rise.' },
      {},
      'Note n0 may explain the rise.',
    ],
  ])('says how one may explain it: %s', async (_name, rest, guess, parts, sentence) => {
    withNotes([near('n0', '18T09:00', rest)], [{ annotationId: 'n0', ...guess }], parts)
    show()
    await says(sentence)
  })

  // The headline goes by the range, and a guess by the weeks before. The server makes none where the two disagree.
  it('has nothing that may explain a count under its range and over the weeks before', async () => {
    const release = near('n0', '17T22:15', { beforeWindow: { seconds: 6300n } })
    withNotes([release], [], { count: 62, weeks: [60, 60, 60, 60], range: [70, 90] })
    show()
    await waitFor(() =>
      expect(summary()).toEqual([
        'Fewer than usual: 62 visitors.',
        'Usually 70 to 90.',
        'The 4 Wednesdays before had 60 on average.',
      ]),
    )
    expect(titles()).toEqual(['Note n0'])
    expect(panel().textContent).not.toContain('May explain')
  })

  // A window of a month can have more notes than the ones listed.
  it("has the server's sentence for a note that isn't listed", async () => {
    withNotes([near('n0', '18T09:00')], [{ annotationId: 'n9', text: 'Note n9 may explain the rise.' }])
    show()
    await says('Note n9 may explain the rise.')
  })

  it('has when each was, as notes have it elsewhere', async () => {
    withNotes([near('n0', '18T09:00'), near('n1', '17T00:00', { endTime: timestampFromDate(ist('19T00:00')) })])
    show()
    await screen.findByText('Around that time')
    expect(lines()[0]).toMatch(/^Note n0Nov 18, 09:00 /)
    expect(lines()[1]).toBe('Note n1Nov 17 to Nov 18, 2\u00a0days')
  })

  it('opens one the chart has, and has the others as text', async () => {
    withNotes([near('n0', '18T09:00'), near('n1', '18T10:00')])
    const { onOpenNote } = show({
      chart: { ...CHART, notes: [personNote('Launch', '2026-11-18T03:30:00Z', { id: 'n0', text: 'Note n0' })] },
    })
    await screen.findByText('Around that time')
    expect(within(panel()).queryByRole('button', { name: /Note n1/ })).toBeNull()
    fireEvent.click(within(panel()).getByRole('button', { name: /Note n0/ }))
    expect(onOpenNote.mock.calls).toEqual([['n0']])
  })

  // Of one that the chart doesn't have, a finding doesn't say who wrote it.
  it.each<[string, Annotation[], string, boolean]>([
    ["a person's title", [personNote('Sale', '2026-11-18T03:30:00Z', { id: 'n0' })], 'Sale', true],
    ["the title of one the chart doesn't have", [], 'Note n0', true],
    ["no title of pug's own", [dropNote(3, 0, 120)], 'Visitors fell far below usual', false],
  ])('keeps a page translator off %s', async (_name, notes, title, kept) => {
    withNotes([near(notes.at(0)?.id ?? 'n0', '18T09:00')])
    show({ chart: { ...CHART, notes } })
    const shown = await screen.findByText(title)
    expect(shown.closest('[translate="no"]') !== null).toBe(kept)
  })

  // A note's link can be one that an app picked, and asking its site for an icon would tell that site.
  it("asks no note's site for an icon", async () => {
    withNotes([near('n0', '18T09:00')])
    const uri = 'https://acme.test/launch'
    show({ chart: { ...CHART, notes: [personNote('Launch', '2026-11-18T03:30:00Z', { id: 'n0', uri })] } })
    await screen.findByText('Around that time')
    const sources = [...panel().querySelectorAll('img')].map(({ src }) => new URL(src).pathname)
    expect(sources).toEqual([expect.stringMatching(/^\/twemoji\//)])
  })

  describe('new versions', () => {
    type Version = MessageInitShape<typeof ReleaseSchema>
    const version = (time: string, rest?: Version): Version => ({
      hostname: 'shop.example.com',
      latestTime: timestampFromDate(ist(time)),
      ...rest,
    })
    // The note pug wrote about one that it saw at 22:15, as a finding lists it.
    const listed = (seconds: bigint) =>
      near('n0', '17T22:00', {
        title: 'A new version went out',
        endTime: timestampFromDate(ist('17T22:15')),
        beforeWindow: { seconds },
      })
    const LISTED = listed(7200n)
    const NOTED = version('17T22:15', { annotationId: 'n0' })
    // Shows what was around that time, and what each row has to start with.
    const showAround = async (
      releases: Version[],
      nearby: Near[],
      hypotheses: Guess[] = [],
      props?: Partial<Props>,
    ) => {
      answer({ more: { releases, nearby, hypotheses } })
      const shown = show(props)
      await screen.findByText('Around that time')
      return shown
    }
    const starting = (...starts: string[]) => starts.map(start => expect.stringMatching(new RegExp(`^${start}`)))

    // The day starts at midnight, which these are an hour, 2 hours and 3 hours from.
    it('are in one list with the notes, the nearest first', async () => {
      await showAround([version('17T22:00')], [near('n0', '18T01:00'), near('n1', '18T03:00')])
      expect(lines()).toEqual(starting('Note n0', 'New version of shop.example.comNov 17, 22:00 ', 'Note n1'))
      expect(within(panel()).queryByRole('button', { name: /shop/ })).toBeNull()
    })

    it('are as near as the nearest of those that one row tells of', async () => {
      await showAround([version('18T02:00'), version('18T20:00')], [near('n0', '18T09:00')])
      expect(lines()).toEqual(starting('2 new versions of shop.example.comNov 18, 02:00 to 20:00 ', 'Note n0'))
    })

    it('are after a note that may explain the change', async () => {
      const guess = { annotationId: 'n0', property: '$referrerDomain', value: 't.co' }
      await showAround([version('18T01:00')], [near('n0', '18T09:00')], [guess])
      expect(lines()).toEqual(starting('Note n0', 'New version of '))
    })

    it('are among the three at first, with the rest on Show more', async () => {
      const versions = [version('18T01:00'), version('18T02:00', { hostname: 'app.example.com' })]
      await showAround(versions, [near('n0', '18T03:00'), near('n1', '18T04:00')])
      expect(lines()).toEqual(starting('New version of shop', 'New version of app', 'Note n0'))
      press('Show more')
      expect(lines()).toHaveLength(4)
    })

    it('leave it to the note about them, which opens', async () => {
      const notes = [siteReleaseNote('shop.example.com', 3, { id: 'n0', start: '2026-11-17T16:30:00Z' })]
      const { onOpenNote } = await showAround([NOTED], [LISTED], [], { chart: { ...CHART, notes } })
      expect(lines()).toEqual([
        expect.stringMatching(/^3 new versions of shop\.example\.comNov 17, 22:00 to 22:15 [^ ]+$/),
      ])
      fireEvent.click(within(panel()).getByRole('button', { name: /3 new versions/ }))
      expect(onOpenNote.mock.calls).toEqual([['n0']])
    })

    // Of such a note a finding has a title that names no site.
    it("tell of the note about them where the chart doesn't have it", async () => {
      await showAround([NOTED], [LISTED], [{ annotationId: 'n0' }])
      expect(lines()).toEqual([
        expect.stringMatching(
          /^New version of shop\.example\.comNov 17, 22:15 [^ ]+May explain the rise: it went out about 2 hours before\.$/,
        ),
      ])
    })

    // A finding has how long before it their note starts, which is about when the first went out.
    it.each<[string, number, Partial<FindingParts>, string]>([
      ['one, a rise', 1, {}, 'May explain the rise: it went out about 2 hours before.'],
      ['one, a drop', 1, { count: 14 }, 'May explain the drop: it went out about 2 hours before.'],
      ['several, a rise', 3, {}, 'May explain the rise: the first went out about 2 hours before.'],
      ['several, a drop', 3, { count: 14 }, 'May explain the drop: the first went out about 2 hours before.'],
    ])('may explain by when they went out: %s', async (_name, count, parts, sentence) => {
      const notes = [siteReleaseNote('shop.example.com', count, { id: 'n0', start: '2026-11-17T16:30:00Z' })]
      answer({ ...parts, more: { releases: [NOTED], nearby: [LISTED], hypotheses: [{ annotationId: 'n0' }] } })
      show({ chart: { ...CHART, notes } })
      await says(sentence)
    })

    // Pug looks for new versions every 15 minutes, so it can't say to the minute. The note starts at its last look before
    // the first, which the row says too: 15 minutes, for a note from 13:45 and a drop from 14:00.
    it.each<[string, bigint, string]>([
      ['2 minutes', 120n, 'about 5 minutes'],
      ['14 minutes 50 seconds', 890n, 'about 15 minutes'],
      ['47 minutes', 2820n, 'about 45 minutes'],
      ['1 hour 26 minutes', 5160n, 'about 1 hour 25 minutes'],
      ['1 hour 40 minutes', 6000n, 'about 2 hours'],
      ['2 hours 13 minutes', 7980n, 'about 2 hours'],
      ['10 hours 40 minutes', 38_400n, 'about 11 hours'],
    ])('may explain by about when they went out: %s before', async (_name, seconds, ago) => {
      await showAround([NOTED], [listed(seconds)], [{ annotationId: 'n0' }])
      await says(`May explain the rise: it went out ${ago} before.`)
    })

    // An app names its versions itself, so one can have an emoji in it, or be as short as part of one of our words.
    it.each<[string, string, string, number]>([
      ['with its emoji drawn', `2.4 ${String.fromCodePoint(0x1f384)}`, '2.4 ', 1],
      ["found where it is, and not in 'Version'", 's', 's', 0],
      ['found where it is, and not in a system of that name', 'iOS', 'iOS', 0],
    ])("leave a version's name to no page translator, %s", async (_name, named, text, pictures) => {
      await showAround([version('18T01:00', { hostname: '', platform: 'ios', version: named })], [])
      const names = [...panel().querySelectorAll('li [translate="no"]')]
      expect(names.map(({ textContent }) => textContent)).toEqual([text])
      expect(names[0].previousSibling?.textContent).toBe('Version ')
      expect(names[0].querySelectorAll('img')).toHaveLength(pictures)
    })

    it("are there where the finding doesn't list the note about them", async () => {
      await showAround([version('18T01:00', { annotationId: 'n9' })], [near('n0', '18T09:00')])
      expect(lines()).toEqual(starting('New version of shop.example.com', 'Note n0'))
    })

    // The guess is about that note, which they stand for.
    it.each<[string, Guess, Partial<NotesPrefs>, string]>([
      ['by a value', { property: '$referrerDomain', value: 't.co' }, {}, 't.co accounts for 110 of the 120 more.'],
      ["in the server's words", { text: 'It may explain the rise.' }, {}, 'It may explain the rise.'],
      ['with releases picked', { text: 'It may.' }, { categories: [Category.RELEASE] }, 'It may.'],
    ])('say how such a note may explain it, and come first: %s', async (_name, guess, prefs, sentence) => {
      const releases = [version('18T20:00', { annotationId: 'n9' })]
      const chart = { ...CHART, prefs: { ...CHART.prefs, ...prefs } }
      await showAround(releases, [near('n0', '18T01:00')], [{ annotationId: 'n9', ...guess }], { chart })
      expect(lines()).toEqual(starting('New version of shop.example.com', 'Note n0'))
      expect(lines()[0]).toContain(sentence)
    })

    it.each<[string, Partial<NotesPrefs>, boolean]>([
      ['notes turned off', { on: false }, false],
      ['another category picked', { categories: [Category.INCIDENT] }, false],
      ["people's notes picked", { origins: [Origin.PERSON] }, false],
      ['releases picked', { categories: [Category.RELEASE] }, true],
      ["pug's notes picked", { origins: [Origin.BURST] }, true],
    ])('are there or not as notes about them would be, with %s', async (_name, prefs, shown) => {
      // One has no note, and the chart doesn't have the other's.
      answer({ more: { releases: [version('18T01:00', { hostname: 'app.example.com' }), NOTED], nearby: [LISTED] } })
      show({ chart: { ...CHART, prefs: { ...CHART.prefs, ...prefs } } })
      await says('More than usual: 210 visitors.')
      expect(within(panel()).queryAllByText('Around that time')).toHaveLength(shown ? 1 : 0)
      expect(lines()).toEqual(shown ? starting('New version of app', 'New version of shop') : [])
    })
  })
})

describe('a chart of several events', () => {
  const two = counting(['page_view', UNIQUE_USERS], ['signup', TOTAL])
  const choices = () =>
    within(within(panel()).getByRole('list'))
      .getAllByRole('button')
      .map(({ textContent }) => textContent)

  it('asks which one first, and goes back to that', async () => {
    answer({ kind: 'signup', aggregation: TOTAL, count: 9 })
    show({ chart: { ...CHART, chartQuery: two } })
    await says('Which one?')
    await settle()
    expect(choices()).toEqual(['page_view', 'signup'])
    expect(findings.explain).not.toHaveBeenCalled()

    press('signup')
    await says('Fewer than usual: 9 events.')
    expect(asked().spec?.events).toEqual([two.events[1]])
    expect(within(panel()).getByText('signup')).toBeTruthy()
    const row = within(panel()).getByRole('link', { name: 't.co' })
    expect(opened(row).eventFilters.map(({ kind }) => kind)).toEqual(['signup'])

    press('Back to 2 events')
    await says('Which one?')
    expect(findings.explain).toHaveBeenCalledOnce()
  })

  it('asks again about another day', async () => {
    answer({ kind: 'signup', aggregation: TOTAL, count: 9 })
    const { redraw } = show({ chart: { ...CHART, chartQuery: two } })
    await says('Which one?')
    press('signup')
    await says('Fewer than usual: 9 events.')
    redraw({ span: day(17) })
    await says('Which one?')
  })

  it("names two of a kind as the chart does, and leaves out what can't be explained", async () => {
    const chartQuery = counting(['page_view', TOTAL], ['refund', SUM], ['page_view', UNIQUE_USERS])
    show({ chart: { ...CHART, chartQuery } })
    await says('Which one?')
    expect(choices()).toEqual(['page_view', 'page_view (2)'])
  })

  it('names any event as the chart does', async () => {
    show({ chart: { ...CHART, chartQuery: counting(['signup', TOTAL], ['', TOTAL]) } })
    await says('Which one?')
    expect(choices()).toEqual(['signup', 'Any event'])
  })
})

describe('saving the answer as a note', () => {
  const button = () => within(panel()).queryByRole('button', { name: 'Save as note' })

  it('hands on a note over the time it is about', async () => {
    const onSaveNote = vi.fn()
    answer()
    show({ onSaveNote })
    await says('More than usual: 210 visitors.')
    press('Save as note')
    expect(onSaveNote).toHaveBeenCalledOnce()
    expect(onSaveNote.mock.calls[0][0]).toMatchObject({ ...day(18), chartQuery: CHART.chartQuery })
    expect(onSaveNote.mock.calls[0][0].text).toMatch(/^\nMore visitors than usual: 210\n/)
  })

  it.each<[string, () => unknown, string]>([
    ['nothing is unusual', () => answer({ count: 93, usual: true }), 'Within the usual range: 93 visitors.'],
    [
      'there is nothing to compare with',
      () => answer({ weeks: [leftOut.noDataYet, leftOut.noDataYet] }),
      'Nothing to compare with: 210 visitors.',
    ],
    [
      'there is no answer',
      () => findings.explain.mockRejectedValue(refusedBecause('FINDING_TOO_LARGE', Code.ResourceExhausted)),
      'Too many events to compare here. Pick a shorter span.',
    ],
  ])('is not offered where %s, nor before', async (_name, given, said) => {
    given()
    show({ onSaveNote: vi.fn() })
    expect(button()).toBeNull()
    await says(said)
    expect(button()).toBeNull()
  })
})

describe('no answer', () => {
  const COULD_NOT = 'Couldn’t compare it with earlier weeks.'
  const refuse = (code: Code, message: string) =>
    findings.explain.mockRejectedValueOnce(new ConnectError(message, code))
  // The server has one code for all of its limits.
  const stopAt = (limit: string) =>
    findings.explain.mockRejectedValueOnce(refusedBecause(limit, Code.ResourceExhausted))
  const retry = () => within(panel()).queryByRole('button', { name: 'Try again' })

  it("has the server's own words for a refusal, which asking again won't change", async () => {
    refuse(Code.InvalidArgument, "That span hasn't run for a minute yet. Pick an earlier one.")
    show()
    await says("That span hasn't run for a minute yet. Pick an earlier one.")
    expect(retry()).toBeNull()
    expect(within(panel()).queryByRole('table')).toBeNull()
  })

  it.each(['FINDING_TOO_LARGE', 'QUERY_TOO_SLOW', 'QUERY_TOO_MUCH_MEMORY'])(
    'asks for a shorter span where this one is too much (%s)',
    async limit => {
      stopAt(limit)
      show()
      await says('Too many events to compare here. Pick a shorter span.')
      expect(retry()).toBeNull()
    },
  )

  const kind = 'page_view'
  const filters = [{ property: '$country', values: ['IN'] }]
  it.each([
    ['the chart', { event: { kind }, filterGroups: [{ filters }] }],
    ['its event', { event: { kind, filters }, filterGroups: [] }],
  ])('has the filters of %s to go without, which have the server read every event', async (_name, filtered) => {
    const { event, filterGroups } = filtered
    stopAt('FINDING_TOO_LARGE')
    const events = [{ event, aggregation: UNIQUE_USERS }]
    const chartQuery = create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events, filterGroups })
    show({ chart: { ...CHART, chartQuery } })
    await says('Too many events to compare here. Pick a shorter span, or remove the filters to compare every event.')
  })

  it.each([
    ['has no such thing', Code.Unimplemented, 'HTTP 404'],
    ["doesn't know visitors", Code.InvalidArgument, 'validation error: spec: Findings explain event counts for now.'],
  ])('says that a server needs an update when it %s', async (_name, code, message) => {
    refuse(code, message)
    show()
    await says('This needs a newer Pug server.')
    expect(retry()).toBeNull()
  })

  it.each([
    ['a failure', () => refuse(Code.Internal, 'internal error'), COULD_NOT],
    ['an empty answer', () => findings.explain.mockResolvedValueOnce(create(ExplainResponseSchema)), COULD_NOT],
    ['no turn', () => stopAt('TOO_MANY_QUERIES'), 'This project has too many queries running. Try again in a moment.'],
    ['no time', () => stopAt('QUERY_OUT_OF_TIME'), "This query didn't finish in time. Try again in a moment."],
  ])('can be asked for again after %s', async (_name, fail, message) => {
    fail()
    show()
    await says(message)
    expect(within(panel()).queryByRole('table')).toBeNull()

    const land = answerLater()
    press('Try again')
    await waitFor(() => expect(findings.explain).toHaveBeenCalledTimes(2))
    expect([summary(), waiting(), retry()]).toEqual([[], 3, null])
    await land()
    await says('More than usual: 210 visitors.')
    expect(retry()).toBeNull()
  })
})

describe('the popup', () => {
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const noteButton = () => screen.getByRole('button', { name: 'Elsewhere' })

  it('gives the focus back when the keyboard closes it', async () => {
    answer()
    show({ returnFocus: noteButton })
    await waitFor(() => expect(document.activeElement).toBe(panel()))
    fireEvent.keyDown(panel(), { key: 'Escape' })
    await closed()
    await waitFor(() => expect(document.activeElement).toBe(noteButton()))
  })

  it('leaves the focus where it is when the mouse does', async () => {
    answer()
    show({ returnFocus: noteButton })
    await waitFor(() => expect(document.activeElement).toBe(panel()))
    const close = within(panel()).getByRole('button', { name: 'Close' })
    fireEvent.pointerDown(close, { pointerType: 'mouse' })
    fireEvent(close, new PointerEvent('click', { bubbles: true, detail: 1, pointerType: 'mouse' }))
    await closed()
    await settle()
    expect(document.activeElement).not.toBe(noteButton())
  })

  it('has what it showed until it has faded out', async () => {
    answer()
    show()
    await says('More than usual: 210 visitors.')
    keepFading()
    press('Close')
    await settle()
    expect(rows()).toEqual(TOP_ROWS)
  })

  // In the other one it would ask again.
  it('keeps the shape it opened in', async () => {
    const { happyDOM, innerWidth } = window as unknown as HappyDOMWindow
    const resize = (to: number) => act(async () => happyDOM.setInnerWidth(to))
    onTestFinished(() => resize(innerWidth))
    answer()
    show()
    await says('More than usual: 210 visitors.')
    await resize(400)
    await settle()
    expect([panel().getAttribute('data-slot'), rows()]).toEqual([null, TOP_ROWS])
    expect(findings.explain).toHaveBeenCalledOnce()
  })

  it('has one button that closes it on a phone', async () => {
    vi.stubGlobal('innerWidth', 400)
    answer()
    show()
    await says('More than usual: 210 visitors.')
    expect(within(panel()).getAllByRole('button', { name: 'Close' })).toHaveLength(1)
  })

  // It is portaled out of <main>, which carries the app's own marker.
  it.each([
    ['a popover', 1200],
    ['a sheet on a phone', 400],
  ])('keeps what it says out of our analytics, as %s', async (_name, width) => {
    vi.stubGlobal('innerWidth', width)
    answer()
    show()
    await says('More than usual: 210 visitors.')
    expect(rows()).toEqual(TOP_ROWS)
    expect(panel().getAttribute('data-slot')).toBe(width === 400 ? 'sheet-content' : null)
    expect(panel().closest('[data-pug-no-capture]')).not.toBeNull()
  })

  it('leaves what customers wrote as it is when a browser translates the page', async () => {
    const nearby = [{ annotationId: 'n0', title: 'Launch', startTime: timestampFromDate(day(18).start) }]
    const releases = [{ hostname: 'shop.example.com', latestTime: timestampFromDate(day(18).start) }]
    const hypotheses = [{ annotationId: 'n0', property: '$referrerDomain', value: 't.co' }]
    answer({ more: { nearby, hypotheses, releases } })
    show()
    await screen.findByText('Around that time')
    const kept = (text: string) =>
      within(panel())
        .getAllByText(text)
        .map(each => each.closest('[translate="no"]') !== null)
    // In its row, and in how the note may explain the change.
    expect(kept('t.co')).toEqual([true, true])
    expect(['/', 'macOS', 'Launch', 'No referrer'].map(kept)).toEqual([[true], [true], [true], [false]])
    expect(['shop.example.com', 'New version of'].map(kept)).toEqual([[true], [false]])
  })
})
