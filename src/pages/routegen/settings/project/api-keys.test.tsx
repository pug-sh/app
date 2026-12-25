import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { describe, expect, it, vi } from 'vitest'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ApiKeyKind, ApiKeySchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { COMPOSING } from '@/test/composing'
import { refusedBecause } from '@/test/rpc-errors'

const { createApiKey, listApiKeys } = vi.hoisted(() => ({ createApiKey: vi.fn(), listApiKeys: vi.fn() }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { projectsRPCAtom: atom({ createApiKey, listApiKeys }) }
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

const { activeOrgAtom } = await import('@/data/workspace.atoms')
const ApiKeys = (await import('./api-keys')).default
const NONE = 'This project has no API keys.'

it('never says there are no keys before the answer', async () => {
  let land = () => {}
  listApiKeys.mockReturnValue(new Promise(resolve => (land = () => resolve({ apiKeys: [] }))))
  render(<ApiKeys />)
  expect(screen.queryByText(NONE)).toBeNull()

  await act(async () => land())
  expect(screen.getByText(NONE)).toBeTruthy()
})

it('says why the keys could not be loaded, on the page too', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  listApiKeys.mockRejectedValue(refusedBecause('ORG_ROLE_FORBIDDEN', Code.PermissionDenied))
  render(<ApiKeys />)
  expect(await screen.findByText("Your role doesn't allow this.")).toBeTruthy()
})

// It takes the place of a button that never prints.
it('keeps the question before revoking a key off paper', async () => {
  listApiKeys.mockResolvedValue({ apiKeys: [create(ApiKeySchema, { id: 'k1', displayName: 'Server' })] })
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { role: OrgRole.ADMIN }))
  render(
    <Provider store={store}>
      <ApiKeys />
    </Provider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: /^Revoke/ }))
  expect([...screen.getByRole('button', { name: 'Revoke?' }).classList]).toContain('print:hidden')
})

// An input method takes the Enter that picks a word, and the Escape that drops one.
describe.each(COMPOSING)('naming a new key, while %s', (_, composing) => {
  const typeName = async () => {
    listApiKeys.mockResolvedValue({ apiKeys: [] })
    createApiKey.mockReset().mockReturnValue(new Promise(() => {}))
    const store = createStore()
    store.set(activeOrgAtom, create(OrgSchema, { role: OrgRole.ADMIN }))
    render(
      <Provider store={store}>
        <ApiKeys />
      </Provider>,
    )
    await screen.findByText(NONE)
    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    const name = screen.getByPlaceholderText<HTMLInputElement>('Key name (optional)')
    fireEvent.change(name, { target: { value: '予約' } })
    return name
  }

  it('creates it on the next Enter, not on this one', async () => {
    const name = await typeName()

    fireEvent.keyDown(name, { key: 'Enter', ...composing })
    expect(createApiKey).not.toHaveBeenCalled()

    fireEvent.keyDown(name, { key: 'Enter' })
    expect(createApiKey).toHaveBeenCalledExactlyOnceWith(
      { kind: ApiKeyKind.PUBLIC, displayName: '予約' },
      { headers: { 'x-project-id': 'p1' } },
    )
  })

  it('keeps the name on Escape', async () => {
    const name = await typeName()

    fireEvent.keyDown(name, { key: 'Escape', ...composing })

    expect(name.isConnected).toBe(true)
    expect(name.value).toBe('予約')
  })
})
