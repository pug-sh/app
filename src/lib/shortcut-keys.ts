// Where a key belongs to what has focus: a field, or a menu, list or popup that steps with the arrows.
export const ownsKeys = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest(
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
    'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="slider"]',
  )

// A layout with letters of its own, such as Russian, sends я for the key a Latin one sends z for.
export const letterOf = ({ key, code }: KeyboardEvent) => {
  const isOfAnotherScript = /^(?!\p{Script=Latin})[\p{L}\p{M}]$/u.test(key)
  const place = isOfAnotherScript ? /^Key([A-Z])$/.exec(code)?.[1] : undefined
  return (place ?? key).toLowerCase()
}
