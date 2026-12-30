import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  CreateResponseSchema,
  GoalView,
  PreviewResponseSchema,
  UpdateResponseSchema,
} from '@/api/genproto/shared/goals/v1/goals_pb'
import { GetPropertyValuesResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { COMPOSING } from '@/test/composing'
import { buttonEvent, pageEvent, plainEvent } from '@/test/goal-events'
import {
  answer,
  CALL,
  counts,
  globex,
  goal,
  HEADERS,
  have,
  held,
  mount,
  PAID,
  PRICING,
  suggest,
  uncounted,
} from '@/test/goals'
import { goalsRPC, insightsRPC, trackFeature } from '@/test/goals-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { tap } from '@/test/tap'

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
const openNew = async () => {
  await screen.findByText(/No goals yet/)
  await press('New goal')
}
const nameField = () => screen.getByLabelText<HTMLInputElement>('Name')
const nameIt = (name: string) => fireEvent.change(nameField(), { target: { value: name } })
const form = () => screen.queryByRole('form')
// Base UI's buttons that keep the focus say so with aria-disabled.
const canSave = () => button('Save').getAttribute('aria-disabled') !== 'true' && !button('Save').disabled

// Types a page or a button in the menu `opener` opens.
const type = async (opener: string, value: string) => {
  await press(opener)
  const input = await screen.findByPlaceholderText('Type a value...')
  fireEvent.change(input, { target: { value } })
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
  await waitFor(() => expect(screen.queryByPlaceholderText('Type a value...')).toBeNull())
}

const clickElsewhere = () => {
  fireEvent.pointerDown(document.body)
  fireEvent.click(document.body)
}

const previewOf = (visitors: bigint, after = visitors) =>
  create(PreviewResponseSchema, { counts: counts(visitors, after) })
const eventSentBy = (call: { mock: { calls: unknown[][] } }) =>
  plainEvent(create(EventFilterSchema, (call.mock.calls[0][0] as { event: EventFilter }).event))

beforeEach(() => {
  vi.resetAllMocks()
  have()
  suggest()
  goalsRPC.preview.mockResolvedValue(previewOf(33n))
  goalsRPC.create.mockResolvedValue(create(CreateResponseSchema, {}))
  goalsRPC.update.mockResolvedValue(create(UpdateResponseSchema, {}))
  goalsRPC.delete.mockResolvedValue({})
  insightsRPC.getPropertyValues.mockResolvedValue(create(GetPropertyValuesResponseSchema, { values: [] }))
  insightsRPC.getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
    create(GetFilterSchemaResponseSchema, {
      events: [
        { name: 'page_view', count: 320n },
        { name: 'signup', count: 41n },
        { name: 'checkout', count: 9n },
      ],
      customPropertyKeys: eventKind ? [{ name: 'plan' }] : [],
      profilePropertyKeys: [{ name: 'company' }],
    }),
  )
})

describe('a new goal', () => {
  it('counts a typed page under both forms of its path, and is named by it', async () => {
    await mount()
    await openNew()
    expect(canSave()).toBe(false)

    await type('Pick a page', 'pricing')
    expect(nameField().value).toBe('/pricing')
    have(PRICING)
    await press('Save')

    expect(goalsRPC.create).toHaveBeenCalledExactlyOnceWith(
      { displayName: '/pricing', event: expect.anything() },
      HEADERS,
    )
    expect(eventSentBy(goalsRPC.create)).toEqual(plainEvent(pageEvent('/pricing', '/pricing/')))
    expect(form()).toBeNull()
    expect(await screen.findByText('33 visitors')).toBeTruthy()
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'goals.add', featureName: 'Add a goal' })
  })

  it('picks a button from the ones people press', async () => {
    insightsRPC.getPropertyValues.mockResolvedValue(
      create(GetPropertyValuesResponseSchema, { values: ['Start free', 'Book a call'] }),
    )
    await mount()
    await openNew()
    await press('Button')
    await press('Pick a button')

    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Book a call' })))

    // Picking closes the menu: only typing goes on.
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
    expect(insightsRPC.getPropertyValues).toHaveBeenCalledWith(
      { propertyKey: 'text', source: PropertySource.CUSTOM, eventKind: 'click' },
      HEADERS,
    )
    expect(nameField().value).toBe('Book a call')
    await press('Save')
    expect(eventSentBy(goalsRPC.create)).toEqual(plainEvent(buttonEvent('Book a call')))
  })

  it.each([
    ['page', 'Page', '/'],
    ['button', 'Button', 'Start free '],
  ])("draws an emoji in a picked %s as the app's own", async (kind, label, start) => {
    await mount()
    await openNew()
    await press(label)
    await type(`Pick a ${kind}`, `${start}${String.fromCodePoint(0x1f680)}`)
    expect(form()?.querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f680.svg')
  })

  it.each([
    ['Page', 'Pick a page', 'https://acme.example/caf%C3%A9/?ref=x', '/café', pageEvent('/café', '/café/')],
    ['Button', 'Pick a button', ' Start   free ', 'Start free', buttonEvent('Start free')],
  ])('reads what was typed for a %s the way pug stores it', async (kind, opener, typed, name, event) => {
    await mount()
    await openNew()
    await press(kind)

    await type(opener, typed)

    expect(nameField().value).toBe(name)
    await press('Save')
    expect(eventSentBy(goalsRPC.create)).toEqual(plainEvent(event))
  })

  // Read as typed, it would end at the question mark.
  it('takes a pick from the list as it is, and opening the menu again changes nothing', async () => {
    insightsRPC.getPropertyValues.mockResolvedValue(create(GetPropertyValuesResponseSchema, { values: ['/what?'] }))
    await mount()
    await openNew()
    await press('Pick a page')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: '/what?' })))
    expect(button('/what?')).toBeTruthy()

    await press('/what?')
    await screen.findByPlaceholderText('Type a value...')
    await act(async () => clickElsewhere())

    await waitFor(() => expect(screen.queryByPlaceholderText('Type a value...')).toBeNull())
    await press('Save')
    expect(eventSentBy(goalsRPC.create)).toEqual(plainEvent(pageEvent('/what?', '/what?/')))
  })

  it('lists a page once, though it is seen with a slash at its end and without', async () => {
    insightsRPC.getPropertyValues.mockResolvedValue(
      create(GetPropertyValuesResponseSchema, { values: ['/pricing/', '/', '/pricing'] }),
    )
    await mount()
    await openNew()
    await press('Pick a page')

    await screen.findByRole('option', { name: '/pricing' })
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['/pricing', '/'])
  })

  it('takes what was typed when you go on elsewhere, but not on Escape', async () => {
    await mount()
    await openNew()
    const typeAndLeave = async (value: string, leave: (input: HTMLElement) => void) => {
      await press(screen.queryByRole('button', { name: 'Pick a page' }) ? 'Pick a page' : '/pricing')
      const input = await screen.findByPlaceholderText('Type a value...')
      fireEvent.change(input, { target: { value } })
      await act(async () => leave(input))
      await waitFor(() => expect(screen.queryByPlaceholderText('Type a value...')).toBeNull())
    }

    await typeAndLeave('/plans', input => fireEvent.keyDown(input, { key: 'Escape' }))
    expect(button('Pick a page')).toBeTruthy()

    await typeAndLeave('/pricing', clickElsewhere)
    expect(button('/pricing')).toBeTruthy()
  })

  // The server refuses a goal that goes by who somebody is.
  it('picks an event, and narrows it by its own properties alone', async () => {
    await mount()
    await openNew()
    await press('Event')
    await act(async () =>
      fireEvent.click(
        within(form() as HTMLElement).getByText('Event', { selector: 'button *, button:not([aria-pressed])' }),
      ),
    )
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /signup/ })))
    expect(nameField().value).toBe('Signup')

    fireEvent.click(await screen.findByText('Filter'))
    expect(await screen.findByText('plan')).toBeTruthy()
    expect(screen.queryByText('company')).toBeNull()
    fireEvent.click(screen.getByText('plan'))
    fireEvent.click(screen.getByText('is set'))
    await press('Save')

    const event = eventSentBy(goalsRPC.create)
    expect(event.kind).toBe('signup')
    expect(event.filters.map(filter => filter.property)).toEqual(['plan'])
  })

  it('keeps what was picked when its kind is pressed again', async () => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    await press('Page')

    expect(button('/pricing')).toBeTruthy()
    expect(canSave()).toBe(true)
  })

  it('keeps the name you typed, whatever you pick after it', async () => {
    await mount()
    await openNew()
    nameIt('  Saw   the prices ')
    await type('Pick a page', '/pricing')

    await press('Save')

    expect(goalsRPC.create.mock.calls[0][0].displayName).toBe('Saw the prices')
  })

  it("can't be saved without a name", async () => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    expect(canSave()).toBe(true)

    nameIt('   ')

    expect(canSave()).toBe(false)
    fireEvent.submit(form() as HTMLElement)
    expect(goalsRPC.create).not.toHaveBeenCalled()
  })

  // The server counts characters, and a field's own limit counts an emoji as two.
  it('has a name of at most 40 characters', async () => {
    const longest = `${'a'.repeat(39)}🚀`
    await mount()
    await openNew()

    nameIt(`${longest} and more`)

    expect(nameField().value).toBe(longest)
    expect(nameField().hasAttribute('maxlength')).toBe(false)
  })

  // Cutting a word that is still being composed would end that.
  it('has its name cut once an input method is done', async () => {
    const typed = `${'a'.repeat(38)}こんにちは`
    await mount()
    await openNew()

    fireEvent.input(nameField(), { target: { value: typed }, isComposing: true })
    expect(nameField().value).toBe(typed)

    fireEvent.compositionEnd(nameField())
    expect(nameField().value).toBe(`${'a'.repeat(38)}こん`)
  })

  it('is sent once, however often Save is pressed', async () => {
    const save = held()
    goalsRPC.create.mockReturnValue(save.call)
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    await press('Save')
    await press('Save')
    fireEvent.submit(form() as HTMLElement)
    expect(goalsRPC.create).toHaveBeenCalledOnce()
    // Another pick would be lost when the form closes.
    expect(screen.getByRole<HTMLFieldSetElement>('group', { name: 'What counts' }).disabled).toBe(true)

    // Nor does Escape close it: the answer has to have somewhere to go.
    fireEvent.keyDown(nameField(), { key: 'Escape' })
    expect(form()).toBeTruthy()
    await save.land(create(CreateResponseSchema, {}))
    expect(form()).toBeNull()
  })
})

describe('the kind that a new goal starts as', () => {
  const sent = (...names: string[]) =>
    create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 5n })) })
  const kind = () => within(form() as HTMLElement).getByRole('button', { pressed: true })

  it.each([
    ['an event in an app, which has no pages', ['screen_view', 'signup'], 'Event'],
    ['a page where there are some', ['signup', 'page_view'], 'Page'],
    ['a page before anything was sent', [], 'Page'],
  ])('is %s', async (_which, names, label) => {
    insightsRPC.getFilterSchema.mockResolvedValue(sent(...names))
    await mount()
    await openNew()

    expect(kind().textContent).toBe(label)
    expect(document.activeElement).toBe(kind())
    expect(canSave()).toBe(false)
  })

  it('is a page where the events failed to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    insightsRPC.getFilterSchema.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount()
    await openNew()
    expect(kind().textContent).toBe('Page')
  })

  // It would change under the hands of whoever has begun to fill it in.
  it('stays what it was when the events come in after it opened', async () => {
    const events = held()
    insightsRPC.getFilterSchema.mockReturnValue(events.call)
    await mount()
    await openNew()

    await events.land(sent('screen_view'))
    expect(kind().textContent).toBe('Page')

    await press('Cancel')
    await press('New goal')
    expect(kind().textContent).toBe('Event')
  })

  it("is a goal's own once there is one", async () => {
    insightsRPC.getFilterSchema.mockResolvedValue(sent('screen_view'))
    have(PRICING)
    await mount()
    await screen.findByText('33 visitors')
    await press('Edit Pricing')
    expect(kind().textContent).toBe('Page')
  })
})

describe('the count under the form', () => {
  it('says how many did it before anything is saved', async () => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    expect(
      await screen.findByText('33 visitors did this after arriving, in the last 30 days.', {}, { timeout: 3000 }),
    ).toBeTruthy()
    expect(goalsRPC.preview).toHaveBeenCalledExactlyOnceWith(
      { event: expect.anything() },
      expect.objectContaining(HEADERS),
    )
    expect(eventSentBy(goalsRPC.preview)).toEqual(plainEvent(pageEvent('/pricing', '/pricing/')))
    expect(goalsRPC.create).not.toHaveBeenCalled()
  })

  it("never shows an older pick's count for a newer one", async () => {
    const [first, second] = [held(), held()]
    goalsRPC.preview.mockReturnValueOnce(first.call).mockReturnValueOnce(second.call)
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    await waitFor(() => expect(goalsRPC.preview).toHaveBeenCalledTimes(1), { timeout: 3000 })
    await type('/pricing', '/plans')
    await waitFor(() => expect(goalsRPC.preview).toHaveBeenCalledTimes(2), { timeout: 3000 })

    await first.land(previewOf(33n))
    expect(screen.queryByText(/33 visitors/)).toBeNull()

    await second.land(previewOf(7n))
    expect(screen.getByText('7 visitors did this after arriving, in the last 30 days.')).toBeTruthy()
  })

  it('takes the last count away as soon as the pick changes', async () => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    await screen.findByText(/^33 visitors/, {}, { timeout: 3000 })

    goalsRPC.preview.mockReturnValue(held().call)
    await type('/pricing', '/plans')

    expect(screen.queryByText(/33 visitors/)).toBeNull()
  })

  it('takes it away on a page that a browser has translated, too', async () => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    await screen.findByText(/^33 visitors/, {}, { timeout: 3000 })
    translatePage(screen.getByRole('status'))

    goalsRPC.preview.mockReturnValue(held().call)
    await type('/pricing', '/plans')

    expect(screen.getByRole('status').textContent).toBe('')
  })

  // The server refuses a longer one, and says so only after the press.
  it('gives way to why a button is too long, which is never sent', async () => {
    await mount()
    await openNew()
    await press('Button')
    await type('Pick a button', 'a'.repeat(1025))

    expect(screen.getByRole('status').textContent).toBe('A value can be at most 1,024 characters')
    expect(canSave()).toBe(false)
    // Longer than the form waits before it asks.
    await act(() => new Promise(done => setTimeout(done, 500)))
    expect(goalsRPC.preview).not.toHaveBeenCalled()
  })

  it.each([
    [previewOf(0n), 'Nobody did this in the last 30 days.'],
    [
      previewOf(39n, 0n),
      '39 people opened this page, but all of them landed on it. Notes only count people who get there from another page.',
    ],
    [create(PreviewResponseSchema, {}), "Couldn't count it just now"],
  ])('says so when notes would have nothing to count', async (counted, sentence) => {
    goalsRPC.preview.mockResolvedValue(counted)
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    expect(await screen.findByText(sentence, {}, { timeout: 3000 })).toBeTruthy()
  })

  it('can fail, and the goal can still be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.preview.mockRejectedValue(new ConnectError('too slow', Code.DeadlineExceeded))
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    expect(await screen.findByText("Couldn't count it just now", {}, { timeout: 3000 })).toBeTruthy()

    await press('Save')

    expect(goalsRPC.create).toHaveBeenCalledOnce()
  })
})

describe('a refusal', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['GOAL_NAME_TAKEN', Code.AlreadyExists, 'A goal with this name already exists.'],
    // The server says which of two things is wrong with it.
    ['GOAL_EVENT_INVALID', Code.InvalidArgument, 'refused'],
  ])('of %s says why in the form, and leaves it as it was', async (reason, code, words) => {
    goalsRPC.create.mockRejectedValue(refusedBecause(reason, code))
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')
    nameIt('Prices')

    await press('Save')

    expect(screen.getByRole('alert').textContent).toBe(words)
    expect(nameField().value).toBe('Prices')
    expect(button('/pricing')).toBeTruthy()
    expect(trackFeature).not.toHaveBeenCalled()
  })

  // Somebody else set the last one, and the list now shows it.
  it('of a fourth goal leaves the form up, though there is no room for another', async () => {
    goalsRPC.create.mockRejectedValue(refusedBecause('GOAL_LIMIT_REACHED', Code.FailedPrecondition))
    await mount()
    await openNew()
    await type('Pick a page', '/plans')
    have(PRICING, CALL, PAID)

    await press('Save')

    expect(await screen.findByText('33 visitors')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('A project can have at most 3 goals.')
    expect(nameField().value).toBe('/plans')
  })
})

describe('changing a goal', () => {
  const openEdit = async (name: string) => {
    await screen.findByText(name)
    await press(`Edit ${name}`)
  }

  it('sends a new name alone, so what the form cannot draw stays', async () => {
    have(PAID)
    await mount()
    await openEdit('Paid')
    nameIt('Became a customer')

    await press('Save')

    expect(goalsRPC.update).toHaveBeenCalledExactlyOnceWith(
      { id: 'g3', etag: '2', displayName: 'Became a customer' },
      HEADERS,
    )
    expect(form()).toBeNull()
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'goals.change', featureName: 'Change a goal' })
  })

  it('sends a new event alone, and keeps its name', async () => {
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    await type('/pricing', '/plans')
    expect(nameField().value).toBe('Pricing')

    await press('Save')

    const [request] = goalsRPC.update.mock.calls[0]
    expect(request).toEqual({ id: 'g1', etag: '1', event: expect.anything() })
    expect(eventSentBy(goalsRPC.update)).toEqual(plainEvent(pageEvent('/plans', '/plans/')))
  })

  // The server keeps the spaces inside a name, which the form takes out of what is typed.
  it('leaves a name alone that nobody touched, however it is written', async () => {
    have(goal({ ...PRICING, displayName: 'Our  prices' }))
    await mount()
    await openEdit('Our prices')
    await type('/pricing', '/plans')

    await press('Save')

    expect(goalsRPC.update.mock.calls[0][0]).toEqual({ id: 'g1', etag: '1', event: expect.anything() })
  })

  it('keeps every other filter when one is taken off', async () => {
    have(PAID)
    await mount()
    await openEdit('Paid')
    const plan = within(form() as HTMLElement)
      .getByText('plan')
      .closest('.h-7') as HTMLElement
    await act(async () => fireEvent.click([...plan.querySelectorAll('button')].at(-1) as HTMLElement))

    await press('Save')

    const [, country] = plainEvent(PAID.event as EventFilter).filters
    expect(eventSentBy(goalsRPC.update)).toEqual({ kind: 'signup', filters: [country] })
  })

  it('shows the count it has, and asks for another only once the event changes', async () => {
    have(PRICING)
    await mount()
    await screen.findByText('33 visitors')
    await openEdit('Pricing')
    expect(screen.getByText('33 visitors did this after arriving, in the last 30 days.')).toBeTruthy()
    // Longer than the form waits before it asks.
    await act(() => new Promise(done => setTimeout(done, 500)))
    expect(goalsRPC.preview).not.toHaveBeenCalled()

    goalsRPC.preview.mockResolvedValue(previewOf(7n))
    await type('/pricing', '/plans')

    expect(
      await screen.findByText('7 visitors did this after arriving, in the last 30 days.', {}, { timeout: 3000 }),
    ).toBeTruthy()
    expect(goalsRPC.preview).toHaveBeenCalledOnce()
  })

  it('shows the count that comes in after it was opened', async () => {
    const counted = held()
    goalsRPC.list.mockImplementation(async ({ view }: { view: GoalView }) =>
      view === GoalView.BASIC ? uncounted([PRICING]) : counted.call,
    )
    await mount()
    await openEdit('Pricing')

    await counted.land(answer([PRICING]))

    expect(screen.getByRole('status').textContent).toBe('33 visitors did this after arriving, in the last 30 days.')
  })

  it("shows the goal's own event again on the way back to its kind", async () => {
    have(PRICING)
    await mount()
    await openEdit('Pricing')

    await press('Button')
    expect(canSave()).toBe(false)
    await press('Page')

    expect(button('/pricing')).toBeTruthy()
    expect(canSave()).toBe(true)
  })

  it('sends nothing when nothing changed', async () => {
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    nameIt('Prices')
    nameIt('Pricing')

    await press('Save')

    expect(form()).toBeNull()
    expect(goalsRPC.update).not.toHaveBeenCalled()
  })

  // Another event may not have the properties they name.
  it('drops the filters along with the event they were for', async () => {
    have(PAID)
    await mount()
    await openEdit('Paid')
    await press('signup')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /checkout/ })))

    await press('Save')

    expect(eventSentBy(goalsRPC.update)).toEqual({ kind: 'checkout', filters: [] })
  })

  // The server leaves out the empty value that the app writes beside a list, and it is the same event.
  it('sends nothing when the same event is picked again', async () => {
    have(PAID)
    await mount()
    await openEdit('Paid')
    await press('signup')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /signup/ })))

    await press('Save')

    expect(form()).toBeNull()
    expect(goalsRPC.update).not.toHaveBeenCalled()
  })

  // A save that put the old name back would undo somebody else's.
  it.each([
    ['', () => {}],
    [
      ', though the old name was typed again',
      () => {
        nameIt('Prices')
        nameIt('Pricing ')
      },
    ],
  ])('takes on what somebody else changed, and saves over that%s', async (_, alsoType) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    await type('/pricing', '/plans')
    alsoType()
    goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))
    have(goal({ ...PRICING, displayName: 'Saw prices', etag: '2' }))

    await press('Save')

    expect(screen.getByRole('alert').textContent).toBe('This goal changed since you opened it.')
    expect(nameField().value).toBe('Saw prices')
    expect(button('/plans')).toBeTruthy()

    await press('Save')
    expect(goalsRPC.update).toHaveBeenLastCalledWith({ id: 'g1', etag: '2', event: expect.anything() }, HEADERS)
    expect(form()).toBeNull()
  })

  // Until the goals have been read again, the list has the one that was just refused.
  it('takes on what somebody else changed only once that is there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    await type('/pricing', '/plans')
    goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))
    const again = held()
    goalsRPC.list.mockReturnValue(again.call)

    await press('Save')
    expect(screen.queryByRole('alert')).toBeNull()

    await again.land({ goals: [goal({ ...PRICING, displayName: 'Saw prices', etag: '2' })] })
    expect(screen.getByRole('alert').textContent).toBe('This goal changed since you opened it.')
    expect(nameField().value).toBe('Saw prices')
  })

  it("keeps somebody else's event when the menu was only opened and left", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    await type('/pricing', '/pricing')
    nameIt('Prices')
    goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))
    have(goal({ ...PRICING, event: pageEvent('/plans', '/plans/'), etag: '2' }))

    await press('Save')
    expect(button('/plans')).toBeTruthy()

    await press('Save')
    expect(goalsRPC.update).toHaveBeenLastCalledWith({ id: 'g1', etag: '2', displayName: 'Prices' }, HEADERS)
  })

  it("keeps somebody else's event when the old one was picked again", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PAID)
    await mount()
    await openEdit('Paid')
    await press('signup')
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /signup/ })))
    nameIt('Became a customer')
    goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))
    have(goal({ ...PAID, event: create(EventFilterSchema, { kind: 'checkout' }), etag: '3' }))

    await press('Save')
    expect(button('checkout')).toBeTruthy()

    await press('Save')
    expect(goalsRPC.update).toHaveBeenLastCalledWith({ id: 'g3', etag: '3', displayName: 'Became a customer' }, HEADERS)
  })

  // Any save reads all the rows again. With the etag of that, this one would replace somebody else's event unwarned.
  it.each([
    [
      'the save of another row',
      async () => {
        await press('Edit Call us')
        const call = within(screen.getAllByRole('form')[1])
        fireEvent.change(call.getByLabelText('Name'), { target: { value: 'Book a call' } })
        await act(async () => fireEvent.click(call.getByRole('button', { name: 'Save' })))
      },
    ],
    [
      'a failed save of its own',
      async () => {
        goalsRPC.update.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
        await press('Save')
      },
    ],
  ])('is told of a change that came in with %s, before it saves over it', async (_, readAgain) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    have(PRICING, CALL)
    await mount()
    await openEdit('Pricing')
    await type('/pricing', '/plans')
    have(goal({ ...PRICING, event: pageEvent('/tour', '/tour/'), etag: '2' }), CALL)
    await readAgain()
    goalsRPC.update.mockRejectedValueOnce(refusedBecause('GOAL_CHANGED', Code.Aborted))

    await press('Save')

    expect(goalsRPC.update).toHaveBeenLastCalledWith({ id: 'g1', etag: '1', event: expect.anything() }, HEADERS)
    expect(screen.getByRole('alert').textContent).toBe('This goal changed since you opened it.')

    await press('Save')
    expect(goalsRPC.update).toHaveBeenLastCalledWith({ id: 'g1', etag: '2', event: expect.anything() }, HEADERS)
  })

  it('goes with a goal that somebody else removed, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const shown = vi.spyOn(toast, 'error').mockImplementation(() => '')
    have(PRICING)
    await mount()
    await openEdit('Pricing')
    nameIt('Prices')
    goalsRPC.update.mockRejectedValue(refusedBecause('GOAL_NOT_FOUND', Code.NotFound))
    have()

    await press('Save')

    expect(shown).toHaveBeenCalledExactlyOnceWith('This goal was removed.')
    expect(form()).toBeNull()
    expect(screen.getByText(/No goals yet/)).toBeTruthy()
  })
})

describe('removing a goal', () => {
  it('asks once in its own button', async () => {
    have(PRICING, CALL)
    await mount()
    await screen.findByText('Pricing')

    await press('Remove Pricing')
    expect(goalsRPC.delete).not.toHaveBeenCalled()
    have(CALL)
    await press('Remove?')

    expect(goalsRPC.delete).toHaveBeenCalledExactlyOnceWith({ id: 'g1', etag: '1' }, HEADERS)
    expect(screen.queryByText('Pricing')).toBeNull()
    expect(screen.getByText('Call us')).toBeTruthy()
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'goals.remove', featureName: 'Remove a goal' })
  })

  // Both beside each other would stand over the count.
  it('takes the room of the pencil in a narrow window as it asks', async () => {
    have(PRICING)
    await mount()
    await screen.findByText('Pricing')
    expect(button('Edit Pricing').className).not.toContain('max-lg:hidden')

    await press('Remove Pricing')
    expect(button('Edit Pricing').className).toContain('max-lg:hidden')
  })

  it.each([
    ['the pointer leaves the row', () => fireEvent.mouseLeave(screen.getByText('Pricing').closest('tbody') as Element)],
    ['something else is tapped', () => tap(screen.getByText('Last 30 days'))],
  ])('stops asking once %s', async (_, leave) => {
    have(PRICING)
    await mount()
    await screen.findByText('Pricing')
    await press('Remove Pricing')

    leave()

    expect(screen.queryByRole('button', { name: 'Remove?' })).toBeNull()
    expect(button('Remove Pricing')).toBeTruthy()
  })

  // The pencil is back by the time the focus moves, so Shift and Tab lead to it.
  it.each(['Escape', 'Tab'])('stops asking on %s, too', async key => {
    have(PRICING)
    await mount()
    await screen.findByText('Pricing')
    await press('Remove Pricing')

    fireEvent.keyDown(button('Remove?'), { key })

    expect(button('Remove Pricing')).toBeTruthy()
    expect(button('Edit Pricing').className).not.toContain('max-lg:hidden')
  })

  it('says why it was refused, and shows the goal as it is now', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const shown = vi.spyOn(toast, 'error').mockImplementation(() => '')
    have(PRICING)
    await mount()
    await screen.findByText('Pricing')
    goalsRPC.delete.mockRejectedValue(refusedBecause('GOAL_CHANGED', Code.Aborted))
    await press('Remove Pricing')
    have(goal({ ...PRICING, displayName: 'Saw prices', etag: '2' }))

    await press('Remove?')

    expect(shown).toHaveBeenCalledExactlyOnceWith('This goal changed since you opened it.')
    expect(screen.getByText('Saw prices')).toBeTruthy()
    expect(button('Remove Saw prices')).toBeTruthy()
    expect(trackFeature).not.toHaveBeenCalled()
  })
})

describe('leaving the form', () => {
  it.each([
    ['Cancel', () => fireEvent.click(button('Cancel'))],
    ['Escape', () => fireEvent.keyDown(nameField(), { key: 'Escape' })],
  ])('saves nothing on %s, and gives the focus back', async (_, leave) => {
    await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    await act(async () => void leave())

    expect(form()).toBeNull()
    expect(goalsRPC.create).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('New goal'))
  })

  // An input method has an Escape of its own, which only drops what it was composing.
  describe.each(COMPOSING)('takes more than the Escape that ends %s', (_, composing) => {
    it('in the name', async () => {
      await mount()
      await openNew()
      await act(async () => fireEvent.keyDown(nameField(), { key: 'Escape', ...composing }))
      expect(form()).toBeTruthy()
    })

    it('in a menu', async () => {
      await mount()
      await openNew()
      await press('Pick a page')
      const input = await screen.findByPlaceholderText('Type a value...')
      await act(async () => fireEvent.keyDown(input, { key: 'Escape', ...composing }))
      expect(form()).toBeTruthy()
    })
  })

  // The first closes the menu and goes no further, though React would send it up to the form.
  it('takes two presses of Escape from an open menu', async () => {
    await mount()
    await openNew()
    await press('Pick a page')
    const input = await screen.findByPlaceholderText('Type a value...')

    await act(async () => fireEvent.keyDown(input, { key: 'Escape' }))

    await waitFor(() => expect(screen.queryByPlaceholderText('Type a value...')).toBeNull())
    expect(form()).toBeTruthy()
  })

  it("never takes one project's draft to the next", async () => {
    const store = await mount()
    await openNew()
    await type('Pick a page', '/pricing')

    await act(async () => store.set(activeProjectAtom, globex))

    expect(await screen.findByText(/No goals yet/)).toBeTruthy()
    expect(form()).toBeNull()
  })
})

it.each([
  ['Page', 'Pick a page', '/pricing'],
  ['Button', 'Pick a button', 'Book a call'],
])('keeps the %s picked as it is for a page translator', async (kind, opener, picked) => {
  await mount()
  await openNew()
  await press(kind)
  await type(opener, picked)

  expect(button(picked).querySelector('[translate="no"]')?.textContent).toBe(picked)
})

// Its menu is drawn outside <main>, whose mark keeps what people click there out of Pug's own analytics.
it("keeps a project's pages and buttons out of our own analytics", async () => {
  await mount()
  await openNew()
  await press('Pick a page')

  const input = await screen.findByPlaceholderText('Type a value...')
  expect(input.closest('[data-pug-no-capture]')).toBeTruthy()
})
