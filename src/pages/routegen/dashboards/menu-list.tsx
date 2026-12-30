import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'

// The menu's keys move between its items and find one by its first letters, so they stay out of the list's search. Esc
// still closes it.
const keepKeys = (event: KeyboardEvent) => {
  if (event.key !== 'Escape') event.stopPropagation()
}

// The list opens under the pointer, so a double-click's second click would pick its first row.
const dropSecondClick = (event: MouseEvent) => {
  if (event.detail > 1) event.stopPropagation()
}

// That click's press would also take the focus from the search, and Enter would then pick the first row whatever is
// typed.
const keepFocus = (event: MouseEvent) => {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

// A list to search that a menu's item opens in the menu's own popup.
export const MenuList = ({ children }: { children: ReactNode }) => (
  <div onKeyDown={keepKeys} onMouseDown={keepFocus} onClickCapture={dropSecondClick}>
    {children}
  </div>
)

// With the list in it the popup is no menu.
export const menuListPopup = (label: string) => ({
  role: 'dialog',
  'aria-label': label,
  className: 'w-72 p-0',
})
