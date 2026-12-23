import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { ActivityEventSchema, GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'

const { getEventExplorer } = vi.hoisted(() => ({ getEventExplorer: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getEventExplorer }) }
})
vi.mock('@/components/live-map/visitor-map', () => ({ default: () => null }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const LiveVisitorsPage = (await import('./index.page')).default

let land = (_: unknown) => {}
let fail = (_: Error) => {}

beforeEach(() => {
  window.history.replaceState(null, '', '/live')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getEventExplorer.mockReset().mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        land = resolve
        fail = reject
      }),
  )
})

const answer = (...ids: string[]) =>
  create(GetEventExplorerResponseSchema, {
    events: ids.map(distinctId => create(ActivityEventSchema, { eventId: distinctId, distinctId, kind: 'page_view' })),
  })

const visit = () => act(async () => void render(<LiveVisitorsPage />, { wrapper: Provider }))
const press = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)))
const loading = () => screen.queryByRole('status', { name: 'Loading visitors' })

it("never takes another window's empty answer for its own", async () => {
  await visit()
  await act(async () => land(answer()))
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  expect(screen.getByText(/No activity in the last 5m/)).toBeTruthy()

  await press('30m')
  expect(screen.queryByText(/No activity/)).toBeNull()
  expect(loading()).toBeTruthy()
})

it('never says bots are gone too before it has asked for them', async () => {
  await visit()
  await act(async () => land(answer()))
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))

  await press('Include bots')
  expect(screen.queryByText(/No activity/)).toBeNull()
  await act(async () => land(answer()))
  expect(screen.getByText(/No activity/)).toBeTruthy()
})

it('keeps the visitors it has while a wider window loads', async () => {
  await visit()
  await act(async () => land(answer('ana')))
  await press('30m')
  expect(loading()).toBeNull()
  expect(document.querySelectorAll('aside li')).toHaveLength(1)
})

// The panel that holds them is not drawn then, and the window asked for may be what fails.
it('can still change the window and the bots when the first load fails', async () => {
  await visit()
  await act(async () => fail(new Error('down')))
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()

  await press('30m')
  expect(getEventExplorer).toHaveBeenCalledTimes(2)
  await act(async () => fail(new Error('down')))
  await press('Bots hidden')
  expect(getEventExplorer.mock.calls[2][0].includeBots).toBe(true)
})

it('goes back to loading when a failed load is retried', async () => {
  await visit()
  await act(async () => fail(new Error('down')))
  expect(loading()).toBeNull()
  await press('Retry')
  expect(loading()).toBeTruthy()
})
