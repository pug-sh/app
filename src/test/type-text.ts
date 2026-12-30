import { fireEvent } from '@testing-library/react'

// As a browser does it: a field says that its text is about to change, and then that it has.
export const typeText = (field: Element, value: string) => {
  fireEvent(field, new InputEvent('beforeinput', { bubbles: true }))
  fireEvent.input(field, { target: { value } })
}
