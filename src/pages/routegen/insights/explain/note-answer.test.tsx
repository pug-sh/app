import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import {
  type Annotation,
  ComparedWindowSchema,
  CompareResponseSchema,
  type ComparisonSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { type ExplainRequest, ExplainResponseSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { annotationsRevisionAtom } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom, type NotesPrefs } from '@/data/notes-prefs.atoms'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { toProtoTimeRange } from '@/lib/timestamp'
import NotesPage from '@/pages/routegen/notes/index.page'
import { rpc } from '@/test/annotations-rpc'
import { type FindingParts, findingOf, findings, leftOut } from '@/test/findings-rpc'
import {
  lineChart,
  may,
  openNotes,
  personNote,
  RISING,
  renderPage,
  serveNotes,
  settle,
  trendsOf,
  withNotes,
} from '@/test/note-charts'
import { siteReleaseNote } from '@/test/pug-notes'
import { refusedBecause } from '@/test/rpc-errors'
import { DAY_MS } from '../charts/note-ranges'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  const { findings } = await import('@/test/findings-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc), findingsRPCAtom: atom(findings) }
})

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const WHY = 'Why did this move?'
const BACK = 'Back to the note'
const SIGN_UPS = trendsOf('signup')
const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z', { etag: '1' })
const SALE = personNote('Sale', '2026-05-03T10:00:00Z', { etag: '1' })
// Close enough in time to the launch to share a marker.
const FIX = personNote('Fix', '2026-05-02T09:30:00Z', { etag: '1' })
// The days after the launch, and what the same ones of the four weeks before had.
const DAYS = { from: new Date('2026-05-02T09:00:00Z'), to: new Date('2026-05-09T09:00:00Z') }
const WEEKS = [420, 431, 409, 420]

const windowOf = (value: number, weeksBack = 0) => {
  const [from, to] = [DAYS.from, DAYS.to].map(time => new Date(time.getTime() - weeksBack * 7 * DAY_MS))
  return create(ComparedWindowSchema, { timeRange: toProtoTimeRange({ from, to }), value })
}
// The numbers under the note, which are more than usual unless fields say otherwise.
const compared = (fields?: MessageInitShape<typeof ComparisonSchema>) =>
  create(CompareResponseSchema, {
    comparison: {
      after: windowOf(460),
      earlier: WEEKS.map((count, i) => windowOf(count, i + 1)),
      usual: false,
      ...fields,
    },
  })
const responseOf = (parts?: Partial<FindingParts>) => {
  const finding = findingOf({
    ...DAYS,
    granularity: Granularity.DAY,
    timeZone: 'UTC',
    kind: 'signup',
    aggregation: AggregationType.TOTAL,
    count: 460,
    weeks: WEEKS,
    dimensions: { $referrerDomain: { 't.co': [40, 10] } },
    lead: ['$referrerDomain', 't.co', 40, 10],
    ...parts,
  })
  return create(ExplainResponseSchema, { finding })
}
const answer = (parts?: Partial<FindingParts>) => findings.explain.mockResolvedValue(responseOf(parts))

const sessions = (metric: SessionMetric) =>
  create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, session: { metric } })

interface Opened {
  role?: OrgRole
  notes?: Annotation[]
  chartQuery?: InsightQuerySpec
  numbers?: MessageInitShape<typeof ComparisonSchema>
  marker?: RegExp
}
// Opens a note on a chart of sign-ups.
const open = async ({
  role = OrgRole.VIEWER,
  notes = [LAUNCH, SALE],
  chartQuery = SIGN_UPS,
  numbers,
  marker = /^Launch/,
}: Opened = {}) => {
  serveNotes(notes)
  rpc.compare.mockResolvedValue(compared(numbers))
  const chart = withNotes(lineChart(RISING), may(1, 4), { chartQuery })
  const view = await renderPage(role, undefined, chart)
  await openNotes(marker)
  return view
}

// Opens the launch on the Notes page, which has no chart.
const openOnNotesPage = async (prefs: Partial<NotesPrefs> = {}) => {
  serveNotes([personNote('Launch', '2026-05-02T09:00:00Z', { chartQuery: SIGN_UPS }), SALE])
  rpc.compare.mockResolvedValue(compared())
  window.history.replaceState(null, '', '/p/p1/notes')
  const { store } = await renderPage(OrgRole.VIEWER, undefined, <NotesPage />)
  act(() => store.set(activeNotesPrefsAtom, prefs))
  await openNotes(/^Launch/)
}

const drawer = () => screen.getByRole('dialog')
const button = (name: string | RegExp) => within(drawer()).queryByRole('button', { name })
const press = (name: string | RegExp) => fireEvent.click(within(drawer()).getByRole('button', { name }))
const ask = async () => fireEvent.click(await within(drawer()).findByRole('button', { name: WHY }))
const answered = () => within(drawer()).findByText('More than usual: 460 events.')
// What the drawer has in place of the note.
const shown = () => within(within(drawer()).getByRole('button', { name: BACK }).parentElement as HTMLElement)
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: new Date('2026-05-20T12:00:00Z'), toFake: ['Date'] })
  answer()
  return () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  }
})

describe("the button under a note's numbers", () => {
  it.each([
    ['more', 460],
    ['fewer', 100],
  ])('is there for %s than usual', async (_name, count) => {
    await open({ numbers: { after: windowOf(count) } })
    expect(await within(drawer()).findByRole('button', { name: WHY })).toBeTruthy()
  })

  const noWeeks = WEEKS.map((_, i) => ({ ...windowOf(0, i + 1), exclusion: leftOut.noDataYet.why }))
  it.each<[string, Opened, RegExp]>([
    ['nothing unusual', { numbers: { usual: true } }, /^Nothing unusual/],
    ['nothing to compare with', { numbers: { usual: undefined, earlier: noWeeks } }, /^Nothing to compare with/],
    ['a rate', { chartQuery: sessions(SessionMetric.BOUNCE_RATE), numbers: { usual: undefined } }, /^7 days after$/],
    ['sessions, which are no event', { chartQuery: sessions(SessionMetric.SESSIONS) }, /^More than usual/],
  ])('is not there for %s', async (_name, opened, says) => {
    await open(opened)
    await within(drawer()).findByText(says)
    expect(button(WHY)).toBeNull()
  })
})

describe('the answer about the days after a note', () => {
  it('takes the place of the note, and is about its chart', async () => {
    await open()
    await ask()
    await answered()

    const request: ExplainRequest = findings.explain.mock.calls[0][0]
    expect(findings.explain).toHaveBeenCalledOnce()
    expect([request.annotationId, request.timeRange]).toEqual([LAUNCH.id, undefined])
    expect(request.spec?.events).toEqual(SIGN_UPS.events)

    expect(shown().getByRole('heading', { name: 'May 2, 09:00 to May 9, 09:00' })).toBeTruthy()
    expect(shown().getByText('signup').getAttribute('translate')).toBe('no')
    expect(shown().getByText('The 4 weeks before had 420 on average.')).toBeTruthy()
    expect(shown().getByRole('row', { name: /^t\.co/ }).textContent).toBe('t.co4010')
    expect([button(WHY), button('Copy link')]).toEqual([null, null])
  })

  it('is no note of its own to save, since there is one on those days', async () => {
    await open({ role: OrgRole.MEMBER })
    await ask()
    await answered()
    expect(button('Save as note')).toBeNull()
  })

  it('goes back to the note as it was', async () => {
    await open()
    await ask()
    await answered()
    press(BACK)

    // With the numbers it had, which nothing asks for again.
    expect(button(WHY)).not.toBeNull()
    expect(screen.queryByText('More than usual: 460 events.')).toBeNull()
    await settle()
    expect(rpc.compare).toHaveBeenCalledOnce()
  })

  // What is pressed is hidden or goes, and a browser would leave the keyboard nowhere.
  it.each([
    ['a popup', 1200],
    ["a phone's sheet", 400],
  ])("keeps the note's name and the keyboard, in %s", async (_name, innerWidth) => {
    vi.stubGlobal('innerWidth', innerWidth)
    await open()
    const popup = drawer()
    await within(popup).findByRole('button', { name: WHY })

    for (const name of [WHY, BACK]) {
      const pressed = within(popup).getByRole('button', { name })
      pressed.focus()
      fireEvent.click(pressed)
      expect(screen.getByRole('dialog', { name: 'Launch' })).toBe(popup)
      expect(document.activeElement).toBe(popup)
    }
  })

  it.each<[string, Annotation[], string]>([
    ['changed', [personNote('Launch day', '2026-05-02T09:10:00Z', { id: LAUNCH.id, etag: '2' })], 'Launch day'],
    ['deleted', [], 'Fix'],
  ])('gives way to a note once this one is %s', async (_name, left, name) => {
    const { store } = await open({ notes: [LAUNCH, FIX], marker: /^2 notes/ })
    press(/Launch/)
    await ask()
    await answered()

    serveNotes([...left, FIX])
    act(() => store.set(annotationsRevisionAtom, n => n + 1))

    expect(await screen.findByRole('dialog', { name })).toBeTruthy()
    expect(button(BACK)).toBeNull()
  })

  it('closes on Escape, and its marker opens the note again', async () => {
    await open()
    await ask()
    await answered()
    fireEvent.keyDown(drawer(), { key: 'Escape' })
    await closed()

    await openNotes(/^Launch/)
    expect(button(BACK)).toBeNull()
    expect(await within(drawer()).findByRole('button', { name: WHY })).toBeTruthy()
  })

  it('counts a press with where it was', async () => {
    await open()
    await ask()
    await answered()
    const counted = vi.mocked(trackFeature).mock.calls.filter(([{ featureId }]) => featureId === 'chart.explain')
    expect(counted).toEqual([[{ featureId: 'chart.explain', featureName: WHY }, { openedFrom: 'note' }]])
  })

  // The chart here ends before the note's days do.
  it.each<[string, () => Promise<unknown>]>([
    ['on a chart', () => open()],
    ['on the Notes page', () => openOnNotesPage()],
  ])('has a value open Insights with the week before those days too, %s', async (_name, openNote) => {
    await openNote()
    await ask()
    const row = await within(drawer()).findByRole<HTMLAnchorElement>('link', { name: 't.co' })

    const { eventFilters, breakdowns, granularity, timeRange } = readFilterQueryParams(row.search)
    expect([eventFilters.map(({ kind }) => kind), breakdowns]).toEqual([['signup'], ['$referrerDomain']])
    expect(granularity).toBe(Granularity.DAY)
    expect(timeRange).toEqual({ from: new Date('2026-04-25T00:00:00Z'), to: new Date('2026-05-09T23:59:59.999Z') })
  })

  // In the first week after a note the server goes by the days so far, which are more by the time it is asked why.
  it('goes by its own days, which can be more than the numbers under the note had', async () => {
    let land = (_: unknown) => {}
    findings.explain.mockReturnValue(new Promise(resolve => (land = resolve)))
    const threeDays = toProtoTimeRange({ from: DAYS.from, to: new Date('2026-05-05T09:00:00Z') })
    await open({ numbers: { after: { timeRange: threeDays, value: 460 } } })
    await ask()
    expect(shown().getByRole('heading', { name: 'May 2, 09:00 to May 5, 09:00' })).toBeTruthy()

    await act(async () => land(responseOf({ to: new Date('2026-05-06T09:00:00Z') })))
    expect(shown().getByRole('heading', { name: 'May 2, 09:00 to May 6, 09:00' })).toBeTruthy()
    const { search } = shown().getByRole<HTMLAnchorElement>('link', { name: 't.co' })
    expect(readFilterQueryParams(search).timeRange?.to).toEqual(new Date('2026-05-06T23:59:59.999Z'))
  })

  const filters = [{ property: '$country', values: ['IN'] }]
  const filtered = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'signup' } }],
    filterGroups: [{ filters }],
  })
  // The days are the server's pick, so nobody can make them fewer.
  it.each([
    ['there is too much', refusedBecause('FINDING_TOO_LARGE', Code.ResourceExhausted), SIGN_UPS, ''],
    [
      'there is too much behind its filters',
      refusedBecause('FINDING_TOO_LARGE', Code.ResourceExhausted),
      filtered,
      ' Remove the filters to compare every event.',
    ],
  ])('says so where %s', async (_name, refusal, chartQuery, hint) => {
    findings.explain.mockRejectedValue(refusal)
    await open({ chartQuery })
    await ask()
    expect(await within(drawer()).findByText(`Too many events to compare here.${hint}`)).toBeTruthy()
  })

  it('says that the note was deleted, and has nothing to try again', async () => {
    findings.explain.mockRejectedValue(refusedBecause('ANNOTATION_NOT_FOUND', Code.NotFound))
    await open()
    await ask()
    expect(await within(drawer()).findByText('This note was deleted.')).toBeTruthy()
    expect(button('Try again')).toBeNull()
  })
})

describe('the notes near the days after one', () => {
  const near = ({ id, text, startTime }: Annotation) => ({ annotationId: id, title: text, startTime })
  const nearby = [near(LAUNCH), near(SALE)]
  const listed = () => ['Launch', 'Sale'].filter(title => button(new RegExp(title)))

  it('are the others alone, which one opens in its place', async () => {
    answer({ more: { nearby } })
    await open()
    await ask()
    await answered()
    expect(listed()).toEqual(['Sale'])

    press(/Sale/)
    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
    expect(button(BACK)).toBeNull()
  })

  // Without it another one alone would look like the explanation.
  it('are with the note itself where that may explain the change, which goes back to it', async () => {
    answer({
      more: { nearby, hypotheses: [{ annotationId: LAUNCH.id, property: '$referrerDomain', value: 't.co' }] },
    })
    await open({ notes: [LAUNCH, FIX, SALE], marker: /^2 notes/ })
    press(/Launch/)
    await ask()
    await answered()
    expect(listed()).toEqual(['Launch', 'Sale'])

    press(/Launch/)
    expect(button(WHY)).not.toBeNull()
    // It is still one of its marker's.
    expect(button('Back to 2 notes')).not.toBeNull()
    await settle()
    expect(rpc.compare).toHaveBeenCalledOnce()
  })

  // Past the notes that a finding lists, only the version says which note is about it.
  it("are without the version that the note is about, and with another site's", async () => {
    const version = siteReleaseNote('shop.example.com', 1, { start: '2026-05-02T08:45:00Z' })
    const latestTime = version.endTime
    const releases = [
      { hostname: 'shop.example.com', latestTime, annotationId: version.id },
      { hostname: 'app.example.com', latestTime },
    ]
    answer({ more: { releases } })
    await open({ notes: [version], marker: /^New version of shop/ })
    await ask()
    await answered()
    expect(shown().getByRole('listitem').textContent).toMatch(/^New version of app\.example\.com/)
  })

  // Opens a note by its link, which does so whatever the person's charts leave out.
  const LINKED = { ...LAUNCH, id: 'a'.repeat(20) }
  const askByLink = async (prefs: Partial<NotesPrefs> = {}) => {
    window.history.replaceState(null, '', `/p/p1/overview?gr=2&note=${LINKED.id}`)
    serveNotes([LINKED, SALE])
    rpc.compare.mockResolvedValue(compared())
    const chart = withNotes(lineChart(RISING), may(1, 4), { chartQuery: SIGN_UPS })
    const { store } = await renderPage(OrgRole.VIEWER, undefined, chart)
    act(() => store.set(activeNotesPrefsAtom, prefs))
    await screen.findByRole('dialog', { name: 'Launch' })
    await ask()
    await answered()
  }

  it("take the first note's link out of the page's URL when one opens", async () => {
    answer({ more: { nearby } })
    await askByLink()
    expect(window.location.search).toContain(LINKED.id)

    press(/Sale/)
    expect(window.location.search).toBe('?gr=2')
  })

  it('are the note itself alone, where the charts leave out the others', async () => {
    answer({
      weeks: [leftOut.byNote(90, SALE.id), ...WEEKS.slice(1)],
      more: { nearby: [near(LINKED), near(SALE)], hypotheses: [{ annotationId: LINKED.id, text: 'May explain it.' }] },
    })
    await askByLink({ on: false })
    expect(listed()).toEqual(['Launch'])
    expect(within(drawer()).getByText('May explain it.')).toBeTruthy()
    // Nor does it name one that rules a week out.
    expect(within(drawer()).getByText(/: a note marks it as unusual\.$/)).toBeTruthy()
    expect(drawer().textContent).not.toContain('Sale')
  })

  // Past the notes that a finding lists, it has a sentence alone.
  it('are the note itself in a sentence, where it is not among those listed', async () => {
    answer({
      more: {
        hypotheses: [LINKED, SALE].map(({ id, text }) => ({ annotationId: id, text: `${text} may explain it.` })),
      },
    })
    await askByLink({ on: false })
    expect(within(drawer()).getByText('Launch may explain it.')).toBeTruthy()
    expect(within(drawer()).queryByText('Sale may explain it.')).toBeNull()
  })

  it('are all of them on the Notes page, whatever the charts leave out', async () => {
    answer({ more: { nearby } })
    await openOnNotesPage({ on: false })
    await ask()
    await answered()
    expect(listed()).toEqual(['Sale'])
  })
})
