import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { COMPOSING } from '@/test/composing'
import { expectToGiveWay } from '@/test/long-name'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const getEventExplorer = async () => create(GetEventExplorerResponseSchema, {})
  const getFilterSchema = async () => create(GetFilterSchemaResponseSchema, {})
  return { activityRPCAtom: atom({ getEventExplorer }), insightsRPCAtom: atom({ getFilterSchema }) }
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

const EventExplorer = (await import('./index.page')).default

const pickUser = async (id: string) => {
  render(<EventExplorer />)
  fireEvent.click(await screen.findByText('Filter'))
  fireEvent.click(await screen.findByText('User ID'))
  const input = screen.getByPlaceholderText('Type a value...')
  fireEvent.change(input, { target: { value: id } })
  fireEvent.keyDown(input, { key: 'Enter' })
  return screen.findByText(id)
}

// An input method takes the Enter that picks a word.
it.each(COMPOSING)('goes on with another user after the Enter pressed while %s', async (_, composing) => {
  const chip = await pickUser('ada')
  fireEvent.click(chip)
  const input = await screen.findByPlaceholderText('User ID')
  fireEvent.change(input, { target: { value: 'grace' } })

  fireEvent.keyDown(input, { key: 'Enter', ...composing })
  expect(chip.textContent).toBe('ada')

  fireEvent.keyDown(input, { key: 'Enter' })
  expect(chip.textContent).toBe('grace')
})

it('cuts a long ID short, never the × that takes it away', async () => {
  expectToGiveWay(await pickUser('9f8b6a1e-4c1d-4f0e-9a57-2f6f0d1c7be3-customer'))
})
