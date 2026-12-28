import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { CreateResponseSchema, type Outcome } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { PreviewResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { GetPropertyValuesResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { COMPOSING } from '@/test/composing'
import { buttonEvent, pageEvent, plainEvent } from '@/test/goal-events'
import { CALL, counts, goal, HEADERS, have, held, PRICING } from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'
import { EXPORTED, haveIdeas, INVITED, mount, UNTESTED } from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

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

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const form = () => screen.queryByRole('form', { name: 'New idea' })
const said = () => form()?.querySelector('p')?.textContent
const status = () => within(form() as HTMLElement).getByRole('status')
// Base UI's buttons that keep the focus say so with aria-disabled.
const canTest = () => button('Test it').getAttribute('aria-disabled') !== 'true' && !button('Test it').disabled
const option = (name: string | RegExp) => screen.findByRole('option', { name })
const pick = async (opener: string, name: string | RegExp) => {
  await press(opener)
  await act(async () => fireEvent.click(await option(name)))
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
}

const sends = (...names: string[]) =>
  insightsRPC.getFilterSchema.mockImplementation(async () =>
    create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 9n })) }),
  )
const APP = ['app_open', 'friend_invited', 'report_exported', 'paid']
const SITE = ['page_view', 'click', 'signed_up']
const seen = (...values: string[]) =>
  insightsRPC.getPropertyValues.mockResolvedValue(create(GetPropertyValuesResponseSchema, { values }))
const sent = () => {
  const { event, outcome } = ideasRPC.create.mock.calls[0][0] as { event: EventFilter; outcome: Outcome }
  const plain = (each?: EventFilter) => each && plainEvent(create(EventFilterSchema, each))
  const { kind } = outcome
  return { event: plain(event), to: kind.case === 'sameDayEvent' ? plain(kind.value.event) : kind.case }
}

const openIn = async (...events: string[]) => {
  sends(...events)
  await mount()
  await press('New idea')
}

beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveIdeas()
  seen()
  goalsRPC.preview.mockResolvedValue(create(PreviewResponseSchema, { counts: counts(3912n, 40n) }))
  ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: INVITED }))
})

describe('an idea in an app', () => {
  it('starts on an event and on coming back', async () => {
    await openIn(...APP)
    expect(button('Event').getAttribute('aria-pressed')).toBe('true')
    expect(said()).toBe('People who do Pick an event on their first day come back in the second week more often.')
    expect(canTest()).toBe(false)
  })

  it('is written down with its event, and leads to its row', async () => {
    haveIdeas(EXPORTED)
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    expect(said()).toBe('People who do friend_invited on their first day come back in the second week more often.')
    haveIdeas(EXPORTED, INVITED)
    await press('Test it')

    expect(ideasRPC.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), HEADERS)
    expect(sent()).toEqual({
      event: plainEvent(create(EventFilterSchema, { kind: 'friend_invited' })),
      to: 'secondWeekReturn',
    })
    expect(form()).toBeNull()
    expect(document.activeElement).toBe(button('friend_invited'))
  })
})

describe('an idea on a website', () => {
  it('starts on a page and on the first goal', async () => {
    have(CALL, PRICING)
    seen('/docs')
    await openIn(...SITE)
    expect(button('Page').getAttribute('aria-pressed')).toBe('true')
    await pick('Pick a page', '/docs')
    expect(said()).toBe('People who open /docs more often reach Call us later that day.')
    await press('Test it')
    expect(sent()).toEqual({
      event: plainEvent(pageEvent('/docs', '/docs/')),
      to: plainEvent(buttonEvent('Book a call')),
    })
  })

  it('has no result before one is picked where there is no goal', async () => {
    seen('/docs')
    await openIn(...SITE)
    await pick('Pick a page', '/docs')
    expect(said()).toBe('People who open /docs more often pick what they do later that day.')
    expect(canTest()).toBe(false)

    await pick('pick what they do', 'signed_up')
    expect(said()).toBe('People who open /docs more often do signed_up later that day.')
    expect(canTest()).toBe(true)
  })

  it('says how a button is pressed, and what comes of it in the second week', async () => {
    seen('Watch the tour')
    await openIn(...SITE)
    await press('Button')
    await pick('Pick a button', 'Watch the tour')
    await pick('pick what they do', 'come back in the second week')
    expect(said()).toBe('People who press Watch the tour on their first day come back in the second week more often.')
  })
})

describe('what an idea can say', () => {
  it('offers coming back, each goal by its name, and any other event', async () => {
    have(PRICING, goal({ id: 'g4', displayName: 'Paid', event: { kind: 'paid' } }))
    await openIn('page_view', 'paid', 'signed_up')
    await press('reach Pricing')
    await option('come back in the second week')
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'come back in the second week',
      'Pricing',
      'Paid',
      'page_view',
      'signed_up',
    ])
  })

  it('leaves out what it is about, and says so when both are the same', async () => {
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    await press('come back in the second week')
    await option('paid')
    expect(screen.queryByRole('option', { name: 'friend_invited' })).toBeNull()
    await act(async () => fireEvent.click(await option('paid')))
    expect(said()).toBe('People who do friend_invited more often do paid later that day.')

    await pick('friend_invited', /^paid/)
    expect(within(form() as HTMLElement).getByText('An idea needs two different things.')).toBeTruthy()
    expect(canTest()).toBe(false)
  })

  // The server refuses one that goes by who somebody is. No other test picks this event: its properties are kept for a
  // while once they were read.
  it('narrows an event by its own properties alone', async () => {
    await openIn('app_open', 'ordered')
    insightsRPC.getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, {
        customPropertyKeys: [{ name: 'amount' }],
        profilePropertyKeys: [{ name: 'company' }],
      }),
    )
    await pick('Pick an event', /^ordered/)

    fireEvent.click(await screen.findByText('Filter'))
    expect(await screen.findByText('amount')).toBeTruthy()
    expect(screen.queryByText('company')).toBeNull()
  })

  // Whoever saw that would go on until one fits.
  it('says how many did it, and never how many got there', async () => {
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    expect(await screen.findByText('3,912 people did this in the last 30 days.')).toBeTruthy()
    expect(goalsRPC.preview.mock.calls.map(([{ event }]) => event.kind)).toEqual(['friend_invited'])
    expect(form()?.textContent).not.toMatch(/40|%/)
  })

  // Who lands on a page hasn't opened it by that.
  it('counts for a page those who went there', async () => {
    seen('/docs')
    await openIn(...SITE)
    await pick('Pick a page', '/docs')
    expect(await screen.findByText('40 people did this in the last 30 days.')).toBeTruthy()

    const next = held()
    goalsRPC.preview.mockReturnValue(next.call)
    seen('/blog')
    await pick('/docs', '/blog')
    // The number of the page before would read as this one's.
    expect(screen.queryByText(/in the last 30 days/)).toBeNull()
    await next.land(create(PreviewResponseSchema, { counts: counts(12n, 0n) }))
    expect(await screen.findByText('Nobody did this in the last 30 days.')).toBeTruthy()
  })

  it.each([
    ['fails', () => goalsRPC.preview.mockRejectedValue(new ConnectError('too slow', Code.DeadlineExceeded))],
    ['has none', () => goalsRPC.preview.mockResolvedValue(create(PreviewResponseSchema, {}))],
  ])('says that it could not count when the answer %s, and can still be tested', async (_, counting) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    counting()
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    expect(await screen.findByText("Couldn't count it just now")).toBeTruthy()
    expect(status().querySelector('[data-slot="skeleton"]')).toBeNull()
    expect(canTest()).toBe(true)
  })

  // The server refuses a longer one, and says so only after the press.
  it('says that a button is too long, and asks for no count of it', async () => {
    have(CALL)
    await openIn(...SITE)
    await press('Button')
    await press('Pick a button')
    const input = await screen.findByPlaceholderText('Type a value...')
    fireEvent.change(input, { target: { value: 'a'.repeat(1025) } })
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
    await waitFor(() => expect(screen.queryByPlaceholderText('Type a value...')).toBeNull())

    expect(status().textContent).toBe('A value can be at most 1,024 characters')
    expect(canTest()).toBe(false)
    // Longer than the form waits before it asks.
    await act(() => new Promise(done => setTimeout(done, 500)))
    expect(goalsRPC.preview).not.toHaveBeenCalled()
  })

  it('says only what holds now on a page that a browser has translated', async () => {
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    expect(await screen.findByText('3,912 people did this in the last 30 days.')).toBeTruthy()
    translatePage(status())

    goalsRPC.preview.mockReturnValue(held().call)
    await pick('friend_invited', /^report_exported/)
    expect(status().textContent).toBe('')
  })
})

it('marks all of its text', async () => {
  have(CALL)
  sends(...APP)
  speakTestLanguage()
  await mount()
  await press(wide('New idea'))
  await pick(wide('Pick an event'), /^friend_invited/)
  await press(wide('come back in the second week'))
  await option('Call us')
  expect(await screen.findByText(wide('people did this in the last 30 days.'), { exact: false })).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

describe('writing it down', () => {
  const filled = async () => {
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
  }

  it('leads to the row that says the same already', async () => {
    haveIdeas(INVITED, EXPORTED)
    await openIn(...APP)
    await pick('Pick an event', /^friend_invited/)
    await press('Test it')
    expect(screen.getAllByText('friend_invited')).toHaveLength(1)
    expect(document.activeElement).toBe(button('friend_invited'))
    expect(ideasRPC.test).not.toHaveBeenCalled()
  })

  it('puts it on top until the page is opened again', async () => {
    const names = () => [...document.querySelectorAll('[data-idea] button')].map(({ textContent }) => textContent)
    haveIdeas(INVITED)
    await filled()
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: UNTESTED }))
    ideasRPC.test.mockReturnValue(held().call)
    haveIdeas(INVITED, UNTESTED)
    await press('Test it')
    expect(names()).toEqual(['tour_finished', 'friend_invited', 'Set as goal'])

    cleanup()
    await mount()
    expect(names()).toEqual(['friend_invited', 'Set as goal', 'tour_finished', 'Test now'])
  })

  it('keeps what was filled in when it is refused, and says why', async () => {
    await filled()
    ideasRPC.create.mockRejectedValue(refusedBecause('IDEA_LIMIT_REACHED', Code.FailedPrecondition))
    await press('Test it')
    expect(screen.getByRole('alert').textContent).toBe(
      'A project can have at most 50 ideas. Delete one to add another.',
    )
    expect(said()).toMatch(/^People who do friend_invited/)
    expect(canTest()).toBe(true)
  })

  it('is sent once, however often it is pressed', async () => {
    await filled()
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    await press('Test it')
    await act(async () => fireEvent.submit(form() as HTMLElement))
    expect(ideasRPC.create).toHaveBeenCalledOnce()
    // And can't be left while it is on its way.
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape' })
    expect(form()).toBeTruthy()
    await written.land(create(CreateResponseSchema, { idea: INVITED }))
    expect(form()).toBeNull()
  })

  it('is left with Escape or Cancel, and nothing is written', async () => {
    await filled()
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape' })
    expect(form()).toBeNull()
    expect(document.activeElement).toBe(button('New idea'))

    await press('New idea')
    await press('Cancel')
    expect(form()).toBeNull()
    expect(ideasRPC.create).not.toHaveBeenCalled()
  })

  it.each(COMPOSING)('stays at an Escape while %s', async (_, key) => {
    await filled()
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape', ...key })
    expect(form()).toBeTruthy()
  })

  it('says that the server is down in its place', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await filled()
    ideasRPC.create.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await press('Test it')
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})
