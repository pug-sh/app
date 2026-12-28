import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { CreateResponseSchema, PreviewResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalHref } from '@/lib/goal-link'
import { buttonEvent, pageEvent, plainEvent, screenEvent } from '@/test/goal-events'
import { counts, have, held, inAcme, mount, PRICING, suggest, uncounted } from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), annotationsRPCAtom: atom(rpc) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const nameField = () => screen.getByLabelText<HTMLInputElement>('Name')
const form = () => screen.queryByRole('form', { name: 'New goal' })
const eventSentBy = (call: { mock: { calls: unknown[][] } }) =>
  plainEvent(create(EventFilterSchema, (call.mock.calls[0][0] as { event: EventFilter }).event))

const give = (event: EventFilter, search = '') => {
  const { pathname, hash } = new URL(goalHref(event), window.location.origin)
  window.history.replaceState(null, '', `/p/p1${pathname}${search}${hash}`)
}

beforeEach(() => {
  vi.resetAllMocks()
  have(PRICING)
  suggest()
  goalsRPC.preview.mockResolvedValue(create(PreviewResponseSchema, { counts: counts(16n) }))
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
  insightsRPC.getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

// Insights and Events lead here so.
describe('an address with an event', () => {
  it.each<[string, EventFilter, string, string]>([
    ['a page', pageEvent('/contact', '/contact/'), 'Page', '/contact'],
    ['a button', buttonEvent('Book a call'), 'Button', 'Book a call'],
    ['a screen', screenEvent('Checkout'), 'Event', 'Checkout'],
  ])('fills in the form with %s, and saves it only when asked', async (_, event, type, name) => {
    give(event)
    await mount()

    expect(form()).toBeTruthy()
    expect(button(type).getAttribute('aria-pressed')).toBe('true')
    expect(nameField().value).toBe(name)
    await waitFor(() => expect(goalsRPC.preview).toHaveBeenCalledOnce())
    expect(eventSentBy(goalsRPC.preview)).toEqual(plainEvent(event))
    expect(goalsRPC.create).not.toHaveBeenCalled()

    await press('Save')

    expect(eventSentBy(goalsRPC.create)).toEqual(plainEvent(event))
    expect(form()).toBeNull()
  })

  it('is without it from then on, so neither a reload nor the way back opens the form again', async () => {
    give(buttonEvent('Book a call'), '?open=g1')
    await mount()
    expect(form()).toBeTruthy()
    expect(window.location.href).toBe(`${window.location.origin}/p/p1/goals?open=g1`)
    cleanup()

    await mount()

    expect(button('Pricing').getAttribute('aria-expanded')).toBe('true')
    expect(form()).toBeNull()
  })

  // They would push it down as they come in.
  it('opens no form before the goals above it are there', async () => {
    const { call, land } = held()
    goalsRPC.list.mockReturnValueOnce(call)
    give(buttonEvent('Book a call'))
    await mount()
    expect(form()).toBeNull()

    await land(uncounted([PRICING]))

    expect(nameField().value).toBe('Book a call')
  })

  it('fills in the form once the goals can be read after all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.list.mockRejectedValueOnce(new Error('offline'))
    give(buttonEvent('Book a call'))
    await mount()
    expect(form()).toBeNull()

    await press('Retry')

    expect(nameField().value).toBe('Book a call')
  })

  it('leaves the next new goal empty', async () => {
    give(buttonEvent('Book a call'))
    await mount()
    await press('Cancel')
    expect(form()).toBeNull()

    await press('New goal')

    expect(nameField().value).toBe('')
  })

  // Each of the values is short enough by itself.
  it('says why it takes more room than a goal has', async () => {
    const values = Array.from({ length: 9 }, (_, i) => `${i}`.repeat(1000))
    const sku = { property: 'sku', source: PropertySource.CUSTOM, operator: FilterOperator.IN, values }
    give(create(EventFilterSchema, { kind: 'purchase', filters: [sku] }))
    await mount()

    const why = 'The filters are too long. Use fewer or shorter values.'
    expect(screen.getByRole('status').textContent).toBe(why)
    expect(button('Save').getAttribute('aria-disabled')).toBe('true')
  })

  it('opens nothing for a viewer', async () => {
    give(buttonEvent('Book a call'))
    await mount(inAcme(OrgRole.VIEWER))
    expect(button('Pricing')).toBeTruthy()
    expect(form()).toBeNull()
  })
})
