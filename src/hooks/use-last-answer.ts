import { atom, useStore } from 'jotai'
import { type SetStateAction, useCallback, useDeferredValue, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CountedPeople } from '@/lib/funnel-people'

// `about` says what the rows were asked about, such as an event, for a page that mustn't show them under another.
// `dates` carry no preset's name, or a link would look up what that name means by now.
type Answer<Row> = {
  query: string
  about?: string
  dates?: { from: Date; to: Date }
  // For a list of a chart's people. Whatever is said of its counts goes by this, not by what the page asks for next.
  counted?: CountedPeople
  rows: Row[]
  nextToken: string
  updated: Date
}

export const lastAnswersAtom = atom<Record<string, Answer<unknown> | null>>({})

// A list's answer, held past its page's unmount so a return visit starts from it while asking again. It carries the
// query it answers, so a page never starts from another project's rows or another filter's.
export const useLastAnswer = <Row>(page: string, query: string) => {
  const store = useStore()
  const [kept] = useState(() => {
    const last = store.get(lastAnswersAtom)[page] as Answer<Row> | null | undefined
    return last?.query === query ? last : null
  })
  const [answer, setAnswer] = useState(kept)
  // On `updated`, which Load more leaves alone: page one is all a return visit asks for again, so it is all that is
  // kept, or the list would shrink under the reader when the answer lands.
  useEffect(() => store.set(lastAnswersAtom, all => ({ ...all, [page]: answer })), [store, page, answer?.updated])

  // False in the first commit, which the click that opened the page waits for: a long list would hold it up.
  const opened = useDeferredValue(true, false)
  const drawn = opened || answer !== kept ? answer : null
  // Null until answered. Rows stay up while a changed filter loads, but an empty list would read as its answer.
  const shown = drawn && (drawn.rows.length > 0 || drawn.query === query) ? drawn : null
  // False while the rows are still those of the query before.
  const isCurrent = shown?.query === query
  return {
    rows: shown?.rows ?? null,
    isCurrent,
    about: shown?.about,
    // What its rows were asked with. A preset such as Yesterday means other dates by the next day, while they stay up.
    dates: isCurrent ? shown?.dates : undefined,
    counted: shown?.counted,
    nextToken: shown?.nextToken ?? '',
    lastUpdated: answer?.updated ?? null,
    // Flushed, or React finishes drawing the rows it kept before it turns to the answer that replaces them.
    setAnswer: useCallback((next: SetStateAction<Answer<Row> | null>) => flushSync(() => setAnswer(next)), []),
  }
}
