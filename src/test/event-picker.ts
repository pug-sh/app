import { fireEvent, screen } from '@testing-library/react'
import { typeText } from './type-text'

// What the list of an event picker shows, and what somebody does in it.

export const field = () => screen.getByRole('combobox')
export const type = (text: string) => typeText(field(), text)
export const pressEnter = () => fireEvent.keyDown(field(), { key: 'Enter' })

// Each row's name, and beside it what stands where a count would.
export const rows = () =>
  screen.queryAllByRole('option').map(row =>
    [row.querySelector('[translate="no"]') ?? row, row.querySelector('[data-slot="command-shortcut"]')]
      .map(part => part?.textContent)
      .filter(Boolean)
      .join(' | '),
  )
export const headings = () =>
  [...document.querySelectorAll('[cmdk-group-heading]')].map(({ textContent }) => textContent)
