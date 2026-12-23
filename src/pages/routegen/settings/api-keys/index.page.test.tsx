import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const { listApiKeys } = vi.hoisted(() => ({ listApiKeys: vi.fn() }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { projectsRPCAtom: atom({ listApiKeys }) }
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

const ApiKeys = (await import('./index.page')).default
const NONE = 'This project has no API keys.'

it('never says there are no keys before the answer', async () => {
  let land = () => {}
  listApiKeys.mockReturnValue(new Promise(resolve => (land = () => resolve({ apiKeys: [] }))))
  render(<ApiKeys />)
  expect(screen.queryByText(NONE)).toBeNull()

  await act(async () => land())
  expect(screen.getByText(NONE)).toBeTruthy()
})
