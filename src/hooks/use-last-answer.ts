import { atom, useStore } from 'jotai'
import { type SetStateAction, useCallback, useDeferredValue, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

// `about` says what the rows were asked about, such as an event, for a page that mustn't show them under another.
type Answer<Row> = { query: string; about?: string; rows: Row[]; nextToken: string; updated: Date }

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
  return {
    rows: shown?.rows ?? null,
    // False while the rows are still those of the query before.
    isCurrent: shown?.query === query,
    about: shown?.about,
    nextToken: shown?.nextToken ?? '',
    lastUpdated: answer?.updated ?? null,
    // Flushed, or React finishes drawing the rows it kept before it turns to the answer that replaces them.
    setAnswer: useCallback((next: SetStateAction<Answer<Row> | null>) => flushSync(() => setAnswer(next)), []),
  }
}
