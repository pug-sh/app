import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { rowButton } from './part-menu'

it("opens a row's menu under the pointer, and at the start of the row for a click that has no place", () => {
  const open = vi.fn<Parameters<typeof rowButton>[1]>()
  render(<div {...rowButton(false, open)}>iOS</div>)
  const row = screen.getByRole('button')
  row.getBoundingClientRect = () => new DOMRect(40, 100, 500, 30)
  fireEvent.click(row, { detail: 1, clientX: 300 })
  // As a screen reader does.
  fireEvent.click(row)
  expect(open.mock.calls.map(([{ x, y, height }, byKeyboard]) => ({ x, y, height, byKeyboard }))).toEqual([
    { x: 300, y: 100, height: 30, byKeyboard: false },
    { x: 40, y: 100, height: 30, byKeyboard: true },
  ])
})
