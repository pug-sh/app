import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

// Whether an input method takes this key, as it does the Enter that picks a word. Safari sends that one only once the
// composing is over (WebKit bug 165004), and then just its code tells.
export const isComposing = (event: KeyboardEvent | ReactKeyboardEvent) => {
  const { isComposing, keyCode } = 'nativeEvent' in event ? event.nativeEvent : event
  return isComposing || keyCode === 229
}
