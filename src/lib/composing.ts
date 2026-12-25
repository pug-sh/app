import type { KeyboardEvent } from 'react'

// Whether an input method takes this key, as it does the Enter that picks a word. Safari sends that one only once the
// composing is over (WebKit bug 165004), and then just its code tells.
export const isComposing = ({ nativeEvent, keyCode }: KeyboardEvent) => nativeEvent.isComposing || keyCode === 229
