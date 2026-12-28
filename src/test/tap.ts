import { fireEvent } from '@testing-library/react'

/** A finger's tap, which doesn't leave what was tapped before it as a mouse would. */
export const tap = (on: Element) => {
  fireEvent.pointerDown(on, { pointerType: 'touch' })
  fireEvent.pointerUp(on, { pointerType: 'touch' })
  fireEvent.click(on)
}
