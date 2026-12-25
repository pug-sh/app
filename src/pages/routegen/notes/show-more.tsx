import { plural } from '@lingui/core/macro'
import { flushSync } from 'react-dom'
import { nearestNoteButton, noteButtons } from '../insights/charts/notes-drawer-state'

// How many rows a section above the list starts with.
const FIRST = 10
export const firstRows = <T,>(rows: T[], whole: boolean) => (whole ? rows : rows.slice(0, FIRST))

// Shows more rows of a list in the section a button is in. The focus goes on to the first of them, since the button goes
// once there are no more. The section can have other lists, which stay as long as they were.
export const showMore = (button: HTMLElement, show: () => void) => {
  const lists = [...(button.closest('section')?.querySelectorAll('[data-note-buttons]') ?? [])]
  const before = lists.map(list => ({ list, count: noteButtons(list).length }))
  flushSync(show)
  for (const { list, count } of before) {
    if (noteButtons(list).length > count) nearestNoteButton(list, 0, count)?.focus()
  }
}

// What a section above the list holds back, and the button for it.
export function ShowMore({ hidden, onShow }: { hidden: number; onShow: () => void }) {
  if (hidden === 0) return null
  return (
    <>
      <button
        type="button"
        className="mt-2 flex h-6 cursor-pointer items-center text-xs text-link underline-offset-4 hover:underline print:hidden"
        onClick={event => showMore(event.currentTarget, onShow)}
      >
        {plural(hidden, { other: 'Show # more' })}
      </button>
      <p className="mt-2 hidden text-xs text-muted-foreground print:block">
        {plural(hidden, { one: "# more isn't shown", other: "# more aren't shown" })}
      </p>
    </>
  )
}
