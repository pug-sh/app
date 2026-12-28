import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { type DashboardTile, DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { COMPOSING } from '@/test/composing'
import { InlineEditableText } from './editor-shared'
import { TileHeaderEdit } from './tile-header-edit'

const Header = ({ displayName }: { displayName: string }) => {
  const [tile, setTile] = useState(() => create(DashboardTileSchema, { id: 't1', displayName, description: '' }))
  return (
    <TileHeaderEdit
      tile={tile}
      onPatch={(patch: Partial<DashboardTile>) => setTile(current => ({ ...current, ...patch }))}
      flag={<span>Updated 3h ago</span>}
    />
  )
}

const titleField = () => document.querySelector<HTMLElement>('[contenteditable="true"]')

describe('the edit-mode tile header', () => {
  it('keeps the title field while its last letter is deleted', () => {
    render(<Header displayName="Revenue" />)
    const field = titleField()
    if (!field) throw new Error('No title field')
    act(() => field.focus())
    act(() => {
      field.textContent = ''
      fireEvent.input(field)
    })
    expect(titleField()).toBe(field)

    act(() => field.blur())
    expect(titleField()).toBeNull()
  })

  it('keeps the flag on a tile with nothing in its header', () => {
    render(<Header displayName="" />)
    expect(titleField()).toBeNull()
    expect(screen.getByText('Updated 3h ago')).toBeTruthy()
  })
})

// An input method takes the Enter that picks a word.
it.each(COMPOSING)('goes on with the title after the Enter pressed while %s', (_, composing) => {
  render(<InlineEditableText value="予約" onChange={() => {}} placeholder="Name" />)
  const field = titleField() as HTMLElement
  act(() => field.focus())

  fireEvent.keyDown(field, { key: 'Enter', ...composing })
  expect(document.activeElement).toBe(field)

  fireEvent.keyDown(field, { key: 'Enter' })
  expect(document.activeElement).not.toBe(field)
})

it('shows what another tab puts back after replacing what was typed here', () => {
  const text = (value: string) => <InlineEditableText value={value} onChange={() => {}} placeholder="Name" />
  const { rerender } = render(text(''))
  const field = titleField() as HTMLElement
  act(() => field.focus())
  field.textContent = 'Mine'
  fireEvent.input(field)
  for (const value of ['Mine', 'Theirs', 'Mine']) {
    rerender(text(value))
    expect(field.textContent).toBe(value)
  }
})
