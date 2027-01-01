import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { atom, createStore, Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  CreateResponseSchema,
  ListResponseSchema,
  PreviewResponseSchema,
  SavedEventSchema,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { pressEnter, rows, type } from '@/test/event-picker'
import { OLD_TRIAL, SIGNED_UP, SIGNED_UP_KIND, TRACKED } from '@/test/saved-events'
import { insightsRPC, savedEventsRPC } from '@/test/saved-events-rpc'
import { EventFilterBar } from './event-filter-bar'
import { createFilter } from './filter-model'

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
const { activeOrgAtom } = await import('@/data/workspace.atoms')

const EVENTS = create(GetFilterSchemaResponseSchema, {
  events: [
    { name: 'page_view', count: 9200n },
    { name: 'account_created', count: 441n },
  ],
})
const WELCOME = createFilter('$pathname', PropertySource.AUTO, FilterOperator.EQUALS, '/welcome')
const PRO = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
const VISIT = createEntry('page_view', { filters: [WELCOME, PRO] })
const LOGIN = createEntry('login')

const open = async ({
  entries = [LOGIN, VISIT],
  role = OrgRole.MEMBER,
  ...props
}: Partial<ComponentProps<typeof EventFilterBar>> & { entries?: EventFilterEntry[]; role?: OrgRole } = {}) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { role }))
  const filtersAtom = atom(entries)
  const bar = (more = {}) => (
    <Provider store={store}>
      <EventFilterBar
        filtersAtom={filtersAtom}
        events={EVENTS.events}
        schema={EVENTS}
        schemaError={null}
        unseen={[]}
        offersSaved
        {...props}
        {...more}
      />
    </Provider>
  )
  const { rerender } = render(bar())
  await act(async () => {})
  return {
    chart: () => store.get(filtersAtom),
    remove: ({ id }: EventFilterEntry) =>
      act(async () => store.set(filtersAtom, prev => prev.filter(e => e.id !== id))),
    change: (more: object) => rerender(bar(more)),
    leave: () => rerender(<p>A chart with no such rows</p>),
  }
}
type Bar = Awaited<ReturnType<typeof open>>
const form = () => screen.queryByRole('form', { name: 'New saved event' })
const chip = (name: string) => screen.getByRole('button', { name })
const pick = async (name: string | RegExp) => {
  await act(async () => fireEvent.click(screen.getByRole('option', { name })))
}
const openFrom = async (name: string) => {
  fireEvent.click(chip(name))
  await pick('New saved event')
}
const press = (name: string) => act(async () => fireEvent.click(chip(name)))
const save = async (name = 'Signed up') => {
  fireEvent.change(within(form()!).getByLabelText('Name'), { target: { value: name } })
  await press('Save')
}
// Leaves the save on its way, until the returned function brings the answer.
const saveSlowly = async () => {
  let land = () => {}
  const held = new Promise<void>(resolve => (land = resolve))
  const answer = savedEventsRPC.create.getMockImplementation()
  savedEventsRPC.create.mockImplementation(async sent => {
    await held
    return answer?.(sent)
  })
  await save()
  return () => act(async () => land())
}

beforeEach(() => {
  vi.resetAllMocks()
  clearSchemaCache()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  insightsRPC.getFilterSchema.mockResolvedValue(EVENTS)
  savedEventsRPC.preview.mockResolvedValue(create(PreviewResponseSchema))
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [TRACKED] }))
  savedEventsRPC.create.mockImplementation(async () => {
    savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [SIGNED_UP, TRACKED] }))
    return create(CreateResponseSchema, { savedEvent: SIGNED_UP })
  })
})

describe('the last row of an event picker', () => {
  it('makes a saved event, below all that can be picked', async () => {
    await open()
    fireEvent.click(chip('login'))
    expect(rows().at(-1)).toBe('New saved event')

    type('fed the cat')
    expect(rows()).toEqual(['fed_the_cat | none yet', 'fed the cat'])
    expect(screen.getByRole('option', { name: /fed the cat/ }).textContent).toBe('New saved event “fed the cat”')
  })

  it.each([
    ['of an event', 'Account_Created'],
    ['of a saved event', 'tracked an order'],
  ])('has no name to offer where the typed one is that %s', async (_, typed) => {
    await open()
    fireEvent.click(chip('login'))
    type(typed)
    expect(screen.getByRole('option', { name: 'New saved event' })).toBeTruthy()
  })

  it('is what Enter takes where nothing else fits', async () => {
    await open()
    fireEvent.click(chip('login'))
    type('Fed the cat (twice)')
    await act(async () => void pressEnter())
    expect(within(form()!).getByLabelText<HTMLInputElement>('Name').value).toBe('Fed the cat (twice)')
  })

  // Enter takes the first row there is, which would be this one.
  it("isn't there before the events are", async () => {
    await open({ schema: null, events: undefined })
    fireEvent.click(chip('login'))
    type('sign')
    await act(async () => void pressEnter())
    expect(form()).toBeNull()
  })

  // Both know the project's saved events: the chart took one until now.
  it.each([
    ['for a viewer', OrgRole.VIEWER, {}],
    ['once the chart takes no saved event', OrgRole.MEMBER, { offersSaved: false }],
  ])("isn't there %s", async (_, role, next) => {
    const { change } = await open({ role })
    change(next)
    fireEvent.click(chip('login'))
    expect(screen.getByRole('option', { name: /account_created/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'New saved event' })).toBeNull()
  })

  it("isn't there in a project that has as many as it can, of which deleted ones are none", async () => {
    const many = Array.from({ length: 50 }, (_, i) => create(SavedEventSchema, { ...TRACKED, id: `s${i}` }))
    savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: many }))
    await open()
    fireEvent.click(chip('login'))
    expect(screen.queryByRole('option', { name: 'New saved event' })).toBeNull()
    cleanup()

    savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [...many.slice(1), OLD_TRIAL] }))
    await open()
    fireEvent.click(chip('login'))
    expect(screen.getByRole('option', { name: 'New saved event' })).toBeTruthy()
  })
})

describe('a saved event made from a row', () => {
  it("starts below the chart's rows with that row's event and filters", async () => {
    await open()
    await openFrom('page_view')
    const line = within(form()!).getByRole('listitem')
    expect(line.textContent).toContain('page_view')
    expect(line.textContent).toContain('/welcome')
    expect(line.textContent).not.toContain('plan')
  })

  it('takes its place, and leaves what else the row says', async () => {
    const { chart } = await open()
    await openFrom('page_view')
    await save()
    expect(savedEventsRPC.create.mock.calls[0][0].displayName).toBe('Signed up')
    expect(chart()).toEqual([LOGIN, expect.objectContaining({ id: VISIT.id, kind: SIGNED_UP_KIND, filters: [PRO] })])
    expect(form()).toBeNull()
    expect(screen.getByText('Signed up')).toBeTruthy()
  })

  it('leaves no filter on the row that was taken out of it', async () => {
    const { chart } = await open()
    await openFrom('page_view')
    const page = within(form()!).getByText('/welcome').closest('.h-7') as HTMLElement
    await act(async () => fireEvent.click(within(page).getAllByRole('button').at(-1)!))
    expect(form()!.textContent).not.toContain('/welcome')
    savedEventsRPC.create.mockImplementation(async sent =>
      create(CreateResponseSchema, { savedEvent: create(SavedEventSchema, { ...sent, id: SIGNED_UP.id }) }),
    )
    await save()
    expect(chart()[1]).toMatchObject({ id: VISIT.id, kind: SIGNED_UP_KIND, filters: [PRO] })
  })

  it('becomes a new row where its own is gone', async () => {
    const { chart, remove } = await open()
    await openFrom('page_view')
    await remove(VISIT)
    await save()
    expect(chart().map(({ kind }) => kind)).toEqual(['login', SIGNED_UP_KIND])
  })

  it('is saved, but not picked, where the chart takes none by now', async () => {
    const { chart, change } = await open()
    await openFrom('page_view')
    change({ offersSaved: false })
    expect(form()).toBeTruthy()
    await save()
    expect(savedEventsRPC.create).toHaveBeenCalledOnce()
    expect(chart()).toEqual([LOGIN, VISIT])
  })

  it.each([
    ['takes none', ({ change }: Bar) => change({ offersSaved: false })],
    ['is one without such rows', ({ leave }: Bar) => leave()],
  ])('is not picked either where the chart %s once the answer is there', async (_, turn) => {
    const bar = await open()
    await openFrom('page_view')
    const land = await saveSlowly()
    turn(bar)
    await land()
    expect(bar.chart()).toEqual([LOGIN, VISIT])
    expect(form()).toBeNull()
  })

  it('gives its row the focus, also where that has moved by then', async () => {
    const { chart, remove } = await open()
    await openFrom('page_view')
    const land = await saveSlowly()
    await remove(LOGIN)
    await land()
    expect(chart()).toEqual([expect.objectContaining({ id: VISIT.id, kind: SIGNED_UP_KIND })])
    expect(document.activeElement).toBe(screen.getByText('Signed up').closest('button'))
  })

  it('changes nothing when it is given up, and the row has the focus again', async () => {
    const { chart } = await open()
    await openFrom('page_view')
    await press('Cancel')
    expect(form()).toBeNull()
    expect(chart()).toEqual([LOGIN, VISIT])
    expect(document.activeElement).toBe(chip('page_view'))
  })

  it('is one at a time, so that nothing typed is lost', async () => {
    await open()
    await openFrom('page_view')
    fireEvent.click(chip('login'))
    expect(screen.queryByRole('option', { name: 'New saved event' })).toBeNull()
  })
})

describe('a saved event made from the control that adds an event', () => {
  const addRow = () => screen.getAllByRole('button', { name: 'Event' })[0]

  it('starts with nothing, and becomes a new row', async () => {
    const { chart } = await open()
    fireEvent.click(addRow())
    await pick('New saved event')
    expect(within(form()!).queryByRole('listitem')).toBeNull()

    fireEvent.click(within(form()!).getByText('Event'))
    await pick(/account_created/)
    await save()
    expect(chart()).toEqual([LOGIN, VISIT, expect.objectContaining({ kind: SIGNED_UP_KIND, filters: [] })])
  })

  it.each(['before it is saved', 'by the time of the answer'])(
    'adds no row to a chart that has no room for one %s',
    async when => {
      const { chart, change } = await open({ maxEvents: 3 })
      fireEvent.click(addRow())
      await pick('New saved event')
      fireEvent.click(within(form()!).getByText('Event'))
      await pick(/account_created/)
      if (when === 'before it is saved') change({ maxEvents: 2 })
      const land = await saveSlowly()
      change({ maxEvents: 2 })
      await land()
      expect(chart()).toEqual([LOGIN, VISIT])
    },
  )
})
