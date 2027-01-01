import { clone, create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserFlowQuerySchema, UserFlowResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { inBox } from '@/test/lay-out'
import { translatePage } from '@/test/page-translator'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, VISITS } from '@/test/path-answers'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { PathContent, type PathEdits } from './path-content'
import { buildSankeyData, type PathFigures } from './user-flow'

type Answer = Pick<typeof AFTER, 'query' | 'result'>
type Props = { compact?: boolean; edits?: PathEdits; hasSkippers?: boolean; pending?: ReactNode }

const content = ({ query, result }: Answer, props: Props = {}) => {
  const flow = buildSankeyData(result, query)
  return <PathContent flow={flow} path={flow.path as PathFigures} compact={false} timeZone="UTC" {...props} />
}
const draw = (answer: Answer, props?: Props) => render(content(answer, props))
const shown = (didNotArrive: boolean) => ({ didNotArrive, onSideChange: vi.fn() })
const sides = () =>
  screen.getAllByRole('button').map(button => [button.textContent, button.getAttribute('aria-pressed')])

describe('the switch between those who got there and the others', () => {
  it.each([
    [GOT_THERE, false],
    [DID_NOT, true],
  ])('has both numbers, whichever it shows', (answer, didNotArrive) => {
    draw(answer, { edits: shown(didNotArrive) })
    expect(sides()).toEqual([
      ['Got there 360 · 36%', String(!didNotArrive)],
      ["Didn't 640 · 64%", String(didNotArrive)],
    ])
  })

  it('asks for the other side, once', () => {
    const edits = shown(false)
    draw(GOT_THERE, { edits })
    fireEvent.click(screen.getByRole('button', { name: /^Got there/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Didn't/ }))
    expect(edits.onSideChange.mock.calls).toEqual([[true]])
  })

  // The other side can take seconds, and until then the chart is still that of the first.
  it('goes over at once, and fades the chart that is not its own yet', () => {
    const { container } = draw(GOT_THERE, { edits: shown(true) })
    expect(sides()[1][1]).toBe('true')
    expect(container.querySelector('[aria-busy="true"] svg')).toBeTruthy()
  })

  it.each([AFTER, BEFORE, VISITS])('is there between two events alone', answer => {
    draw(answer, { edits: shown(false) })
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})

describe('a tile', () => {
  it.each([
    [GOT_THERE, '36% got there: 360 of 1,000'],
    [DID_NOT, "64% didn't get there: 640 of 1,000"],
  ])('says whose paths it shows, without a switch or a caption', (answer, says) => {
    draw(answer, { compact: true })
    expect(screen.getByText(sentence(says))).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.queryByText(/counts once/)).toBeNull()
  })

  it.each([AFTER, BEFORE, VISITS])('says nothing where everybody is in it', answer => {
    const { container } = draw(answer, { compact: true })
    expect(container.textContent).not.toMatch(/got there|get there|The first steps of/)
  })
})

const ONE_STEP = { ...VISITS, result: { ...VISITS.result, nodes: VISITS.result.nodes.slice(0, 2), links: [] } }

describe('the line under the chart', () => {
  const caption = (answer: Answer) => {
    draw(answer)
    return screen.getByText(/^Each person counts once/).textContent
  }

  it.each([
    [
      'after an event',
      AFTER,
      'Each person counts once, with the first price_list_opened in these dates. Grey: nothing after it in that visit.',
    ],
    [
      'before one',
      BEFORE,
      'Each person counts once, with the first purchase in these dates. Grey: nothing before it in that visit.',
    ],
    [
      'on the way',
      GOT_THERE,
      'Each person counts once, with the first price_list_opened in these dates that led to purchase.',
    ],
    [
      'instead',
      DID_NOT,
      'Each person counts once, with the first price_list_opened in these dates. Grey: nothing after it within 7 days. 107 of them still have time.',
    ],
  ])('says who counts, what is grey and who still has time: %s', (_, answer, says) => {
    expect(caption(answer)).toBe(says)
  })

  // It's the others who still have time.
  it('says nothing of time left below those who got there', () => {
    const result = clone(UserFlowResultSchema, GOT_THERE.result)
    result.pending = 107n
    expect(caption({ ...GOT_THERE, result })).not.toContain('107')
  })

  it("says that people count who skipped the funnel's earlier steps", () => {
    draw(DID_NOT, { hasSkippers: true })
    expect(screen.getByText(/^Each person counts once/).textContent).toBe(
      "Each person counts once, with the first price_list_opened in these dates. This also counts people who skipped the funnel's earlier steps. Grey: nothing after it within 7 days. 107 of them still have time.",
    )
  })

  it('says how many visits there are, since no step has them all', () => {
    draw(VISITS)
    expect(screen.getByText(/^The first steps of/).textContent).toBe(
      'The first steps of 1,000 visits. Grey: the visit ended there.',
    )
  })

  it('explains no grey where there is none', () => {
    const nodes = AFTER.result.nodes.map(node => ({ ...node, ended: 0n }))
    expect(caption({ ...AFTER, result: { ...AFTER.result, nodes } })).not.toContain('Grey')
  })

  // Nothing is drawn beside the outer column, unless it's the only one.
  it.each([
    ['from the start of a visit', VISITS, [true, true, false]],
    ['in visits with a single step', ONE_STEP, [true]],
    ['after an event', AFTER, [true, true, false]],
    ['before one', BEFORE, [false, true, true]],
    ['instead', DID_NOT, [true, true, false]],
  ])('explains grey where some is drawn, and only there: %s', (_, answer, columns) => {
    inBox(1000)
    for (const [column, isDrawn] of columns.entries()) {
      const nodes = answer.result.nodes.map(node => ({ ...node, ended: node.depth === column ? node.ended : 0n }))
      const { container, unmount } = draw({ ...answer, result: { ...answer.result, nodes } })
      const isExplained = container.textContent?.includes('Grey')
      expect([column, container.querySelector('[data-end]') !== null, isExplained]).toEqual([column, isDrawn, isDrawn])
      unmount()
    }
  })
})

describe('paths whose dates have just ended', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z'), toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([false, true])('say until when somebody can still get there, over everything that can change', compact => {
    const { container } = draw(DID_NOT, { compact, edits: compact ? undefined : shown(true) })
    expect(container.textContent).toMatch(/^Still counting until Jan 1, 2027(Got there|64%)/)
  })

  it.each([
    ['before an event, which is over', BEFORE],
    ['that nobody can add to any more', GOT_THERE],
  ])('say nothing %s', (_, answer) => {
    expect(draw(answer).container.textContent).not.toContain('Still counting')
  })
})

describe('an answer without a path', () => {
  const none = (arrived: bigint, didNotArrive: boolean) => ({
    query: create(UserFlowQuerySchema, { ...GOT_THERE.query, didNotArrive }),
    result: create(UserFlowResultSchema, { total: 1000n, arrived }),
  })

  it.each([
    [0n, false, 'Nobody got there'],
    [1000n, true, 'Everybody got there'],
  ])('says so, and leaves the way to the other side', (arrived, didNotArrive, says) => {
    const edits = shown(didNotArrive)
    const { container } = draw(none(arrived, didNotArrive), { edits })
    expect(screen.getByText(says)).toBeTruthy()
    expect(container.querySelector('svg')).toBeNull()

    fireEvent.click(screen.getByRole('button', { pressed: false }))
    expect(edits.onSideChange.mock.calls).toEqual([[!didNotArrive]])
  })

  // Its words are about the question before. A chart says which one it answers.
  it('says nothing while the next one is on its way, unlike a chart', () => {
    const pending = 'on its way'
    draw(none(0n, false), { edits: shown(false), pending })
    expect(screen.getByText(pending)).toBeTruthy()
    expect(screen.queryByText('Nobody got there')).toBeNull()
    expect(sides()).toHaveLength(2)

    inBox(1000)
    const { container } = draw(GOT_THERE, { pending })
    expect(container.querySelector('svg')).toBeTruthy()
    expect(container.textContent).not.toContain(pending)
  })
})

it.each<[string, Props, string[]]>([
  [
    'a page',
    { edits: shown(true) },
    [
      'Got there 500 · 42%',
      "Didn't 700 · 58%",
      '20 of them still have time.',
      'price_list_opened: 700 people',
      'price_list_opened to faq_opened: 96 people',
    ],
  ],
  ['a tile', { compact: true }, ["58% didn't get there: 700 of 1,200"]],
])('has the numbers of the next answer on %s that a browser has translated', (_, props, says) => {
  inBox(1000)
  const next = clone(UserFlowResultSchema, DID_NOT.result)
  Object.assign(next, { total: 1200n, arrived: 500n, pending: 20n })
  next.nodes[0].value = 700n
  next.links[1].value = 96n

  const { container, rerender } = render(content(DID_NOT, props))
  translatePage(container)
  rerender(content({ ...DID_NOT, result: next }, props))
  for (const text of says) expect(container.textContent).toContain(text)
})

it('has the visits of the next answer on a page that a browser has translated', () => {
  const next = clone(UserFlowResultSchema, VISITS.result)
  next.total = 300n
  const { container, rerender } = render(content(VISITS))
  translatePage(container)
  rerender(content({ ...VISITS, result: next }))
  expect(container.textContent).toContain('The first steps of 300 visits.')
})

it('has no text that nobody marked', () => {
  speakTestLanguage()
  inBox(1000)
  draw(DID_NOT, { edits: shown(true) })
  draw(GOT_THERE, { compact: true })
  // A drawing can't say which of its texts are names.
  const names = [DID_NOT, GOT_THERE].flatMap(({ result }) => result.nodes.map(({ label }) => label))
  expect(unmarkedTexts().filter(text => !names.includes(text))).toEqual([])
})
