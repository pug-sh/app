import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useEffectEvent, useState } from 'react'
import type { Thing } from './piles'
import { loadWholeAtom, wholeOf, wholesAtom } from './searches.atoms'

// The last request, and which test of which thing it was about.
interface Asked {
  about: string
  isAsking: boolean
  hasFailed: boolean
}

/**
 * Everything about what stands large. What pug tried by itself comes without its months and systems, so those are asked
 * for at once: they are there before somebody opens it. After a failure it goes on with what is known.
 */
export const useWhole = ({ idea, isFound }: Thing<unknown>) => {
  const load = useSetAtom(loadWholeAtom)
  const wholes = useAtomValue(wholesAtom)
  // One that somebody has written down since keeps its id, and has all of this itself.
  const whole = isFound ? wholeOf(idea, wholes) : undefined
  const isMissing = isFound && !whole
  // Not the object, which is another one after every answer, also where that says the same.
  const about = `${idea.id} ${idea.test?.testTime?.seconds}`
  const [asked, setAsked] = useState<Asked>()
  const { isAsking = false, hasFailed = false } = asked?.about === about ? asked : {}

  const ask = async () => {
    // A failure stays until the answer, with the button that was pressed.
    const asking = { about, isAsking: true, hasFailed }
    setAsked(asking)
    const came = await load(idea)
    // Something else can have been asked for since.
    setAsked(last => (last === asking ? { about, isAsking: false, hasFailed: !came } : last))
  }

  const askAtOnce = useEffectEvent(ask)
  useEffect(() => {
    if (isMissing) void askAtOnce()
  }, [isMissing, about])

  return { idea: whole ?? idea, isLoading: isMissing && !hasFailed, hasFailed: isMissing && hasFailed, isAsking, ask }
}
