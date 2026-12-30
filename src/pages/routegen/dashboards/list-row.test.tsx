import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'

const { org } = vi.hoisted(() => ({ org: { role: 0 } }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeOrgAtom: atom(() => ({ id: 'o1', ...org })) }
})
const { DashboardListRow } = await import('./list-row')

const mount = (role: OrgRole, share: { shareId?: string; hasSharePassword?: boolean } = {}) => {
  org.role = role
  const actions = { onDuplicate: vi.fn(), onRequestDelete: vi.fn(), onOpenEmpty: vi.fn() }
  const { hook, history } = memoryLocation({ path: '/dashboards', record: true })
  render(
    <Provider store={createStore()}>
      <Router hook={hook}>
        <DashboardListRow
          dashboard={create(DashboardSchema, { id: 'd1', displayName: 'Growth', tiles: [{ id: 't1' }], ...share })}
          pendingDelete={false}
          deleting={false}
          onCancelDelete={vi.fn()}
          onConfirmDelete={vi.fn()}
          {...actions}
        />
      </Router>
    </Provider>,
  )
  return { ...actions, history }
}

// The row is a link, and the menu is inside it for React. happy-dom follows a link before React can cancel the click,
// so this reads the router and the cancelled click, not the address.
it("duplicates and deletes from the row's menu without opening the dashboard", async () => {
  const actions = mount(OrgRole.ADMIN)
  expect(fireEvent.click(screen.getByRole('button', { name: 'Dashboard menu' }))).toBe(false)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  expect(actions.onDuplicate).toHaveBeenCalledTimes(1)
  expect(actions.onRequestDelete).toHaveBeenCalledTimes(1)
  expect(actions.onOpenEmpty).not.toHaveBeenCalled()
  expect(actions.history).toEqual(['/dashboards'])
})

it('lets a viewer copy and export, and nothing else', async () => {
  mount(OrgRole.VIEWER)
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard menu' }))
  await screen.findByRole('menu')
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Copy', 'Export as template'])
})

it.each([
  ['not shared', {}, null],
  ['open to anyone with the link', { shareId: 's1' }, 'Public'],
  ['behind a password', { shareId: 's1', hasSharePassword: true }, 'Password'],
])('marks a dashboard that is %s', (_, share, mark) => {
  mount(OrgRole.VIEWER, share)
  expect(document.querySelector('[data-slot="badge"]')?.textContent ?? null).toBe(mark)
})
