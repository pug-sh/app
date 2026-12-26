import { useEffect, useEffectEvent, useRef } from 'react'

/**
 * Takes back what a button asks before it acts, such as "Remove?", once something else is pressed, since a finger
 * doesn't leave it as a mouse does. The ref goes on that button.
 */
export const useTakeBack = (asking: boolean, takeBack: () => void) => {
  const question = useRef<HTMLButtonElement>(null)
  const onTakeBack = useEffectEvent(takeBack)

  useEffect(() => {
    if (!asking) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onPress = ({ type, target }: Event) => {
      // An earlier press that got no click has left its timer, which would take the question from under this one.
      clearTimeout(timer)
      if (type === 'pointerdown' || question.current?.contains(target as Node)) return
      // Its row moves as the question goes, so a press has its click first, or that would land on something else. Some
      // presses get none: on a button that is off, or on plain ground in Safari on a phone.
      if (type === 'click') onTakeBack()
      else timer = setTimeout(onTakeBack, 400)
    }
    // On their way down: the click that asked is past that by now, and nothing has kept them to itself yet. A scroll
    // has only the first, so it can bring the rest of a long question into view.
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('pointerup', onPress, true)
    document.addEventListener('click', onPress, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('pointerup', onPress, true)
      document.removeEventListener('click', onPress, true)
    }
  }, [asking])

  return question
}
