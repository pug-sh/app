import { create } from '@bufbuild/protobuf'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { CreateResponseSchema, GoalView, PreviewResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import '@/lib/well-known-events'
import { pageEvent } from '@/test/goal-events'
import { answer, counts, goal, have, held, inAcme, mount, PRICING, suggest, uncounted } from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'
import { sentence } from '@/test/sentence'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), ideasRPCAtom: atom(ideasRPC) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const WISHLIST = goal({
  id: 'g4',
  displayName: 'Wishlist',
  etag: '1',
  event: { kind: 'wishlist_added' },
  counts: counts(0n),
})
// About the event behind a page's goal, and still a goal for an event.
const SEARCHED = goal({
  id: 'g5',
  displayName: 'Searched',
  etag: '1',
  event: {
    kind: 'page_view',
    filters: [{ property: 'query', source: PropertySource.CUSTOM, operator: FilterOperator.IS_SET }],
  },
  counts: counts(0n),
})
const NONE_YET = sentence('No wishlist_added events yet. The goal counts once they come in.')

// The events that have come in by now.
let comeIn: string[]

// Real time goes by for the page, and none for the clock that it asks again by.
const settle = () => act(async () => void (await new Promise(resolve => setTimeout(resolve, 450))))
const aMinuteLater = async () => {
  act(() => void vi.advanceTimersByTime(60_000))
  // The names, then the count that they lead to.
  await settle()
  await settle()
}
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const countOf = (name: string) => screen.getByText(name).closest('tr')?.querySelectorAll('td')[3].textContent
const dotOf = (name: string) =>
  screen.getByText(name).closest('tr')?.querySelector<HTMLElement>('span.rounded-full')?.style.backgroundColor

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.resetAllMocks()
  clearSchemaCache()
  comeIn = ['page_view', 'purchase']
  suggest()
  insightsRPC.getFilterSchema.mockImplementation(async () =>
    create(GetFilterSchemaResponseSchema, { events: comeIn.map(name => ({ name, count: 5n })) }),
  )
  goalsRPC.preview.mockImplementation(async () => create(PreviewResponseSchema, { counts: counts(0n) }))
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a goal for an event that has not come in', () => {
  it('can be set, and counts in the form once the event is in', async () => {
    have()
    await mount()
    await press('New goal')
    await press('Event')
    fireEvent.click(screen.getByText('Event', { selector: 'button:not([aria-pressed]) *, button:not([aria-pressed])' }))
    fireEvent.change(await screen.findByPlaceholderText('Search or type a name...'), { target: { value: 'wishlist' } })
    fireEvent.click(await screen.findByRole('option', { name: /wishlist_added/ }))
    await settle()
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.getByText('none yet')).toBeTruthy()
    expect(screen.queryByText('Nobody did this in the last 30 days.')).toBeNull()

    comeIn.push('wishlist_added')
    const recount = held()
    goalsRPC.preview.mockReturnValueOnce(recount.call)
    await aMinuteLater()
    expect(goalsRPC.preview).toHaveBeenCalledTimes(2)
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.queryByText('Nobody did this in the last 30 days.')).toBeNull()

    await recount.land(create(PreviewResponseSchema, { counts: counts(3n) }))
    expect(screen.getByText('3 visitors did this after arriving, in the last 30 days.')).toBeTruthy()
    expect(screen.queryByText(NONE_YET)).toBeNull()
    expect(screen.queryByText('none yet')).toBeNull()

    await press('Save')
    expect(goalsRPC.create.mock.lastCall?.[0]).toMatchObject({ event: { kind: 'wishlist_added', filters: [] } })
  })

  it('says so in its row, and has a count a minute after the event is in', async () => {
    have(PRICING, WISHLIST)
    await mount()
    await settle()
    expect(countOf('Wishlist')).toBe('none yet')
    expect(dotOf('Wishlist')).toBe('')
    expect(countOf('Pricing')).toBe('33 visitors')

    const reads = goalsRPC.list.mock.calls.length
    await aMinuteLater()
    expect(goalsRPC.list).toHaveBeenCalledTimes(reads)

    comeIn.push('wishlist_added')
    const recount = held()
    goalsRPC.list.mockImplementation(({ view }) =>
      view === GoalView.BASIC ? Promise.resolve(uncounted([PRICING, WISHLIST])) : recount.call,
    )
    await aMinuteLater()
    expect(goalsRPC.list.mock.lastCall?.[0]).toEqual({ view: GoalView.FULL })
    expect(countOf('Wishlist')).toBe('none yet')

    await recount.land(answer([PRICING, { ...WISHLIST, counts: counts(3n) }]))
    expect(countOf('Wishlist')).toBe('3 visitors')
    expect(dotOf('Wishlist')).not.toBe('')
  })

  it('is counted again a minute after its count failed, without a word about that', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PRICING, WISHLIST)
    await mount()
    await settle()
    comeIn.push('wishlist_added')
    goalsRPC.list.mockImplementation(async ({ view }) => {
      if (view === GoalView.BASIC) return uncounted([PRICING, WISHLIST])
      throw new Error('offline')
    })
    await aMinuteLater()
    expect(countOf('Wishlist')).toBe('none yet')
    expect(countOf('Pricing')).toBe('33 visitors')
    expect(screen.queryByRole('button', { name: /again|retry/i })).toBeNull()

    have(PRICING, { ...WISHLIST, counts: counts(3n) })
    await aMinuteLater()
    expect(countOf('Wishlist')).toBe('3 visitors')
    const reads = goalsRPC.list.mock.calls.length
    await aMinuteLater()
    expect(goalsRPC.list).toHaveBeenCalledTimes(reads)
  })

  it('has a 0 in its row where the event is in, and nobody reached the goal', async () => {
    have(PRICING, WISHLIST)
    await mount()
    await settle()
    comeIn.push('wishlist_added')
    have({ ...PRICING, counts: counts(34n) }, { ...WISHLIST, counts: counts(0n) })
    await aMinuteLater()
    expect(countOf('Pricing')).toBe('34 visitors')
    expect(countOf('Wishlist')).toBe('0 visitors')
  })

  it('says so where the goal is changed', async () => {
    have(WISHLIST)
    await mount()
    await settle()
    await press('Edit Wishlist')
    expect(screen.getByText(NONE_YET)).toBeTruthy()
    expect(screen.getByText('none yet')).toBeTruthy()
  })

  it('says so to somebody who may only look', async () => {
    have(WISHLIST)
    await mount(inAcme(OrgRole.VIEWER))
    await settle()
    expect(countOf('Wishlist')).toBe('none yet')
  })
})

describe('a goal that nobody reached', () => {
  it('has a 0 where its event came in before', async () => {
    comeIn.push('wishlist_added')
    have(WISHLIST)
    await mount()
    await settle()
    expect(countOf('Wishlist')).toBe('0 visitors')
  })

  // The list of names can be a few minutes older than the count.
  it('has its count where somebody reached it, though the event is not listed yet', async () => {
    have({ ...WISHLIST, counts: counts(3n) })
    await mount()
    await settle()
    expect(countOf('Wishlist')).toBe('3 visitors')
    await press('Edit Wishlist')
    expect(screen.queryByText('none yet')).toBeNull()
  })

  it('has a 0 where the goal for a page shows that the event is in, though it is not listed yet', async () => {
    comeIn = ['purchase']
    have(PRICING, SEARCHED)
    await mount()
    await settle()
    expect(countOf('Pricing')).toBe('33 visitors')
    expect(countOf('Searched')).toBe('0 visitors')
  })

  it('has a 0 for a page beside a goal for the event behind it, which has not come in', async () => {
    comeIn = ['purchase']
    have({ ...PRICING, counts: counts(0n) }, SEARCHED)
    await mount()
    await settle()
    expect(countOf('Searched')).toBe('none yet')
    expect(countOf('Pricing')).toBe('0 visitors')
  })

  // Nobody who picked a page has to know the name of the event behind it.
  it('has a 0 for a page in a project without page views', async () => {
    comeIn = ['purchase']
    have({ ...PRICING, event: pageEvent('/pricing', '/pricing/'), counts: counts(0n) })
    await mount()
    await settle()
    expect(countOf('Pricing')).toBe('0 visitors')
    await press('Edit Pricing')
    expect(screen.getByText('Nobody did this in the last 30 days.')).toBeTruthy()
  })
})
