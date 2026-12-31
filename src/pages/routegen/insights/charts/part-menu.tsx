import { type KeyboardEvent, type MouseEvent, use, useCallback, useState } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel } from '@/components/ui/dropdown-menu'
import type { ChartPart, PartLinks } from '@/lib/insights-link'
import { isSelectedIn } from '@/lib/selection'
import { cn } from '@/lib/utils'
import { SeeEventsItem, SeePeopleItem } from '../../dashboards/tile-links'
import { countSeeEvents, countSeePeople, PartLinksContext } from './part-links'

// All of it as it was then: an answer that comes in later changes nothing under the pointer, and can take away the row.
interface Opened {
  part: ChartPart
  links: PartLinks
  name: string
  // Where it stands: under this.
  under: DOMRect
  byKeyboard: boolean
}

// Without a trigger, a menu can't tell that a key opened it, and starts on none of its items. A frame later, since it
// first notes where the focus was, to give it back.
export const focusFirst = (popup: HTMLElement | null) => {
  requestAnimationFrame(() => popup?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true }))
}

const leadsSomewhere = ({ events, people }: PartLinks = {}) => events !== undefined || people !== undefined

// A menu with where one part of a chart leads: one for all of a chart's rows, or its countries, opened by the one that
// was clicked. `shown` is that part for as long as the menu is open. A part that `leads` nowhere is to have none.
export const usePartMenu = (openedFrom: 'row' | 'country') => {
  const linksTo = use(PartLinksContext)
  // It keeps what it was opened for until it has faded out.
  const [opened, setOpened] = useState<Opened>()
  const [isOpen, setIsOpen] = useState(false)
  const { events, people } = opened?.links ?? {}

  return {
    leads: useCallback((part: ChartPart) => leadsSomewhere(linksTo?.(part)), [linksTo]),
    shown: isOpen ? opened?.part : undefined,
    open: (part: ChartPart, name: string, under: DOMRect, byKeyboard = false) => {
      setOpened({ part, links: linksTo?.(part) ?? {}, name, under, byKeyboard })
      setIsOpen(true)
    },
    menu: (
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <DropdownMenuContent
          ref={opened?.byKeyboard ? focusFirst : undefined}
          anchor={opened && { getBoundingClientRect: () => opened.under }}
          aria-label={opened?.name}
          className="w-auto"
        >
          <DropdownMenuGroup>
            {/* A row says what it is by itself, and stays lit. */}
            {openedFrom === 'country' ? <DropdownMenuLabel>{opened?.name}</DropdownMenuLabel> : null}
            {events ? <SeeEventsItem to={events} onClick={() => countSeeEvents(openedFrom)} /> : null}
            {people ? <SeePeopleItem to={people} onClick={() => countSeePeople(openedFrom)} /> : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  }
}

export const ROW_BUTTON = cn(
  'cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50',
)

// Makes a button of a row, which gives where a menu for it goes. Not a button element, whose text nobody can select. It
// hears the keys as one does: Enter as it goes down, and Space as it comes up, or that would press the menu's first item.
export const rowButton = (isOpen: boolean, open: (under: DOMRect, byKeyboard: boolean) => void) => ({
  role: 'button',
  tabIndex: 0,
  'aria-haspopup': 'menu' as const,
  'aria-expanded': isOpen,
  onClick: ({ currentTarget: row, clientX, detail }: MouseEvent<HTMLElement>) => {
    if (isSelectedIn(row)) return
    const { x, y, height } = row.getBoundingClientRect()
    // A screen reader's click counts no presses, and has no place.
    const byKeyboard = detail === 0
    open(DOMRect.fromRect({ x: byKeyboard ? x : clientX, y, height }), byKeyboard)
  },
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    if (e.key === 'Enter') open(e.currentTarget.getBoundingClientRect(), true)
  },
  onKeyUp: (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === ' ') open(e.currentTarget.getBoundingClientRect(), true)
  },
})
