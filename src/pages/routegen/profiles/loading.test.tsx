import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const getFilterSchema = async () => create(GetFilterSchemaResponseSchema, {})
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const Profiles = (await import('./index.page')).default

let land = (_: string[]) => {}
let fail = (_: Error) => {}

const page = (store = createStore()) => (
  <Provider store={store}>
    <Profiles />
  </Provider>
)

const visit = async (store = createStore()) => {
  let unmount = () => {}
  await act(async () => {
    unmount = render(page(store)).unmount
  })
  return { store, unmount }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/profiles')
  list.mockReset().mockImplementation(async function* () {
    const ids = await new Promise<string[]>((resolve, reject) => {
      land = resolve
      fail = reject
    })
    yield { profiles: ids.map(id => create(ProfileSchema, { id })), nextPageToken: '' }
  })
})

describe('profiles while they load', () => {
  // The first commit alone: an effect starts the request, and render() would have run it.
  it('never says there are none before the first answer', () => {
    const html = renderToString(page())
    expect(html).not.toContain('No profiles')
    expect(html).toContain('Platform')
  })

  it('keep their rows while a changed filter loads, but not an empty answer', async () => {
    const toggleBots = () => act(async () => void fireEvent.click(screen.getByText(/^Bots /)))
    await visit()
    await act(async () => land(['ana']))
    await toggleBots()
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)

    await act(async () => land([]))
    expect(screen.getByText('No profiles yet')).toBeTruthy()
    await toggleBots()
    expect(screen.queryByText('No profiles yet')).toBeNull()
  })

  it('keep the rows of the last visit when asking again fails, and say so above them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store, unmount } = await visit()
    await act(async () => land(['ana']))
    unmount()
    await visit(store)
    await act(async () => fail(new Error('down')))
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry.compareDocumentPosition(screen.getAllByText('ana')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("never start from another project's rows", async () => {
    const { store, unmount } = await visit()
    await act(async () => land(['ana']))
    unmount()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))
    await visit(store)
    expect(screen.queryAllByText('ana')).toHaveLength(0)
  })

  it('start from the rows of the last visit', async () => {
    const { store, unmount } = await visit()
    await act(async () => land(['ana']))
    unmount()

    await visit(store)
    expect(screen.getAllByText('ana').length).toBeGreaterThan(0)
    await act(async () => land(['bo']))
    expect(screen.queryByText('ana')).toBeNull()
    expect(screen.getAllByText('bo').length).toBeGreaterThan(0)
  })
})

// The paper cut off its last columns, a sorted trait among them (lib/print-width.ts).
it('marks the box of its table as what fits the paper', async () => {
  await visit()
  expect(screen.getByRole('table').parentElement?.hasAttribute('data-fits-paper')).toBe(true)
})
