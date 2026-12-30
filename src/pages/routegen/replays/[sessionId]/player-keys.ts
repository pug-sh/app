import { type RefObject, useEffect, useRef } from 'react'
import { isComposing } from '@/lib/composing'
import { letterOf, ownsKeys } from '@/lib/shortcut-keys'

type Controls = {
  toggle: () => void
  // In ms.
  moveBy: (time: number) => void
  // From 0, its start, to 1.
  moveTo: (part: number) => void
  changeSpeed: (steps: number) => void
  toggleFull: () => void
  // Only while it fills the screen.
  leaveFull?: () => void
  // To another replay, by its distance in the list.
  skip?: (steps: number) => void
}

const MOVES: Record<string, number> = { arrowleft: -5000, arrowright: 5000, j: -10_000, l: 10_000 }
// On the slider alone, since they scroll the page.
const SLIDER_MOVES: Record<string, number> = { arrowdown: -5000, arrowup: 5000 }
// A Russian keyboard has Б and Ю in the place of the other two.
const SPEED_STEPS: Record<string, number> = { '<': -1, '>': 1, Б: -1, Ю: 1 }
// With Shift.
const SKIPS: Record<string, number> = { p: -1, n: 1 }
// oxlint-disable-next-line lingui/no-unlocalized-strings -- the names of keys
export const SKIP_KEYS = { previous: 'Shift+P', next: 'Shift+N' }
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const BUTTON = 'button, [role="switch"]'

const actionOf = (event: KeyboardEvent, controls: Controls, onSlider: boolean) => {
  const key = letterOf(event)
  const { toggle, moveBy, moveTo, changeSpeed, toggleFull, leaveFull, skip } = controls
  // Held down, it would go on and off.
  const once = (act: () => void) => () => void (event.repeat || act())
  if (key === ' ' || key === 'k') return once(toggle)
  if (key === 'f') return once(toggleFull)
  if (key === 'escape') return leaveFull
  if (/^\d$/.test(key)) return () => moveTo(Number(key) / 10)
  const time = MOVES[key] ?? (onSlider ? SLIDER_MOVES[key] : undefined)
  if (time) return () => moveBy(time)
  const steps = SPEED_STEPS[event.key]
  if (steps) return () => changeSpeed(steps)
  const skipped = event.shiftKey && SKIPS[key]
  if (skipped && skip) return once(() => skip(skipped))
}

// The keys that every player has, wherever on the page the focus is.
export const usePlayerKeys = (controls: Controls, sliderRef: RefObject<HTMLElement | null>) => {
  const controlsRef = useRef(controls)
  controlsRef.current = controls

  useEffect(() => {
    // Whether the focus is where a click left it, and not where Tab went.
    let clicked = false
    const onPointerDown = () => {
      clicked = true
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const { key, target } = event
      if (key === 'Tab') clicked = false
      if (event.ctrlKey || event.metaKey || event.altKey || isComposing(event)) return
      const onSlider = target === sliderRef.current
      if (!onSlider && ownsKeys(target)) return
      const act = actionOf(event, controlsRef.current, onSlider)
      if (!act) return
      if (key === ' ' && target instanceof HTMLElement && target.closest(BUTTON)) {
        // Space presses the button that Tab went to. A clicked one lets go of the focus, or it would be pressed again.
        if (!clicked) return
        target.blur()
      }
      event.preventDefault()
      act()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [sliderRef])
}
