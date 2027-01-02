import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { CreateResponseSchema, type Outcome } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { PreviewResponseSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { GetPropertyValuesResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { clickFound } from '@/test/click-found'
import { COMPOSING } from '@/test/composing'
import { buttonEvent, pageEvent, plainEvent } from '@/test/goal-events'
import { CALL, counts, globex, goal, HEADERS, have, held, PRICING } from '@/test/goals'
import { goalsRPC, insightsRPC } from '@/test/goals-rpc'
import {
  chosen,
  EXPORTED,
  haveEvents,
  haveIdeas,
  haveJourneys,
  haveVisitors,
  INVITED,
  idea,
  ideasAnswer,
  large,
  MIRA,
  mount,
  reaching,
  UNTESTED,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { named } from '@/test/sentence'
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

const TEST_IT = 'Let Pug test it'
const OPEN_FORM = 'Test your own idea'
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: named(name) })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const form = () => screen.queryByRole('form')
const inForm = () => within(form() as HTMLElement)
const said = () => form()?.querySelector('p')?.textContent
const status = () => inForm().getByRole('status')
// Base UI's buttons that keep the focus say so with aria-disabled.
const canTest = () => button(TEST_IT).getAttribute('aria-disabled') !== 'true' && !button(TEST_IT).disabled
const option = (name: string | RegExp) => screen.findByRole('option', { name })
const pick = async (opener: string, name: string | RegExp) => {
  await press(opener)
  await clickFound(option(name))
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
}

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

const openIn = (...events: string[]) => {
  haveEvents(...events)
  return mount()
}
// Beside what the project has tried already.
const openBeside = async (...events: string[]) => {
  const store = await openIn(...events)
  await press(OPEN_FORM)
  return store
}

const COME_BACK =
  'Pug checks whether people who do it on their first day come back in the second week more often than similar people.'
const reach = (what: string) =>
  `Pug checks whether visitors who do it reach “${what}” later that day more often than similar visitors.`

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveIdeas()
  haveVisitors(1000)
  seen()
  goalsRPC.preview.mockResolvedValue(create(PreviewResponseSchema, { counts: counts(3912n, 40n) }))
  ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: INVITED }))
})

describe('an idea in an app', () => {
  it('starts on an event and on coming back', async () => {
    have(PRICING)
    await openIn(...APP)
    expect(large().textContent).toBe('What do you think brings people back?')
    expect(chosen()).toBe('People coming back')
    expect(button('Event').getAttribute('aria-pressed')).toBe('true')
    expect(said()).toBe(COME_BACK)
    expect(canTest()).toBe(false)
  })

  it('is written down with its event, and is large then', async () => {
    haveIdeas(EXPORTED)
    await openBeside(...APP)
    await pick('Pick an event', 'Friend invited')
    expect(button('Friend invited')).toBeTruthy()
    haveIdeas(EXPORTED, INVITED)
    await press(TEST_IT)

    expect(ideasRPC.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), HEADERS)
    expect(sent()).toEqual({
      event: plainEvent(create(EventFilterSchema, { kind: 'friend_invited' })),
      to: 'secondWeekReturn',
    })
    expect(form()).toBeNull()
    expect(large().textContent).toBe('Friend invited')
    expect(document.activeElement).toBe(large())
    expect(window.location.search).toBe('?idea=i1')
  })
})

describe('an idea on a website', () => {
  it('starts on a page and on the first goal', async () => {
    have(CALL, PRICING)
    seen('/docs')
    await openIn(...SITE)
    expect(large().textContent).toBe('What do you think leads to “Call us”?')
    expect(button('Page').getAttribute('aria-pressed')).toBe('true')
    await pick('Pick a page', '/docs')
    expect(said()).toBe(reach('Call us'))
    await press(TEST_IT)
    expect(sent()).toEqual({
      event: plainEvent(pageEvent('/docs', '/docs/')),
      to: plainEvent(buttonEvent('Book a call')),
    })
  })

  it('starts on coming back where there is no goal', async () => {
    seen('/docs')
    await openIn(...SITE)
    await pick('Pick a page', '/docs')
    expect(said()).toBe(COME_BACK)
    expect(canTest()).toBe(true)
  })

  // The choice above and the one in the sentence are the same.
  it('goes on with another choice, wherever that is made', async () => {
    have(CALL)
    seen('Watch the tour')
    await openIn(...SITE)
    await press('Button')
    await pick('Pick a button', 'Watch the tour')
    await press('People coming back')
    expect(large().textContent).toBe('What do you think brings people back?')
    expect(said()).toBe(COME_BACK)

    await pick('come back in the second week', 'Call us')
    expect(chosen()).toBe('Call us')
    expect(said()).toBe(reach('Call us'))
    expect(button('Watch the tour')).toBeTruthy()
  })

  // What was filled in would be gone.
  it('stays where somebody got to another choice, and Cancel leads to them', async () => {
    have(CALL)
    seen('Watch the tour')
    await openIn(...SITE)
    await press('Button')
    await pick('Pick a button', 'Watch the tour')
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

    haveJourneys(MIRA)
    await press('People coming back')
    expect(button('Watch the tour')).toBeTruthy()

    await press('Cancel')
    expect(form()).toBeNull()
    expect(screen.getByRole('link', { name: 'Mira Lund' })).toBeTruthy()
  })
})

// What was filled in would be gone.
it('stays when its sentence goes on to what has ideas already', async () => {
  have(CALL)
  haveIdeas(INVITED)
  await openIn(...APP)
  await press('Call us')
  await pick('Pick an event', 'Report exported')
  await pick('reach “Call us”', 'come back in the second week')
  expect(large().textContent).toBe('What do you think brings people back?')
  expect(button('Report exported')).toBeTruthy()

  await press('Cancel')
  expect(large().textContent).toBe('Friend invited')
})

describe('what an idea can say', () => {
  it('offers coming back, each goal by its name, and any other event in words', async () => {
    have(PRICING, goal({ id: 'g4', displayName: 'Paid', event: { kind: 'paid' } }))
    await openIn('page_view', 'paid', 'signup', 'tour_finished')
    await press('reach “Pricing”')
    await option('come back in the second week')
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'come back in the second week',
      'Pricing',
      'Paid',
      'Open a pagepage_view',
      'Create an accountsignup',
      // Its own name says the same.
      'Tour finished',
    ])
  })

  it('has an event that is no goal among the choices as long as it is picked', async () => {
    haveIdeas(EXPORTED)
    await openBeside(...APP)
    await pick('come back in the second week', 'Paid')
    expect(chosen()).toBe('Paid')
    expect(large().textContent).toBe('What do you think leads to “Paid”?')

    await press('Cancel')
    expect(chosen()).toBe('People coming back')
    expect(screen.queryByRole('button', { name: 'Paid' })).toBeNull()
  })

  it('leaves out what it is about, and says so when both are the same', async () => {
    await openIn(...APP)
    await pick('Pick an event', 'Friend invited')
    await press('come back in the second week')
    await option('Paid')
    expect(screen.queryByRole('option', { name: 'Friend invited' })).toBeNull()
    await clickFound(option('Paid'))
    expect(said()).toBe(reach('Paid'))

    await pick('Friend invited', 'Paid')
    expect(inForm().getByText('An idea needs two different things.')).toBeTruthy()
    expect(canTest()).toBe(false)
  })

  // Whoever wrote the code looks for the name in it, and everybody else for what people do.
  it('finds an event by what people do, and by its own name', async () => {
    await openIn('app_open', 'signup', 'wishlist_added', 'tour_finished')
    await press('Pick an event')
    await option(/Create an account/)
    const find = async (text: string) => {
      fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: text } })
      await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
      return screen.getByRole('option').textContent
    }
    expect(await find('account')).toBe('Create an accountsignup')
    expect(await find('signup')).toBe('Create an accountsignup')
    expect(await find('tour_f')).toBe('Tour finished')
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
    await pick('Pick an event', 'Ordered')

    fireEvent.click(await screen.findByText('Filter'))
    expect(await screen.findByText('amount')).toBeTruthy()
    expect(screen.queryByText('company')).toBeNull()
  })

  // Whoever saw that would go on until one fits.
  it('says how many did it, and never how many got there', async () => {
    await openIn(...APP)
    await pick('Pick an event', 'Friend invited')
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
    await pick('Pick an event', 'Friend invited')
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
    await pick('Pick an event', 'Friend invited')
    expect(await screen.findByText('3,912 people did this in the last 30 days.')).toBeTruthy()
    translatePage(status())

    goalsRPC.preview.mockReturnValue(held().call)
    await pick('Friend invited', 'Report exported')
    expect(status().textContent).toBe('')
  })
})

it('marks all of its text', async () => {
  have(CALL)
  haveEvents(...APP, 'signup')
  speakTestLanguage()
  await mount()
  await pick(wide('Pick an event'), 'Friend invited')
  await press(wide('come back in the second week'))
  await option('Call us')
  expect(await screen.findByText(wide('people did this in the last 30 days.'), { exact: false })).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})

describe('writing it down', () => {
  const filled = async () => {
    haveIdeas(EXPORTED)
    const store = await openBeside(...APP)
    await pick('Pick an event', 'Friend invited')
    return store
  }

  it('leads to the one that says the same already', async () => {
    haveIdeas(EXPORTED, INVITED)
    await openBeside(...APP)
    await pick('Pick an event', 'Friend invited')
    await press(TEST_IT)
    expect(large().textContent).toBe('Friend invited')
    expect(screen.getAllByText('Friend invited')).toHaveLength(1)
    expect(ideasRPC.test).not.toHaveBeenCalled()
  })

  it('shows it large while it is tested, whatever else is worth trying', async () => {
    haveIdeas(INVITED)
    await openBeside(...APP)
    await pick('Pick an event', 'Report exported')
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: UNTESTED }))
    ideasRPC.test.mockReturnValue(held().call)
    haveIdeas(INVITED, UNTESTED)
    await press(TEST_IT)
    expect(large().textContent).toBe('Tour finished')
    expect(screen.getByText('Testing')).toBeTruthy()
  })

  it('keeps what was filled in when it is refused, and says why', async () => {
    await filled()
    ideasRPC.create.mockRejectedValue(refusedBecause('IDEA_LIMIT_REACHED', Code.FailedPrecondition))
    await press(TEST_IT)
    expect(screen.getByRole('alert').textContent).toBe(
      'A project can have at most 50 ideas. Delete one to add another.',
    )
    expect(button('Friend invited')).toBeTruthy()
    expect(canTest()).toBe(true)
  })

  it('is sent once, however often it is pressed', async () => {
    await filled()
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    await press(TEST_IT)
    await act(async () => fireEvent.submit(form() as HTMLElement))
    expect(ideasRPC.create).toHaveBeenCalledOnce()
    // And can't be left while it is on its way.
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape' })
    expect(form()).toBeTruthy()
    await written.land(create(CreateResponseSchema, { idea: INVITED }))
    expect(form()).toBeNull()
  })

  // A server can leave it out.
  it.each([
    ['nobody got there', [], openIn],
    ['the form took the place of people', [MIRA], openBeside],
  ])('waits for the list where the answer does not say which idea it is, and %s', async (_, journeys, open) => {
    haveJourneys(...journeys)
    await open(...APP)
    await pick('Pick an event', 'Friend invited')
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema))
    const list = held()
    ideasRPC.list.mockReturnValue(list.call)
    await press(TEST_IT)
    expect(button('Friend invited')).toBeTruthy()
    expect(canTest()).toBe(false)

    await list.land(ideasAnswer([INVITED]))
    expect(form()).toBeNull()
    expect(large().textContent).toBe('Friend invited')
  })

  it('can be pressed again where that list fails too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await openIn(...APP)
    await pick('Pick an event', 'Friend invited')
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema))
    ideasRPC.list.mockRejectedValue(new ConnectError('no', Code.Unavailable))
    await press(TEST_IT)
    expect(button('Friend invited')).toBeTruthy()
    expect(canTest()).toBe(true)
  })

  it('changes nothing in another project that was opened by then', async () => {
    const store = await filled()
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    await press(TEST_IT)
    await act(async () => store.set(activeProjectAtom, globex))
    await written.land(create(CreateResponseSchema, { idea: INVITED }))
    expect(window.location.search).toBe('')
    expect(localStorage.getItem('pug:ideas::p2')).toBeNull()
  })

  it('leaves who has gone on to another idea by then where they are', async () => {
    await filled()
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    await press(TEST_IT)
    await press('Report exported')
    await written.land(create(CreateResponseSchema, { idea: INVITED }))
    expect(large().textContent).toBe('Report exported')
    expect(window.location.search).toBe('?idea=i2')
  })

  // The form stays for another choice, and it is still what they wait for.
  it('leads to it all the same where another choice was pressed meanwhile', async () => {
    have(CALL)
    haveIdeas(EXPORTED)
    await openIn(...APP)
    await press('Call us')
    await pick('Pick an event', 'Friend invited')
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    await press(TEST_IT)
    await press('People coming back')
    const invited = idea({ ...INVITED, outcome: reaching(buttonEvent('Book a call')) })
    haveIdeas(EXPORTED, invited)
    await written.land(create(CreateResponseSchema, { idea: invited }))
    expect(chosen()).toBe('Call us')
    expect(large().textContent).toBe('Friend invited')
  })

  it('is left with Escape or Cancel, and nothing is written', async () => {
    await filled()
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape' })
    expect(form()).toBeNull()
    expect(large().textContent).toBe('Nothing stands out yet')
    expect(document.activeElement).toBe(button(OPEN_FORM))

    await press(OPEN_FORM)
    await press('Cancel')
    expect(form()).toBeNull()
    expect(ideasRPC.create).not.toHaveBeenCalled()
  })

  it('brings back what was large before it', async () => {
    haveIdeas(INVITED, EXPORTED)
    window.history.replaceState(null, '', '/p/p1/ideas?open=i2')
    await openBeside(...APP)
    await press('Cancel')
    expect(large().textContent).toBe('Report exported')
    expect(button('Hide how Pug knows').getAttribute('aria-expanded')).toBe('true')
  })

  // There is nothing behind it.
  it('stays where there is no idea yet', async () => {
    await openIn(...APP)
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    fireEvent.keyDown(form() as HTMLElement, { key: 'Escape' })
    expect(form()).toBeTruthy()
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
    await press(TEST_IT)
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})
