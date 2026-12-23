import { type ComponentProps, useEffect, useRef } from 'react'
import { CalendarDayButton } from '@/components/ui/calendar'

// shadcn's day button never attaches the ref it focuses, so the arrow keys would leave the browser's focus behind.
export function FocusableDayButton(props: ComponentProps<typeof CalendarDayButton>) {
  const ref = useRef<HTMLButtonElement>(null)
  const { focused } = props.modifiers
  useEffect(() => {
    if (focused) ref.current?.focus()
  }, [focused])

  // Its props don't declare the ref it passes on.
  const withRef = { ...props, ref }
  return <CalendarDayButton {...withRef} />
}
