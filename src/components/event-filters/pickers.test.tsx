import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DisabledAddChip, PropertyPickerList } from './pickers'

// Ingest takes any property name, but no query takes one past 1,024 characters or with a space in it.
const TOO_LONG = 'p'.repeat(1025)
const LONGEST = 'p'.repeat(1024)

it('does not offer a property name no query can use', () => {
  const schema = create(GetFilterSchemaResponseSchema, {
    autoPropertyKeys: [{ name: `$${TOO_LONG}` }, { name: '$os' }],
    customPropertyKeys: [{ name: TOO_LONG }, { name: LONGEST }, { name: 'plan' }, { name: 'Plan Name' }],
    profilePropertyKeys: [{ name: TOO_LONG }],
  })
  render(
    <PropertyPickerList
      schema={schema}
      schemaError={null}
      placeholder="Search properties..."
      mode={{ kind: 'pick' }}
      onSelect={vi.fn()}
      withProfile
    />,
  )

  expect(screen.getByText('$os')).toBeTruthy()
  expect(screen.getByText('plan')).toBeTruthy()
  expect(screen.getByText(LONGEST)).toBeTruthy()
  expect(screen.queryByText('Plan Name')).toBeNull()
  // Listed as a custom key and as a profile key.
  expect(screen.queryAllByText(TOO_LONG)).toEqual([])
  expect(screen.queryAllByText(`$${TOO_LONG}`)).toEqual([])
  // Its one key is gone, so the group goes with it.
  expect(screen.queryByText('Profile')).toBeNull()
})

// A full list's add button says its limit to a screen reader, and on hover or focus to everyone else.
it('names the limit of a full list where its add button was', async () => {
  render(
    <TooltipProvider>
      <DisabledAddChip label="Breakdown" reason="Up to 5 breakdowns" />
    </TooltipProvider>,
  )

  const button = screen.getByRole('button', { name: 'Breakdown', description: 'Up to 5 breakdowns' })
  expect(button.getAttribute('aria-disabled')).toBe('true')
  fireEvent.mouseEnter(button)
  fireEvent.mouseMove(button)
  await waitFor(() =>
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe('Up to 5 breakdowns'),
  )
})
