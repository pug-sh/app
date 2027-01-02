import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  CreateResponseSchema,
  ListResponseSchema,
  PreviewResponseSchema,
  type SavedEvent,
  SavedEventSchema,
  UpdateResponseSchema,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { ensureSavedEventsAtom } from '@/data/saved-events.atoms'
import { clickFound } from '@/test/click-found'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { OLD_TRIAL, SIGNED_UP, TRACKED } from '@/test/saved-events'
import { insightsRPC, savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { SavedEvents } from './saved-events'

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

const USED = create(SavedEventSchema, { ...SIGNED_UP, tileCount: 3, linkCount: 1 })
const have = (...savedEvents: SavedEvent[]) =>
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents }))
const open = async (role = OrgRole.MEMBER, store = createStore()) => {
  store.set(activeOrgAtom, create(OrgSchema, { role }))
  render(
    <Provider store={store}>
      <SavedEvents />
    </Provider>,
  )
  await act(async () => {})
}
const NONE = 'This project has no saved events.'
const rowOf = (name: string) => screen.getByText(name).closest('tbody') as HTMLElement
const cells = (name: string) => [...rowOf(name).querySelectorAll('td')].slice(0, 3).map(cell => cell.textContent)
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error')
  savedEventsRPC.preview.mockResolvedValue(create(PreviewResponseSchema))
  insightsRPC.getFilterSchema.mockResolvedValue(
    create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 5n }] }),
  )
})

it('says of each what it counts and where it is used, without the deleted ones', async () => {
  have(USED, TRACKED, OLD_TRIAL)
  await open()
  expect(cells('Signed up')).toEqual([
    'Signed up',
    'page_view (pathname /welcome) or account_created',
    '3 tiles and 1 link',
  ])
  expect(cells('Tracked an order')).toEqual(['Tracked an order', 'order_tracked or parcel_openednone yet', '–'])
  expect(screen.queryByText('Trial started')).toBeNull()
})

it('never says that there are none before the answer', async () => {
  let land = () => {}
  savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(create(ListResponseSchema)))))
  await open()
  expect(screen.queryByText(NONE)).toBeNull()
  expect(screen.getByText('Loading')).toBeTruthy()
  await act(async () => land())
  expect(screen.getByText(NONE)).toBeTruthy()
})

it('can be read again after a failure', async () => {
  savedEventsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  await open()
  expect(screen.getByText("Couldn't load the saved events")).toBeTruthy()
  expect(screen.queryByText(NONE)).toBeNull()
  // Nothing that looks as if it were still loading.
  expect(screen.queryByRole('table')).toBeNull()
  have(USED)
  await press('Retry')
  expect(screen.getByText('Signed up')).toBeTruthy()
  expect(screen.queryByText("Couldn't load the saved events")).toBeNull()
})

it("isn't there on a server from before them", async () => {
  savedEventsRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
  await open()
  expect(document.querySelector('section')).toBeNull()
})

it('shows them to viewers, who change nothing', async () => {
  have(USED)
  await open(OrgRole.VIEWER)
  expect(screen.getByText('Signed up')).toBeTruthy()
  expect(screen.queryAllByRole('button')).toEqual([])
})

it('says what a deletion does before it, and keeps the others', async () => {
  have(USED, TRACKED)
  await open()
  await press('Remove Signed up')
  expect(
    screen.getByText('Used in 3 tiles and 1 link. A chart with it will say that it was deleted, and draw nothing.'),
  ).toBeTruthy()
  expect(savedEventsRPC.delete).not.toHaveBeenCalled()

  savedEventsRPC.delete.mockResolvedValue({})
  have(TRACKED, create(SavedEventSchema, { ...OLD_TRIAL, id: USED.id, displayName: 'Signed up' }))
  await press('Remove?')
  expect(savedEventsRPC.delete.mock.calls[0][0]).toEqual({ id: USED.id, etag: '1' })
  expect(screen.queryByText('Signed up')).toBeNull()
  expect(screen.getByText('Tracked an order')).toBeTruthy()
})

it('says where it is used by now, on a page that a browser has translated', async () => {
  have(USED)
  // Another page has read them, and this one does so again.
  const store = createStore()
  await store.set(ensureSavedEventsAtom)
  let land = () => {}
  const now = create(ListResponseSchema, { savedEvents: [{ ...USED, tileCount: 4 }] })
  savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(now))))
  await open(OrgRole.MEMBER, store)
  await press('Remove Signed up')
  translatePage(rowOf('Signed up'))
  await act(async () => land())
  const next = 'Used in 4 tiles and 1 link. A chart with it will say that it was deleted, and draw nothing.'
  expect(screen.getByText(sentence(next))).toBeTruthy()
})

it('only asks where nothing uses it, until the pointer leaves', async () => {
  have(TRACKED)
  await open()
  await press('Remove Tracked an order')
  expect(screen.queryByText(/^Used in \d/)).toBeNull()
  fireEvent.mouseLeave(rowOf('Tracked an order'))
  expect(screen.queryByText('Remove?')).toBeNull()
})

it('keeps one that could not be deleted, and says why', async () => {
  have(USED)
  await open()
  await press('Remove Signed up')
  savedEventsRPC.delete.mockRejectedValue(refusedBecause('SAVED_EVENT_CHANGED', Code.Aborted))
  await press('Remove?')
  expect(toast.error).toHaveBeenCalledWith('This saved event changed since you opened it.')
  expect(screen.getByText('Signed up')).toBeTruthy()
})

it('changes one in its row, and goes back to its pencil', async () => {
  have(USED, TRACKED)
  await open()
  await press('Edit Signed up')
  const form = screen.getByRole('form', { name: 'Change the saved event' })
  expect(screen.queryByText('Signed up')).toBeNull()
  expect(screen.getByText('Tracked an order')).toBeTruthy()

  const renamed = create(SavedEventSchema, { ...USED, displayName: 'Registered', etag: '2' })
  savedEventsRPC.update.mockResolvedValue(create(UpdateResponseSchema, { savedEvent: renamed }))
  have(renamed, TRACKED)
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Registered' } })
  await press('Save')
  expect(cells('Registered')[2]).toBe('3 tiles and 1 link')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Registered' }))
})

it('makes a new one below them, and goes back to its button', async () => {
  have(USED)
  await open()
  await press('New saved event')
  const form = screen.getByRole('form', { name: 'New saved event' })
  expect(screen.queryByRole('button', { name: 'New saved event' })).toBeNull()

  fireEvent.click(within(form).getByText('Event'))
  await clickFound(screen.findByRole('option', { name: /page_view/ }))
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Looked around' } })
  const added = create(SavedEventSchema, {
    id: 'd5l0a1b2c3d4e5f6g7hv',
    displayName: 'Looked around',
    events: [{ kind: 'page_view' }],
    etag: '1',
  })
  savedEventsRPC.create.mockResolvedValue(create(CreateResponseSchema, { savedEvent: added }))
  have(added, USED)
  await press('Save')
  await waitFor(() => expect(cells('Looked around')).toEqual(['Looked around', 'page_view', '–']))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New saved event' }))
})

it('says why there is no room for another', async () => {
  const many = Array.from({ length: 50 }, (_, i) =>
    create(SavedEventSchema, { ...TRACKED, id: `s${i}`, displayName: `Event ${i}` }),
  )
  have(...many, OLD_TRIAL)
  await open()
  expect(screen.queryByRole('button', { name: 'New saved event' })).toBeNull()
  expect(screen.getByText('A project can have at most 50 saved events. Delete one to add another.')).toBeTruthy()
})
