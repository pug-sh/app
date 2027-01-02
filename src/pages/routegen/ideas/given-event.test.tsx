import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { CreateResponseSchema } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { PreviewResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { ideaHref } from '@/lib/goal-link'
import { buttonEvent, pageEvent, plainEvent, screenEvent } from '@/test/goal-events'
import { CALL, counts, have, held, inAcme, PRICING } from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'
import {
  EXPORTED,
  eventsAnswer,
  haveEvents,
  haveIdeas,
  haveJourneys,
  haveVisitors,
  INVITED,
  large,
  MIRA,
  mount,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'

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

const TEST_IT = 'Let Pug test it'
const OPEN_FORM = 'Test your own idea'
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const form = () => screen.queryByRole('form')
const eventSentBy = (call: { mock: { calls: unknown[][] } }) =>
  plainEvent(create(EventFilterSchema, (call.mock.calls[0][0] as { event: EventFilter }).event))

const give = (event: EventFilter, search = '') => {
  const { pathname, hash } = new URL(ideaHref(event), window.location.origin)
  window.history.replaceState(null, '', `/p/p1${pathname}${search}${hash}`)
}

const BRINGS_BACK = 'What do you think brings people back?'

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  have(PRICING)
  haveIdeas(INVITED)
  goalsRPC.preview.mockResolvedValue(create(PreviewResponseSchema, { counts: counts(3912n, 40n) }))
  ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: EXPORTED }))
  haveEvents('page_view', 'click')
  haveVisitors(1000)
})

// A chart and an opened event lead here so.
describe('an address with an event', () => {
  it.each<[string, EventFilter, string, string]>([
    ['a page', pageEvent('/contact', '/contact/'), 'Page', '/contact'],
    ['a button', buttonEvent('Book a call'), 'Button', 'Book a call'],
    ['a screen', screenEvent('Checkout'), 'Event', 'Look at a screen of the app'],
  ])('fills in %s, and tests it only when asked', async (_, event, type, name) => {
    give(event)
    await mount()

    expect(large().textContent).toBe(BRINGS_BACK)
    expect(button(type).getAttribute('aria-pressed')).toBe('true')
    expect(button(name)).toBeTruthy()
    await waitFor(() => expect(goalsRPC.preview).toHaveBeenCalledOnce())
    expect(eventSentBy(goalsRPC.preview)).toEqual(plainEvent(event))
    expect(ideasRPC.create).not.toHaveBeenCalled()

    await press(TEST_IT)

    expect(eventSentBy(ideasRPC.create)).toEqual(plainEvent(event))
    expect(form()).toBeNull()
  })

  it('is without it from then on, so neither a reload nor the way back opens the form again', async () => {
    haveIdeas(INVITED, EXPORTED)
    give(buttonEvent('Book a call'), '?open=i2')
    await mount()
    expect(form()).toBeTruthy()
    expect(window.location.href).toBe(`${window.location.origin}/p/p1/ideas?open=i2`)
    cleanup()

    await mount()

    expect(large().textContent).toBe('Report exported')
    expect(button('Hide how Pug knows').getAttribute('aria-expanded')).toBe('true')
    expect(form()).toBeNull()
  })

  // An idea needs two different things.
  it('takes the next goal as the result where the event is the first one', async () => {
    haveIdeas()
    have(CALL, PRICING)
    give(buttonEvent('Book a call'))
    await mount()
    expect(large().textContent).toBe('What do you think leads to “Pricing”?')
  })

  it('takes coming back where the event is the only goal', async () => {
    haveIdeas()
    have(CALL)
    give(buttonEvent('Book a call'))
    await mount()
    expect(large().textContent).toBe(BRINGS_BACK)
  })

  // An app lives by who comes back, whatever its goals are.
  it('waits for what the project sends, by which it picks the result', async () => {
    haveIdeas()
    const { call, land } = held()
    insightsRPC.getFilterSchema.mockReturnValue(call)
    give(screenEvent('Checkout'))
    await mount()
    expect(form()).toBeNull()
    expect(screen.getByText('Loading')).toBeTruthy()

    await land(eventsAnswer('app_open', 'screen_view'))

    expect(large().textContent).toBe(BRINGS_BACK)
  })

  // The event picker asks for the events once more as it opens, and until that has failed too, nobody knows them.
  it('keeps the form open where the events cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const again = held()
    insightsRPC.getFilterSchema.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(again.call)
    give(screenEvent('Checkout'))
    await mount()
    const opened = form()
    expect(opened).toBeTruthy()

    await again.fail(new Error('offline'))

    expect(form()).toBe(opened)
    expect(insightsRPC.getFilterSchema).toHaveBeenCalledTimes(2)
  })

  // Each of the values is short enough by itself.
  it('says why it takes more room than an idea has', async () => {
    const values = Array.from({ length: 9 }, (_, i) => `${i}`.repeat(1000))
    const sku = { property: 'sku', source: PropertySource.CUSTOM, operator: FilterOperator.IN, values }
    give(create(EventFilterSchema, { kind: 'purchase', filters: [sku] }))
    await mount()

    const why = 'The filters are too long. Use fewer or shorter values.'
    expect(within(form() as HTMLElement).getByRole('status').textContent).toBe(why)
    expect(button(TEST_IT).getAttribute('aria-disabled')).toBe('true')
  })

  it('opens nothing on a server that has no ideas yet', async () => {
    ideasRPC.list.mockRejectedValue(new ConnectError('no', Code.Unimplemented))
    give(buttonEvent('Book a call'))
    await mount()
    expect(screen.getByText("This Pug server doesn't have ideas yet.")).toBeTruthy()
    expect(form()).toBeNull()
  })

  it('leads to who got there with Cancel, for who has no idea yet', async () => {
    have()
    haveIdeas()
    haveJourneys(MIRA)
    give(buttonEvent('Book a call'))
    await mount()
    expect(button('Book a call')).toBeTruthy()

    await press('Cancel')
    expect(form()).toBeNull()
    expect(screen.getByRole('link', { name: 'Mira Lund' })).toBeTruthy()
  })

  it('leaves the next new idea empty', async () => {
    give(buttonEvent('Book a call'))
    await mount()
    await press('Cancel')
    expect(form()).toBeNull()

    await press(OPEN_FORM)

    expect(button('Pick a page')).toBeTruthy()
  })

  it('opens nothing for a viewer, who sees the ideas without waiting', async () => {
    give(buttonEvent('Book a call'))
    await mount(inAcme(OrgRole.VIEWER))
    expect(large().textContent).toBe('Friend invited')
    expect(form()).toBeNull()
    expect(insightsRPC.getFilterSchema).not.toHaveBeenCalled()
  })

  it('leaves a viewer the words of a project without ideas', async () => {
    haveIdeas()
    give(buttonEvent('Book a call'))
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText('No ideas yet.')).toBeTruthy()
    expect(form()).toBeNull()
  })

  it('fills it in once the ideas can be read after all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ideasRPC.list.mockRejectedValueOnce(new Error('offline'))
    give(buttonEvent('Book a call'))
    await mount()
    expect(form()).toBeNull()

    await press('Retry')

    expect(large().textContent).toBe(BRINGS_BACK)
    expect(button('Book a call')).toBeTruthy()
  })
})
