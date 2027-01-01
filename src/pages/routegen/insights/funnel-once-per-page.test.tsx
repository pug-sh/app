import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  type FunnelResultSchema,
  InsightType,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { sentence } from '@/test/sentence'
import { timed } from '@/test/step-timing'
import { byTry } from '@/test/tries'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 160 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const KINDS = ['level_started', 'level_completed']
const open = (...more: string[]) => {
  const events = KINDS.map(kind => ({ kind, filters: [] }))
  const search = [`it=${InsightType.FUNNEL}`, `ef=${encodeURIComponent(JSON.stringify(events))}`, ...more]
  window.history.replaceState(null, '', `/insights?${search.join('&')}`)
  return render(<Insights />)
}
const SPLIT = `bd=${encodeURIComponent(JSON.stringify(['$browser']))}`

const answer = (result: MessageInitShape<typeof FunnelResultSchema>) =>
  create(QueryResponseSchema, { result: { case: 'funnel', value: result } })
const funnel = (...people: number[]) => [{ steps: people.map((total, i) => ({ eventKind: KINDS[i], total })) }]
const asked = (call: number) => query.mock.calls[call][0].spec.sameProperties
const inAddress = () => new URLSearchParams(window.location.search).get('fp')

// Every answer lists all of the project's events, as the server's do.
const sent = (...own: string[]) =>
  create(GetFilterSchemaResponseSchema, {
    events: KINDS.map(name => ({ name, count: 5n })),
    customPropertyKeys: own.map(name => ({ name, count: 5n })),
  })
const WITH_ID: Record<string, GetFilterSchemaResponse> = {
  level_started: sent('level', 'attempt_id'),
  level_completed: sent('attempt_id', 'level', 'score'),
}
const answersFor = async ({ eventKind }: { eventKind: string }) => WITH_ID[eventKind] ?? sent()

const openList = () => fireEvent.click(screen.getByRole('button', { name: /^Count once per/ }))
const offered = () => screen.queryAllByRole('option').map(({ textContent }) => textContent)
const pick = async (name: string) => fireEvent.click(await screen.findByRole('option', { name }))

beforeEach(({ onTestFinished }) => {
  // At 0x0, as happy-dom lays everything out, a funnel draws nothing.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  onTestFinished(() => void vi.restoreAllMocks())
  clearSchemaCache()
  getFilterSchema.mockReset().mockImplementation(answersFor)
  query.mockReset().mockResolvedValue(answer({ series: funnel(200, 170) }))
})

it('asks for the property in its address, and keeps it there', async () => {
  open('fp=attempt_id')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(asked(0)).toEqual(['attempt_id'])
  expect(inAddress()).toBe('attempt_id')
})

it('asks again once another is picked', async () => {
  open()
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(asked(0)).toEqual([])

  openList()
  await pick('attempt_id')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(asked(1)).toEqual(['attempt_id'])
  expect(inAddress()).toBe('attempt_id')

  openList()
  await pick('Person')
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(asked(2)).toEqual([])
  expect(inAddress()).toBeNull()
})

const EACH = 'Each person counts once per attempt_id.'
const reads = (text: string) => screen.findByText(sentence(text))
const saysOncePer = () => screen.queryByText(/counts once per/)

describe('what it says of what it counts', () => {
  it.each<[string, number[], [number, number][], string]>([
    [
      'nothing else where every event has it',
      [780, 203],
      [
        [780, 0],
        [203, 0],
      ],
      '',
    ],
    [
      'nothing else where only a few lack it',
      [780, 203],
      [
        [780, 0],
        [210, 7],
      ],
      '',
    ],
    [
      'how many events are left out',
      [780, 120],
      [
        [780, 0],
        [203, 83],
      ],
      " 40% of level_completed events don't have it and are left out. How to send it",
    ],
    [
      'that a step never has it',
      [780, 0],
      [
        [780, 0],
        [203, 203],
      ],
      ' No level_completed event has it in this period, so step 2 stays at 0. How to send it',
    ],
    [
      'that nobody has the same one',
      [780, 0],
      [
        [780, 0],
        [203, 0],
      ],
      ' Nobody gets to step 2 with the same attempt_id.',
    ],
  ])('says %s', async (_, [started, completed], events, more) => {
    const tries = { level_started: started, level_completed: completed }
    query.mockResolvedValue(answer(byTry(tries, events)))
    open('fp=attempt_id')
    const line = await reads(EACH + more)
    // The sign of a warning.
    expect(!!line.parentElement?.querySelector('svg')).toBe(more !== '')
  })

  it('says nothing over a funnel of people', async () => {
    open()
    expect(await screen.findByText('200')).toBeTruthy()
    expect(saysOncePer()).toBeNull()
  })

  // Without it no try begins, and the server sends no steps at all.
  it.each([
    ['no steps', {}],
    ['steps of 0', { level_started: 0, level_completed: 0 }],
  ])('has no chart where the first step never has it, sent as %s', async (_, tries) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    query.mockResolvedValue(
      answer(
        byTry(tries, [
          [780, 780],
          [203, 0],
        ]),
      ),
    )
    open('fp=attempt_id')
    expect(await reads('No level_started event has attempt_id in this period')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'How to send it' }).className).toContain('print:hidden')
    expect(saysOncePer()).toBeNull()
    expect(screen.queryByText('Download CSV')).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  describe('where there is no event at all', () => {
    beforeEach(() => {
      query.mockResolvedValue(
        answer(
          byTry({}, [
            [0, 0],
            [0, 0],
          ]),
        ),
      )
    })

    it('says that nothing was recorded', async () => {
      open('fp=attempt_id')
      expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
      expect(saysOncePer()).toBeNull()
    })

    it('says which events have never come in', async () => {
      getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema))
      open('fp=attempt_id')
      expect(await reads('No events yet for level_started, level_completed')).toBeTruthy()
      expect(screen.queryByText(/in this period/)).toBeNull()
      expect(saysOncePer()).toBeNull()
    })
  })

  it('names the property of the chart on screen until the next answer is there', async () => {
    const tries = { level_started: 780, level_completed: 203 }
    query.mockResolvedValue(
      answer(
        byTry(tries, [
          [780, 0],
          [203, 0],
        ]),
      ),
    )
    open('fp=attempt_id')
    await reads(EACH)

    let land = (_: ReturnType<typeof answer>) => {}
    query.mockReturnValue(new Promise(resolve => (land = resolve)))
    openList()
    await pick('level')
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(await reads(EACH)).toBeTruthy()

    await act(async () =>
      land(
        answer(
          byTry(
            tries,
            [
              [780, 0],
              [203, 0],
            ],
            'level',
          ),
        ),
      ),
    )
    expect(await reads('Each person counts once per level.')).toBeTruthy()
  })

  it('takes back what the first step lacks once another is picked', async () => {
    query.mockResolvedValue(
      answer(
        byTry({}, [
          [780, 780],
          [203, 0],
        ]),
      ),
    )
    open('fp=attempt_id')
    await reads('No level_started event has attempt_id in this period')
    query.mockReturnValue(new Promise(() => {}))
    openList()
    await pick('level')
    await waitFor(() => expect(screen.queryByText(/event has/)).toBeNull())
    expect(screen.getByText('Loading')).toBeTruthy()
  })

  it('says it once over all the parts of a split', async () => {
    const { sameProperties, stepEvents, series } = byTry({ level_started: 400, level_completed: 90 }, [
      [780, 0],
      [203, 83],
    ])
    const parts = ['Chrome', 'Firefox'].map($browser => ({ breakdown: { $browser }, steps: series[0].steps }))
    query.mockResolvedValue(answer({ sameProperties, stepEvents, series: parts }))
    open('fp=attempt_id', SPLIT)
    expect(
      await reads(`${EACH} 40% of level_completed events don't have it and are left out. How to send it`),
    ).toBeTruthy()
    expect(screen.getAllByText(/counts once per/)).toHaveLength(1)
  })

  it('says how many events of a step lack it in the box of the step, and nothing of chance', async () => {
    query.mockResolvedValue(
      answer(
        byTry({ level_started: 780, level_completed: 203 }, [
          [780, 0],
          [210, 7],
        ]),
      ),
    )
    const { container } = open('fp=attempt_id')
    const steps = () => container.querySelectorAll('.cursor-pointer.absolute')
    // The chart measures itself before it draws them.
    await waitFor(() => expect(steps()).toHaveLength(2))
    fireEvent.mouseEnter(steps()[1])
    expect(screen.getByText(sentence('Without attempt_id')).nextElementSibling?.textContent).toBe('7 events (3%)')
    expect(screen.queryByText(/^likely/)).toBeNull()
  })

  it('says nothing of chance beside the parts of a split', async () => {
    const parts = { Chrome: 40, Firefox: 160 }
    const series = Object.entries(parts).map(([$browser, completed]) => ({
      ...funnel(400, completed)[0],
      breakdown: { $browser },
    }))
    const { sameProperties, stepEvents } = byTry({}, [
      [800, 0],
      [200, 0],
    ])
    query.mockResolvedValue(answer({ series }))
    const page = open(SPLIT)
    // Of people, both rates are real.
    expect((await screen.findAllByText('likely real')).length).toBeGreaterThan(1)
    page.unmount()

    query.mockResolvedValue(answer({ sameProperties, stepEvents, series }))
    open('fp=attempt_id', SPLIT)
    await reads(EACH)
    expect(screen.queryByText(/likely real|could be chance/)).toBeNull()
  })

  it('says it over the times between the steps too', async () => {
    const { sameProperties, stepEvents } = byTry({}, [
      [780, 0],
      [203, 0],
    ])
    const steps = [
      { eventKind: 'level_started', total: 780 },
      { eventKind: 'level_completed', total: 5, timing: timed([8, 9, 10, 12, 30]) },
    ]
    query.mockResolvedValue(answer({ sameProperties, stepEvents, series: [{ steps }] }))
    open('fp=attempt_id')
    await reads(EACH)
    fireEvent.click(screen.getByRole('button', { name: 'view Conversion' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Time to convert' }))
    expect(await screen.findByRole('group', { name: 'Conversion time distribution' })).toBeTruthy()
    expect(await reads(EACH)).toBeTruthy()
  })

  const ACTIONS = ['Download CSV', 'Share', 'Add to dashboard']

  it('hands on what it counted that way', async () => {
    const tries = { level_started: 780, level_completed: 203 }
    query.mockResolvedValue(
      answer(
        byTry(tries, [
          [780, 0],
          [203, 0],
        ]),
      ),
    )
    open('fp=attempt_id')
    await reads(EACH)
    for (const name of ACTIONS) expect(await screen.findByRole('button', { name })).toBeTruthy()
  })

  // Such a server drops the property and counts people.
  it('draws nothing from a server too old for it, and hands nothing on', async () => {
    open('fp=attempt_id')
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    expect(screen.queryByText('200')).toBeNull()
    for (const name of ACTIONS) expect(screen.queryByRole('button', { name })).toBeNull()
  })

  // Nobody began, so it has no part.
  it('says that the server is too old over an empty split too', async () => {
    query.mockResolvedValue(answer({}))
    open('fp=attempt_id', SPLIT)
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
  })
})

// A split has a part for each value that somebody began with, so it can have none.
it.each([
  ['a split is no surprise', [SPLIT], 0],
  ['a funnel in one piece is one', [], 1],
])('takes no series for nothing recorded, which of %s', async (_, more, times) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  query.mockResolvedValue(answer({}))
  open(...more)
  expect(await screen.findByText('No events recorded in this period')).toBeTruthy()
  await act(async () => {}) // it warns in an effect, which can have its turn after the words are drawn
  expect(warn).toHaveBeenCalledTimes(times)
})

describe('the list of what it can count once per', () => {
  it('waits for the properties of every step', async () => {
    let land = (_: GetFilterSchemaResponse) => {}
    const late = new Promise<GetFilterSchemaResponse>(resolve => (land = resolve))
    getFilterSchema.mockImplementation(request =>
      request.eventKind === 'level_completed' ? late : answersFor(request),
    )
    open()
    openList()
    expect(await screen.findByText('Loading...')).toBeTruthy()
    expect(offered()).toEqual(['Person'])

    await act(async () => land(WITH_ID.level_completed))
    expect(offered()).toEqual(['Person', 'attempt_id', 'level'])
  })

  it('offers what the other steps were sent with while one has not come in', async () => {
    const { customPropertyKeys } = WITH_ID.level_started
    getFilterSchema.mockImplementation(async ({ eventKind }) =>
      create(GetFilterSchemaResponseSchema, {
        events: [{ name: 'level_started', count: 5n }],
        customPropertyKeys: eventKind === 'level_started' ? customPropertyKeys : [],
      }),
    )
    open()
    openList()
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())
    expect(offered()).toEqual(['Person', 'attempt_id', 'level'])
  })

  // The filters' list offers what the others have. Here it would say that this step has it too.
  it('offers no property where those of one step are missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    getFilterSchema.mockImplementation(async request => {
      if (request.eventKind === 'level_completed') throw new Error('unavailable')
      return answersFor(request)
    })
    open()
    openList()
    expect(await screen.findByText('Failed to load')).toBeTruthy()
    expect(offered()).toEqual(['Person'])
  })
})
