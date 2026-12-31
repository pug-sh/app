import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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

describe('the properties of an event that has not come in', () => {
  const show = (init: MessageInitShape<typeof GetFilterSchemaResponseSchema>, unseen = true) =>
    render(
      <PropertyPickerList
        schema={{ ...create(GetFilterSchemaResponseSchema, init), unseen }}
        schemaError={null}
        placeholder="Search properties..."
        mode={{ kind: 'pick' }}
        onSelect={vi.fn()}
        withProfile
      />,
    ).container
  // Each group with what is in it.
  const groups = (container: HTMLElement) =>
    [...container.querySelectorAll('[cmdk-group]:not([hidden])')].map(group => [
      group.querySelector('[cmdk-group-heading]')?.textContent,
      group.querySelector('[cmdk-group-items]')?.textContent,
    ])
  const empty = (container: HTMLElement) => container.querySelector('[cmdk-empty]')?.textContent

  const COUNTRY = { autoPropertyKeys: [{ name: '$country' }] }
  const PLAN = { profilePropertyKeys: [{ name: 'plan', count: 3n }] }

  it('are those of the standard event, without a count', () => {
    expect(groups(show({ ...COUNTRY, customPropertyKeys: [{ name: 'price' }], ...PLAN }))).toEqual([
      ['System', '$country'],
      ['Standard', 'price'],
      ['Profile', 'plan'],
    ])
  })

  it('come with the first event, where Pug knows none', () => {
    const container = show({ ...COUNTRY, ...PLAN })
    expect(groups(container)).toEqual([
      ['System', '$country'],
      ['Custom', 'Listed once the event comes in'],
      ['Profile', 'plan'],
    ])
    fireEvent.change(screen.getByPlaceholderText('Search properties...'), { target: { value: 'shelf' } })
    expect(groups(container)).toEqual([])
    expect(empty(container)).toBe('Listed once the event comes in')
  })

  it('say so once where there is nothing else to pick', () => {
    const container = show({})
    expect(groups(container)).toEqual([])
    expect(empty(container)).toBe('Listed once the event comes in')
  })

  it('are no different to an event that has come in without any', () => {
    const container = show({ ...COUNTRY, customPropertyKeys: [{ name: 'price' }] }, false)
    expect(groups(container)).toEqual([
      ['System', '$country0'],
      ['Custom', 'price0'],
    ])
    expect(show({}, false).textContent).toBe('No properties')
  })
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
