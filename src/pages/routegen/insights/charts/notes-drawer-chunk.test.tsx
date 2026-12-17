import { expect, it, vi } from 'vitest'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { openNotes, personNote, renderChart } from '@/test/note-charts'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => unknown }) => children(size) }
})
// A chunk is gone from the server once the next release is out, while a tab opened before it stays open.
vi.mock('@/components/identity-avatar', () => {
  throw new Error('gone')
})

it("opens a note whose author's avatar fails to load", async () => {
  await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')])

  const note = await openNotes(/^Launch/)
  await vi.dynamicImportSettled()

  expect(note.textContent).toContain('Ada')
  expect(note.querySelector('img:not([src^="/twemoji/"])')).toBeNull()
})
