import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  CreateResponseSchema,
  ListResponseSchema,
  PreviewResponseSchema,
  type SavedEvent,
  SavedEventSchema,
  UpdateResponseSchema,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { ensureSavedEventsAtom, savedEventsAtom } from '@/data/saved-events.atoms'
import { createEntry } from '@/hooks/use-event-filters'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { clickFound } from '@/test/click-found'
import { COMPOSING } from '@/test/composing'
import { rows } from '@/test/event-picker'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { OLD_TRIAL, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { insightsRPC, savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { createFilter } from './filter-model'
import { SavedEventForm } from './saved-event-form'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { insightsRPC, savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom(insightsRPC), savedEventsRPCAtom: atom(savedEventsRPC) }
})
vi.mock('@/analytics/pug', () => ({ trackFeature: vi.fn() }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const counts = (events: number, users: number) => ({ eventCount: BigInt(events), userCount: BigInt(users) })
const previewOf = (total: [number, number], events: [number, number][], both = 0) =>
  create(PreviewResponseSchema, {
    total: counts(...total),
    events: events.map(each => counts(...each)),
    overlappingUserCount: BigInt(both),
  })
const WELCOME = createFilter('$pathname', PropertySource.AUTO, FilterOperator.EQUALS, '/welcome')
const PRO = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
const visit = (...filters: ReturnType<typeof createFilter>[]) => createEntry('page_view', { filters })

const form = () => screen.getByRole('form')
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const nameField = () => screen.getByLabelText<HTMLInputElement>('Name')
const nameIt = (value: string) => fireEvent.change(nameField(), { target: { value } })
const canSave = () => button('Save').getAttribute('aria-disabled') !== 'true'
const addEvent = async (name: string) => {
  fireEvent.click(within(form()).getByText('Event'))
  await clickFound(screen.findByRole('option', { name: new RegExp(name) }))
}
const lines = () =>
  within(form())
    .queryAllByRole('listitem')
    .map(({ textContent }) => textContent)
const asked = () =>
  savedEventsRPC.preview.mock.calls.map(([{ events }]) => events.map(({ kind }: { kind: string }) => kind))

const open = async (props: Partial<ComponentProps<typeof SavedEventForm>> = {}, known: SavedEvent[] = []) => {
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: known }))
  const onClose = vi.fn()
  const onSaved = vi.fn()
  const store = createStore()
  // Whatever it is opened from has read them.
  await store.set(ensureSavedEventsAtom)
  render(
    <Provider store={store}>
      <SavedEventForm onClose={onClose} onSaved={onSaved} {...props} />
    </Provider>,
  )
  await act(async () => {})
  return { store, onClose, onSaved }
}
const counted = () => waitFor(() => expect(screen.queryByText(/in the last 30 days/)).toBeTruthy())

beforeEach(() => {
  vi.resetAllMocks()
  clearSchemaCache()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error')
  savedEventsRPC.preview.mockResolvedValue(previewOf([806, 790], [[806, 790]]))
  insightsRPC.getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
    create(GetFilterSchemaResponseSchema, {
      events: [
        { name: 'page_view', count: 9200n },
        { name: 'account_created', count: 441n },
        { name: 'login', count: 80n },
      ],
      customPropertyKeys: eventKind ? [{ name: 'source' }] : [],
      profilePropertyKeys: [{ name: 'company' }],
    }),
  )
})

describe('a new saved event', () => {
  it('starts with the event and the filters of the row that it was opened from, and the typed name', async () => {
    await open({ start: { row: visit(WELCOME), name: 'signed up' } })
    expect(lines()).toHaveLength(1)
    expect(form().textContent).toContain('page_view')
    expect(form().textContent).toContain('/welcome')
    expect(nameField().value).toBe('signed up')
    await counted()
    expect(savedEventsRPC.preview.mock.calls[0][0].events[0]).toMatchObject({
      kind: 'page_view',
      filters: [{ property: '$pathname', value: '/welcome' }],
    })
  })

  // The server refuses it: it is about what people did, not about who they are.
  it('leaves out what the row says about a person', async () => {
    await open({ start: { row: visit(WELCOME, PRO) } })
    await counted()
    expect(savedEventsRPC.preview.mock.calls[0][0].events[0].filters).toHaveLength(1)
  })

  it.each([
    ['no event yet', ''],
    ['a saved event, which can be in no other', SIGNED_UP_KIND],
  ])('starts with nothing where the row has %s', async (_, kind) => {
    await open({ start: { row: createEntry(kind) } }, [SIGNED_UP])
    expect(lines()).toEqual([])
    expect(screen.queryByText('or')).toBeNull()
    expect(savedEventsRPC.preview).not.toHaveBeenCalled()
  })

  it('takes other events, each with an "or" in front', async () => {
    await open({ start: { row: visit(WELCOME) } })
    await addEvent('account_created')
    expect(lines()).toHaveLength(2)
    // In front of the second, and of the one to add.
    expect(screen.getAllByText('or')).toHaveLength(2)
    await waitFor(() => expect(asked().at(-1)).toEqual(['page_view', 'account_created']))
  })

  it('offers no other saved event, and nothing about people to filter by', async () => {
    await open({ start: { row: visit() } }, [SIGNED_UP])
    fireEvent.click(within(form()).getAllByText('Event')[0])
    await screen.findByRole('option', { name: /account_created/ })
    expect(rows()).toEqual(['page_view | 9.2K', 'account_created | 441', 'login | 80'])
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })

    fireEvent.click(within(form()).getByText('Filter'))
    expect(await screen.findByText('source')).toBeTruthy()
    expect(screen.queryByText('company')).toBeNull()
  })

  it('takes an event that has yet to come in', async () => {
    await open()
    fireEvent.click(within(form()).getByText('Event'))
    fireEvent.input(await screen.findByRole('combobox'), { target: { value: 'parcel opened' } })
    await act(async () => fireEvent.click(screen.getByRole('option', { name: /parcel_opened/ })))
    expect(lines()[0]).toContain('none yet')
  })

  it('has at most ten events', async () => {
    const events = Array.from({ length: 10 }, (_, i) => ({ kind: `step_${i}` }))
    await open({ saved: create(SavedEventSchema, { id: 'a', displayName: 'Any step', events, etag: '1' }) })
    expect(lines()).toHaveLength(10)
    expect(button('Event').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText('Up to 10 events')).toBeTruthy()
  })
})

describe('what it counts', () => {
  const START = { row: visit(WELCOME) }
  const both = previewOf(
    [1247, 1214],
    [
      [806, 790],
      [441, 436],
    ],
    12,
  )

  it('is said of each event, of all together, and of the people who did both', async () => {
    savedEventsRPC.preview.mockResolvedValue(both)
    await open({ saved: SIGNED_UP })
    await counted()
    expect(lines()[0]).toContain('806 times · 790 people')
    expect(lines()[1]).toContain('441 times · 436 people')
    expect(screen.getByText(sentence('Together 1,247 times by 1,214 people in the last 30 days.'))).toBeTruthy()
    expect(screen.getByText('12 of them did both. Total events counts them twice, Unique users once.')).toBeTruthy()
  })

  it('is one sentence for a single event', async () => {
    await open({ start: START })
    await counted()
    expect(screen.getByText(sentence('806 times by 790 people in the last 30 days.'))).toBeTruthy()
    expect(screen.queryByText(/of them did/)).toBeNull()
  })

  it('says of three events who did more than one', async () => {
    const each: [number, number] = [10, 10]
    savedEventsRPC.preview.mockResolvedValue(previewOf([30, 25], [each, each, each], 1))
    const events = [{ kind: 'login' }, { kind: 'signin' }, { kind: 'page_view' }]
    await open({ saved: create(SavedEventSchema, { id: 'a', displayName: 'Came back', events, etag: '1' }) })
    await counted()
    expect(
      screen.getByText(
        '1 of them did more than one of these. Total events counts each time, Unique users counts them once.',
      ),
    ).toBeTruthy()
  })

  it('shows a slip before it is saved', async () => {
    savedEventsRPC.preview.mockResolvedValue(previewOf([0, 0], [[0, 0]]))
    await open({ start: START })
    await waitFor(() => expect(lines()[0]).toContain('0 times'))
    expect(lines()[0]).not.toContain('people')
    expect(screen.getByText('Nobody did this in the last 30 days.')).toBeTruthy()
  })

  // Visitors without a cookie have no id to count them by.
  it('leaves people out where nobody can tell them apart', async () => {
    savedEventsRPC.preview.mockResolvedValue(previewOf([806, 0], [[806, 0]]))
    await open({ start: START })
    await counted()
    expect(lines()[0]).toMatch(/806 times$/)
    expect(screen.getByText(sentence('806 times in the last 30 days.'))).toBeTruthy()
  })

  it("keeps an event's count while another one is added", async () => {
    await open({ start: START })
    await counted()
    savedEventsRPC.preview.mockReturnValue(new Promise(() => {}))
    await addEvent('account_created')
    await waitFor(() => expect(savedEventsRPC.preview).toHaveBeenCalledTimes(2))
    expect(lines()[0]).toContain('806 times · 790 people')
    expect(lines()[1]).not.toContain('times')
    expect(screen.queryByText(/in the last 30 days/)).toBeNull()
  })

  // A browser's translation swaps the words for its own, and what React changes in the old ones never shows.
  it("says an event's next count on a page that a browser has translated", async () => {
    await open({ start: START })
    await counted()
    translatePage(within(form()).getByRole('listitem'))
    savedEventsRPC.preview.mockResolvedValue(both)
    savedEventsRPC.preview.mockResolvedValueOnce(
      previewOf(
        [1250, 1216],
        [
          [809, 792],
          [441, 436],
        ],
      ),
    )
    await addEvent('account_created')
    await waitFor(() => expect(lines()[1]).toContain('441 times · 436 people'))
    expect(lines()[0]).toContain('809 times · 792 people')
  })

  it('says what all come to once one has come in, on a page that a browser has translated', async () => {
    savedEventsRPC.preview.mockResolvedValue(previewOf([0, 0], [[0, 0]]))
    const events = [{ kind: 'parcel_opened' }]
    await open({ saved: create(SavedEventSchema, { id: 'a', displayName: 'Got it', events, etag: '1' }) })
    const none = 'Nobody did this in the last 30 days.'
    await waitFor(() => expect(screen.getByText(none)).toBeTruthy())
    translatePage(screen.getByText(none))

    // The answer that it hasn't come in is kept for most of a minute.
    clearSchemaCache()
    savedEventsRPC.preview.mockResolvedValue(previewOf([3, 2], [[3, 2]]))
    insightsRPC.getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'parcel_opened', count: 3n }] }),
    )
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(lines()[0]).toContain('3 times · 2 people'))
    expect(screen.getByText(sentence('3 times by 2 people in the last 30 days.'))).toBeTruthy()
    expect(screen.queryByText(none)).toBeNull()
  })

  it('can fail, and it can still be saved', async () => {
    savedEventsRPC.preview.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await open({ start: { ...START, name: 'Signed up' } })
    expect(await screen.findByText("Couldn't count it just now")).toBeTruthy()
    expect(canSave()).toBe(true)
  })
})

describe('saving a new one', () => {
  const START = { row: visit(WELCOME), name: 'Signed up' }
  const added = create(SavedEventSchema, { ...SIGNED_UP })

  beforeEach(() => {
    savedEventsRPC.create.mockResolvedValue(create(CreateResponseSchema, { savedEvent: added }))
  })

  it('sends its name on one line and its events, and hands it on once the project has it', async () => {
    const { store, onSaved, onClose } = await open({ start: START })
    // Reading them again can take its time.
    savedEventsRPC.list.mockReturnValue(new Promise(() => {}))
    const known = () => store.get(savedEventsAtom)?.events?.map(({ id }) => id)
    let knownBy: ReturnType<typeof known>
    onSaved.mockImplementation(() => {
      knownBy = known()
    })
    nameIt('  Signed   up ')
    await press('Save')
    expect(savedEventsRPC.create.mock.calls[0][0]).toMatchObject({
      displayName: 'Signed up',
      events: [{ kind: 'page_view', filters: [{ property: '$pathname', value: '/welcome' }] }],
    })
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: SIGNED_UP.id }))
    expect(knownBy).toEqual([SIGNED_UP.id])
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('needs a name and an event', async () => {
    await open({ start: START })
    expect(canSave()).toBe(true)
    nameIt('  ')
    expect(canSave()).toBe(false)
    nameIt('Signed up')
    const buttons = within(within(form()).getByRole('listitem')).getAllByRole('button')
    await act(async () => fireEvent.click(buttons[buttons.length - 1]))
    expect(lines()).toEqual([])
    expect(canSave()).toBe(false)
    fireEvent.submit(form())
    expect(savedEventsRPC.create).not.toHaveBeenCalled()
  })

  it('is sent once, however often Save is pressed', async () => {
    savedEventsRPC.create.mockReturnValue(new Promise(() => {}))
    await open({ start: START })
    await press('Save')
    fireEvent.submit(form())
    expect(savedEventsRPC.create).toHaveBeenCalledOnce()
  })

  it('says beside the name that it is taken, until it is changed', async () => {
    savedEventsRPC.create.mockRejectedValue(refusedBecause('SAVED_EVENT_NAME_TAKEN', Code.AlreadyExists))
    const { onClose } = await open({ start: START })
    await press('Save')
    expect(nameField().getAttribute('aria-invalid')).toBe('true')
    const said = document.getElementById(nameField().getAttribute('aria-describedby') ?? '')
    expect(said?.textContent).toBe('An event or another saved event already has this name.')
    expect(onClose).not.toHaveBeenCalled()

    nameIt('Signed up here')
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true')
    expect(screen.queryByText(/already has this name/)).toBeNull()
  })

  it('says what else went wrong, and keeps what was set up', async () => {
    savedEventsRPC.create.mockRejectedValue(refusedBecause('SAVED_EVENT_LIMIT_REACHED', Code.FailedPrecondition))
    await open({ start: START })
    await press('Save')
    expect(screen.getByText('A project can have at most 50 saved events. Delete one to add another.')).toBeTruthy()
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true')
    expect(lines()).toHaveLength(1)
  })
})

describe('changing one', () => {
  const USED = create(SavedEventSchema, { ...SIGNED_UP, tileCount: 3, linkCount: 1 })
  const now = (more: Partial<SavedEvent>) => create(SavedEventSchema, { ...USED, ...more })

  beforeEach(() => {
    savedEventsRPC.update.mockResolvedValue(create(UpdateResponseSchema, { savedEvent: now({ etag: '2' }) }))
  })

  it('sends a new name alone', async () => {
    const { onClose } = await open({ saved: USED }, [USED])
    nameIt('Registered')
    await press('Save')
    expect(savedEventsRPC.update.mock.calls[0][0]).toEqual({ id: USED.id, etag: '1', displayName: 'Registered' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('sends new events alone', async () => {
    await open({ saved: USED }, [USED])
    await addEvent('login')
    await press('Save')
    const [sent] = savedEventsRPC.update.mock.calls[0]
    expect(sent.displayName).toBeUndefined()
    expect(sent.events.map(({ kind }: { kind: string }) => kind)).toEqual(['page_view', 'account_created', 'login'])
  })

  it('sends nothing when nothing changed', async () => {
    const { onClose } = await open({ saved: USED }, [USED])
    await press('Save')
    expect(savedEventsRPC.update).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('says first where it is used', async () => {
    await open({ saved: USED }, [USED])
    expect(
      screen.getByText('Used in 3 tiles and 1 link. A change reaches every chart with it, the past included.'),
    ).toBeTruthy()
  })

  it('says nothing of the kind where nothing uses it', async () => {
    await open({ saved: SIGNED_UP }, [SIGNED_UP])
    expect(screen.queryByText(/^Used in/)).toBeNull()
  })

  it("takes on somebody else's change, and saves over it only when asked again", async () => {
    await open({ saved: USED }, [USED])
    nameIt('Registered')
    const theirs = now({ etag: '5', events: [{ ...USED.events[1] }] })
    savedEventsRPC.update.mockRejectedValueOnce(refusedBecause('SAVED_EVENT_CHANGED', Code.Aborted))
    savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [theirs] }))
    await press('Save')
    expect(screen.getByText('This saved event changed since you opened it.')).toBeTruthy()
    // Their events, which nobody here touched, and the name that was typed.
    expect(lines()).toHaveLength(1)
    expect(nameField().value).toBe('Registered')

    await press('Save')
    expect(savedEventsRPC.update.mock.calls[1][0]).toEqual({ id: USED.id, etag: '5', displayName: 'Registered' })
  })

  it('says where it is used by then, on a page that a browser has translated', async () => {
    await open({ saved: USED }, [USED])
    nameIt('Registered')
    translatePage(screen.getByText(/^Used in/))
    savedEventsRPC.update.mockRejectedValueOnce(refusedBecause('SAVED_EVENT_CHANGED', Code.Aborted))
    savedEventsRPC.list.mockResolvedValue(
      create(ListResponseSchema, { savedEvents: [now({ etag: '5', tileCount: 4 })] }),
    )
    await press('Save')
    const next = 'Used in 4 tiles and 1 link. A change reaches every chart with it, the past included.'
    expect(screen.getByText(sentence(next))).toBeTruthy()
  })

  it('goes with one that somebody else deleted, and says so', async () => {
    const { onClose } = await open({ saved: USED }, [USED])
    nameIt('Registered')
    savedEventsRPC.update.mockRejectedValue(refusedBecause('SAVED_EVENT_NOT_FOUND', Code.NotFound))
    savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [OLD_TRIAL] }))
    await press('Save')
    expect(onClose).toHaveBeenCalledOnce()
    expect(toast.error).toHaveBeenCalledWith("We couldn't find this saved event. It may have been deleted.")
  })
})

describe('leaving it', () => {
  it('goes by Cancel and by Escape', async () => {
    const { onClose } = await open()
    await press('Cancel')
    fireEvent.keyDown(nameField(), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  // On a board, that would let go of the tile that is being edited.
  it('keeps its Escape to itself', async () => {
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    await open()
    fireEvent.keyDown(nameField(), { key: 'Escape' })
    window.removeEventListener('keydown', heard)
    expect(heard).not.toHaveBeenCalled()
  })

  it('takes two presses of Escape from an open list', async () => {
    const { onClose } = await open()
    fireEvent.click(within(form()).getByText('Event'))
    const search = await screen.findByRole('combobox')
    await act(async () => void fireEvent.keyDown(search, { key: 'Escape' }))
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each(COMPOSING)('takes more than the Escape that ends %s', async (_, composing) => {
    const { onClose } = await open()
    fireEvent.keyDown(nameField(), { key: 'Escape', ...composing })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('takes nothing away by a reload of its own', async () => {
    await open()
    expect(holdsReloadBack()).toBe(true)
  })
})
