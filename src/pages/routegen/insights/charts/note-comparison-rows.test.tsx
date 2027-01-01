import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Annotation,
  ComparedWindowSchema,
  type CompareResponse,
  CompareResponseSchema,
  type ComparisonSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { InsightQuerySpecSchema, InsightType, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { rpc } from '@/test/annotations-rpc'
import { burstNote, personNote, rangeNote } from '@/test/note-charts'
import { NoteComparisonRows } from './note-comparison-rows'
import { DAY_MS, HOUR_MS } from './note-ranges'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

const at = (month: number, day: number, hour = 0) => new Date(Date.UTC(2026, month - 1, day, hour))
const NOW = at(6, 20, 12)
const trendsOf = (...kinds: string[]) =>
  create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events: kinds.map(kind => ({ event: { kind } })) })
const SIGN_UPS = trendsOf('sign_up')
const BOUNCES = create(InsightQuerySpecSchema, {
  insightType: InsightType.TRENDS,
  session: { metric: SessionMetric.BOUNCE_RATE },
})
const LAUNCHED = at(6, 10, 15)
const LAUNCH = personNote('New pricing page is live', LAUNCHED.toISOString(), { etag: 'a' })
const NEWSLETTER = personNote('Newsletter sent', at(6, 12, 9).toISOString())
const RELEASE = personNote('iOS 2.4.0', at(6, 14, 9).toISOString())

const windowOf = (from: Date, ms: number, value: number) =>
  create(ComparedWindowSchema, {
    timeRange: { from: timestampFromDate(from), to: timestampFromDate(new Date(from.getTime() + ms)) },
    value,
  })
const answerOf = (fields: MessageInitShape<typeof ComparisonSchema> = {}, length = 7 * DAY_MS, from = LAUNCHED) =>
  create(CompareResponseSchema, {
    comparison: {
      after: windowOf(from, length, 51),
      earlier: [38, 47, 33, 40].map((count, i) =>
        windowOf(new Date(from.getTime() - 7 * (i + 1) * DAY_MS), length, count),
      ),
      usual: true,
      ...fields,
    },
  })
const NOTHING = create(CompareResponseSchema)
const FAIR = rangeNote('Local fair', at(6, 10).toISOString(), at(6, 11).toISOString())

type Props = ComponentProps<typeof NoteComparisonRows>
const EVERY_NOTE = { on: true, categories: [], origins: [] }
const rowsOf = (props: Partial<Props> = {}) => (
  <NoteComparisonRows
    note={LAUNCH}
    chart={SIGN_UPS}
    prefs={EVERY_NOTE}
    timeZone="UTC"
    now={NOW}
    onExplain={() => {}}
    {...props}
  />
)
const show = (props?: Partial<Props>) => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'project-1' }))
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
  const { rerender, container } = render(rowsOf(props), { wrapper })
  return { container, change: (changed: Partial<Props>) => rerender(rowsOf(changed)) }
}

const held = () => {
  let land: (answer: CompareResponse) => void = () => {}
  rpc.compare.mockReturnValueOnce(
    new Promise<CompareResponse>(resolve => {
      land = resolve
    }),
  )
  return (answer: CompareResponse) => act(async () => land(answer))
}
const table = () => {
  const [labels, values] = ['term', 'definition'].map(role => screen.queryAllByRole(role).map(each => each.textContent))
  return labels.map((label, i) => [label, values[i]])
}
const answered = () => screen.findByText(/^Nothing unusual/)

beforeEach(() => {
  // A date of another year than now's would say which.
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  rpc.compare.mockReset().mockResolvedValue(answerOf())
})
afterEach(() => void vi.useRealTimers())

describe('NoteComparisonRows', () => {
  it('sets what the chart had after a note beside the week before', async () => {
    show()
    await answered()
    expect(rpc.compare.mock.calls.map(([request, { headers }]) => [request, headers])).toEqual([
      [{ id: LAUNCH.id, chartQuery: SIGN_UPS }, { 'x-project-id': 'project-1' }],
    ])
    expect(screen.getByRole('heading').textContent).toBe('sign_up')
    expect(table()).toEqual([
      ['7 days after', '51'],
      ['7 days before', '38'],
    ])
    expect(screen.getByText('Nothing unusual: the 4 weeks before had 33 to 47.')).not.toBeNull()
    expect(screen.queryByText(/Also in these days/)).toBeNull()
  })

  it("goes by the page's own name for a figure, and prints it in its unit", async () => {
    rpc.compare.mockResolvedValue(answerOf({ usual: undefined }))
    show({ chart: BOUNCES, figure: { name: 'Bounces' } })
    await waitFor(() =>
      expect(table()).toEqual([
        ['7 days after', '51.0%'],
        ['7 days before', '38.0%'],
      ]),
    )
    expect(screen.getByRole('heading').textContent).toBe('Bounces')
  })

  it('says that the days after a note from yesterday are still going on', async () => {
    const from = new Date(NOW.getTime() - 37 * HOUR_MS)
    rpc.compare.mockResolvedValue(answerOf({}, 37 * HOUR_MS, from))
    show({ note: personNote('Launch', from.toISOString()), figure: { name: 'Visitors' } })
    await answered()
    expect(screen.getByRole('heading').textContent).toBe('Visitors so far')
    expect(table()[0]).toEqual(['1 day 13 hours after', '51'])
  })

  it('goes by the chart a note was written on where it is opened on none', async () => {
    const written = trendsOf('purchase')
    show({ note: personNote('Launch', LAUNCHED.toISOString(), { chartQuery: written }), chart: undefined })
    await answered()
    expect(rpc.compare.mock.calls[0][0].chartQuery).toEqual(written)
  })

  it.each<[string, Partial<Props>]>([
    ['a chart of two events', { chart: trendsOf('sign_up', 'purchase') }],
    ['a note without a chart, opened on none', { chart: undefined }],
    ['a note from an hour ago', { note: personNote('Launch', at(6, 20, 11).toISOString()) }],
    ["one of pug's own that has no before and after", { note: burstNote('Bots', LAUNCHED.toISOString()) }],
  ])('asks nothing about %s', async (_name, props) => {
    const { container } = show(props)
    await act(async () => {})
    expect(rpc.compare).not.toHaveBeenCalled()
    expect(container.innerHTML).toBe('')
  })

  it('names the figure at once, holds room for the rest, and gives it back when there is nothing to say', async () => {
    const land = held()
    const { container } = show()
    expect(screen.getByRole('heading').textContent).toBe('sign_up')
    expect(container.querySelector('[aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull()
    await waitFor(() => expect(rpc.compare).toHaveBeenCalled())
    await land(NOTHING)
    expect(container.innerHTML).toBe('')
  })

  it.each<[string, Partial<Props>, number]>([
    ['a count, which ends with a sentence', {}, 4],
    ['a count over one day, whose sentence is shorter', { note: FAIR }, 3],
    ['a rate, which is two rows', { chart: BOUNCES }, 2],
    ['a rate over one day', { chart: BOUNCES, note: FAIR }, 2],
  ])('holds as many lines as the answer for %s', (_name, props, lines) => {
    held()
    const { container } = show(props)
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(lines)
  })

  it.each([
    ['an ordinary day', { usual: true, usualLow: 40, usualHigh: 60 }, 'Nothing unusual. Usually 40 to 60.', 0],
    ['an unusual one', { usual: false, usualLow: 20, usualHigh: 45 }, 'More than usual. Usually 20 to 45.', 1],
  ])('says from where to where %s would be usual', async (_name, fields, says, buttons) => {
    rpc.compare.mockResolvedValue(answerOf(fields, DAY_MS, at(6, 10)))
    show({ note: FAIR })
    expect(await screen.findByText(says)).not.toBeNull()
    expect(screen.queryAllByRole('button', { name: 'Why did this move?' })).toHaveLength(buttons)
  })

  it('says when it failed, and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.compare.mockRejectedValueOnce(new ConnectError('Failed to fetch', Code.Unavailable))
    const { container } = show()
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByText('Couldn’t compare it with earlier weeks.')).not.toBeNull()
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull()
    fireEvent.click(again)
    await answered()
    expect(rpc.compare).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['from before it could compare', Code.Unimplemented],
    ['that has lost the note', Code.NotFound],
  ])('shows nothing for a server %s', async (_name, code) => {
    rpc.compare.mockRejectedValue(new ConnectError('no', code))
    const { container } = show()
    await waitFor(() => expect(container.innerHTML).toBe(''))
    expect(rpc.compare).toHaveBeenCalledTimes(1)
  })

  it('asks again about a note that moved, and shows no answer to the old one', async () => {
    const { change } = show()
    await answered()
    const land = held()
    change({ note: personNote('New pricing page is live', at(6, 9, 15).toISOString(), { etag: 'b' }) })
    expect(table()).toEqual([])
    await waitFor(() => expect(rpc.compare).toHaveBeenCalledTimes(2))
    await land(answerOf({ after: windowOf(LAUNCHED, 7 * DAY_MS, 60) }))
    expect(table()[0]).toEqual(['7 days after', '60'])
  })

  it('asks about a note that was ongoing once it is over', async () => {
    const from = at(6, 18)
    rpc.compare.mockResolvedValue(answerOf({}, NOW.getTime() - from.getTime(), from))
    const sale = (fields: Parameters<typeof personNote>[2]) => personNote('Sale', from.toISOString(), fields)
    const { change, container } = show({ note: sale({ ongoing: true }) })
    await act(async () => {})
    expect(container.innerHTML).toBe('')
    change({ note: sale({ endTime: timestampFromDate(NOW), etag: 'b' }) })
    await answered()
    expect(table()[0][0]).toBe('While it ran')
  })

  describe('the other notes in those days', () => {
    const others = async (...annotations: Annotation[]) => {
      rpc.compare.mockResolvedValue(answerOf({ annotations }))
      const { container } = show()
      return (await within(container).findByText(/^Also in these days/)).textContent
    }

    it('are named with their day', async () => {
      expect(await others(NEWSLETTER)).toBe('Also in these days: Newsletter sent (Jun 12).')
      expect(screen.getByText(/Newsletter sent/, { selector: '[translate="no"]' })).not.toBeNull()
    })

    it('are two at most, and counted past that', async () => {
      const more = ['A', 'B', 'C'].map(text => personNote(text, at(6, 15).toISOString()))
      expect(await others(NEWSLETTER, RELEASE)).toBe(
        'Also in these days: Newsletter sent (Jun 12) and iOS 2.4.0 (Jun 14).',
      )
      expect(await others(NEWSLETTER, RELEASE, ...more)).toBe(
        'Also in these days: Newsletter sent (Jun 12), iOS 2.4.0 (Jun 14), and 3 more.',
      )
    })
  })
})
