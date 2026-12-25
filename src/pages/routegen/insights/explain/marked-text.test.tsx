import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { createRef } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { ExplainResponseSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import { AggregationType, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type FindingParts, findingOf, findings, leftOut } from '@/test/findings-rpc'
import { trendsOf } from '@/test/note-charts'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { ExplainPanel } from './explain-panel'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { findings } = await import('@/test/findings-rpc')
  return { ...actual, findingsRPCAtom: atom(findings) }
})

const at = (time: string) => new Date(`2026-11-${time}Z`)
const DAY = { start: at('18T00:00'), end: at('19T00:00') }
const chart = {
  granularity: Granularity.DAY,
  timeZone: 'UTC',
  range: { from: at('12T00:00'), to: at('25T23:59') },
  notes: [],
  prefs: { on: true, categories: [], origins: [] },
}

const near = (id: string, time: string, category = Category.RELEASE) => ({
  annotationId: id,
  title: 'Sale',
  category,
  startTime: timestampFromDate(at(time)),
  beforeWindow: { seconds: 7200n },
})
const answer = (parts: Partial<FindingParts> = {}) => {
  const finding = findingOf({
    from: DAY.start,
    to: DAY.end,
    granularity: Granularity.DAY,
    timeZone: 'UTC',
    kind: 'signup',
    aggregation: AggregationType.TOTAL,
    count: 210,
    weeks: [90, 90, 90, 90],
    dimensions: {
      $referrerDomain: { 'example.com': [110, 10], '': [50, 40] },
      $pathname: { '/pricing': [80, 20] },
      $os: { Linux: [40, 10] },
    },
    lead: ['$referrerDomain', 'example.com', 110, 10],
    ...parts,
  })
  findings.explain.mockResolvedValue(create(ExplainResponseSchema, { finding }))
}
const open = async (...kinds: string[]) => {
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 200 }) }
  render(
    <Provider store={createStore()}>
      <ExplainPanel
        chart={{ ...chart, chartQuery: trendsOf('signup', ...kinds) }}
        span={DAY}
        open
        anchor={anchor}
        popup={createRef()}
        returnFocus={() => undefined}
        onOpenNote={() => {}}
        onClose={() => {}}
      />
    </Provider>,
  )
  await act(async () => {})
}
const says = (text: string) => expect(screen.getByRole('dialog').textContent).toContain(wide(text))
// The values of visitors, which are theirs, and the zone's name.
const unmarked = () => unmarkedTexts().filter(text => !/^(UTC|\/pricing|example\.com|Linux)$/.test(text))

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: at('30T00:00'), toFake: ['Date'] })
  speakTestLanguage()
  return () => vi.useRealTimers()
})

it('marks the text of an answer, with what was around that time', async () => {
  answer({
    more: {
      nearby: [near('n1', '17T22:00'), near('n2', '18T09:00', Category.CAMPAIGN)],
      hypotheses: [
        { annotationId: 'n1', text: 'said by the server' },
        { annotationId: 'n2', property: '$referrerDomain', value: 'example.com', text: 'said by the server' },
      ],
      releases: [{ hostname: 'shop.example.com', latestTime: timestampFromDate(at('18T10:00')) }],
    },
  })
  await open()
  says('More than usual')
  says('Around that time')
  expect(unmarked()).toEqual([])
})

it.each<[string, Partial<FindingParts>, string]>([
  ['nothing unusual', { usual: true }, 'Nothing unusual'],
  ['fewer', { count: 20 }, 'Fewer than usual'],
  ['weeks left out', { weeks: [leftOut.unusual(400), leftOut.byNote(300), 90, 90] }, 'More than usual'],
  ['nothing to compare with', { weeks: [leftOut.noDataYet, leftOut.noDataYet] }, 'Nothing to compare with'],
])('marks the text of an answer with %s', async (_name, parts, said) => {
  answer(parts)
  await open()
  says(said)
  expect(unmarked()).toEqual([])
})

it.each([
  ['cannot be had now', new ConnectError('down', Code.Unavailable)],
  ['is about too many events', refusedBecause('FINDING_TOO_LARGE', Code.ResourceExhausted)],
])('marks the text of an answer that %s', async (_name, refusal) => {
  findings.explain.mockRejectedValue(refusal)
  await open()
  expect(unmarked()).toEqual([])
})

it('marks the text that asks which event is meant', async () => {
  await open('purchase')
  says('Which one?')
  expect(unmarked()).toEqual([])
})
