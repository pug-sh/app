import { type FocusEvent, type RefObject, useEffect, useRef } from 'react'

// What was pressed can go with what it did, and the keyboard's focus with it. Base UI gives that to the popup it was
// in, but only where the browser says that it left: Chrome does, and Firefox doesn't. What is still there has lost
// nothing: a time box in Firefox is without the focus for a moment, between its hour and its minute. Answers with what
// the popup does on a focus.
export const useKeptFocus = (popup: RefObject<HTMLElement | null>, open: boolean) => {
  const focused = useRef<Element>(null)
  useEffect(() => {
    if (open && document.activeElement === document.body && !focused.current?.isConnected) popup.current?.focus()
  })
  return (e: FocusEvent) => {
    focused.current = e.target
  }
}
