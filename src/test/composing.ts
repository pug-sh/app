/**
 * What a key has on it that goes to an input method, such as the Enter that picks a word. Safari has ended the
 * composing by then, so there only the key's code tells.
 */
export const COMPOSING: [when: string, key: KeyboardEventInit][] = [
  ['composing', { isComposing: true }],
  ['composing in Safari', { keyCode: 229 }],
]
