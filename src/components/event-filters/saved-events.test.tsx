import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { EventNameMetaSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { headings, pressEnter, rows, type } from '@/test/event-picker'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { EventChip, EventPopoverList } from './pickers'

vi.mock('@/analytics/pug', () => ({ trackFeature: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { savedEventsRPCAtom: atom(savedEventsRPC) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const names = (...list: string[]) =>
  list.map((name, i) => create(EventNameMetaSchema, { name, count: BigInt(900 - i) }))
const SITE = names('page_view', 'purchase')
const saved = (displayName: string, ...kinds: string[]) =>
  create(SavedEventSchema, { id: 'd5l0a1b2c3d4e5f6g7ha', displayName, events: kinds.map(kind => ({ kind })) })
const COUNTS = 'Counts page_view (pathname /welcome) or account_created'

beforeEach(() => vi.mocked(trackFeature).mockClear())

describe('the saved events to pick from', () => {
  const open = (props: Partial<ComponentProps<typeof EventPopoverList>> = {}) => {
    const onSelect = vi.fn()
    render(
      <EventPopoverList
        events={SITE}
        saved={[saved('Bought again', 'purchase'), SIGNED_UP]}
        anyLabel="Any event"
        loaded
        schemaError={null}
        onSelect={onSelect}
        offersUnseen
        {...props}
      />,
    )
    return onSelect
  }

  it('stand between Any event and the events that come in', () => {
    open()
    expect(rows()).toEqual(['Any event', 'Bought again', 'Signed up', 'page_view | 900', 'purchase | 899'])
    expect(headings()).toEqual(['Saved events', 'Events'])
  })

  it.each([
    ['none of its events has come in', { events: names('purchase') }, 'Signed up | none yet'],
    ['one of them has', { events: names('account_created') }, 'Signed up'],
    ['nobody knows yet what has', { events: [], loaded: false }, 'Signed up'],
  ])('say what has come in where %s', (_, props, row) => {
    open({ saved: [SIGNED_UP], anyLabel: undefined, ...props })
    expect(rows()[0]).toBe(row)
  })

  it('say what they count when pointed at', () => {
    open()
    expect(screen.getByRole('option', { name: 'Signed up' }).title).toBe(COUNTS)
  })

  it('go first for a text that they fit', () => {
    const onSelect = open()
    type('signed')
    expect(rows()).toEqual(['Signed up', 'signed | none yet'])
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(SIGNED_UP_KIND)
  })

  // Enter takes the first row.
  it.each([
    ['Any event, where that fits better', 'Paid by any card', 'any', ['Any event', 'Paid by any card']],
    ['one of them, where that fits better', 'Event booked', 'event', ['Event booked', 'Any event']],
  ])('give the first place to %s', (_, displayName, typed, expected) => {
    open({ saved: [saved(displayName, 'purchase')] })
    type(typed)
    expect(rows().slice(0, 2)).toEqual(expected)
  })

  // An event of that very name can still come in one day.
  it.each([
    ['signed up', ['Signed up']],
    ['Signed Up ', ['Signed up']],
    ['signed_up', ['Signed up', 'signed_up | none yet']],
  ])('are meant by their name, and no event is: %s', (typed, expected) => {
    open()
    type(typed)
    expect(rows()).toEqual(expected)
  })

  it('are found by a text that no event could be called', () => {
    open({ saved: [saved('Café order', 'purchase')] })
    type('café')
    expect(rows()).toEqual(['Café order'])
    expect(screen.queryByText(/^An event's name can have/)).toBeNull()
  })

  it('are nothing that somebody can type the id of', () => {
    open()
    type(OLD_TRIAL_KIND)
    expect(rows()).toEqual([])
    expect(screen.getByText(/^An event's name can have/)).toBeTruthy()
  })

  it('are counted without their name', () => {
    open()
    fireEvent.click(screen.getByText('Signed up'))
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({
      featureId: 'saved_events.pick',
      featureName: 'Pick a saved event',
    })
  })
})

describe('a picked saved event', () => {
  const chip = async (props: Partial<ComponentProps<typeof EventChip>> = {}) => {
    const { container } = render(
      <Provider store={createStore()}>
        <EventChip
          value={SIGNED_UP_KIND}
          onChange={() => {}}
          clearable={false}
          events={SITE}
          eventsLoaded
          schemaError={null}
          {...props}
        />
      </Provider>,
    )
    await act(async () => {})
    return container
  }

  beforeEach(() => {
    savedEventsRPC.list
      .mockReset()
      .mockResolvedValue(create(ListResponseSchema, { savedEvents: [SIGNED_UP, OLD_TRIAL] }))
  })

  it.each([
    ['has its name', {}, 'eventSigned up'],
    ['says that none has come in', { unseen: [SIGNED_UP_KIND] }, 'eventSigned upnone yet'],
    ['says that it was deleted', { value: OLD_TRIAL_KIND }, 'eventTrial starteddeleted'],
  ])('%s', async (_, props, says) => {
    expect((await chip(props)).textContent).toBe(says)
  })

  it('says what it counts when pointed at', async () => {
    await chip()
    const button = screen.getByRole('button', { name: 'Signed up' })
    fireEvent.mouseEnter(button)
    fireEvent.mouseMove(button)
    await waitFor(() => expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(COUNTS))
  })

  it('holds its room until the project has answered, and never shows its id', async () => {
    let land = () => {}
    const listed = create(ListResponseSchema, { savedEvents: [SIGNED_UP] })
    savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(listed))))
    const container = await chip()
    expect(container.textContent).toBe('event')
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy()

    await act(async () => land())
    expect(container.textContent).toBe('eventSigned up')
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  it('is just that where the project cannot be asked', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    savedEventsRPC.list.mockRejectedValue(new Error('down'))
    expect((await chip()).textContent).toBe('eventSaved event')
  })

  it('makes way for another that is still there, where the chart takes one', async () => {
    const onChange = vi.fn()
    await chip({ value: 'purchase', offersSaved: true, onChange })
    fireEvent.click(screen.getByText('purchase'))
    expect(rows()).toEqual(['Signed up', 'page_view | 900', 'purchase | 899'])
    await act(async () => fireEvent.click(screen.getByText('Signed up')))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(SIGNED_UP_KIND)
  })

  it('is neither offered nor asked for where the chart takes none', async () => {
    await chip({ value: 'purchase' })
    fireEvent.click(screen.getByText('purchase'))
    expect(rows()).toEqual(['page_view | 900', 'purchase | 899'])
    expect(savedEventsRPC.list).not.toHaveBeenCalled()
  })
})
