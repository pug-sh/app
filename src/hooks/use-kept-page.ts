import { useStore } from 'jotai'
import { useState } from 'react'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { keepPageAtom, keptPageKey, keptPagesAtom } from '@/data/kept-pages.atoms'
import { pageSearch } from '@/hooks/use-filter-query-params'
import { openedChart } from '@/lib/page-entry'

/**
 * For a page that the sidebar opens as it was left. Gives what the page kept if this is the way back to it, and nothing on
 * any other: the address of a link wins. `keep` takes what the address can't hold and reads the rest from there, so call it
 * in an effect without dependencies, after the one that writes the address.
 */
export const useKeptPage = <State>() => {
  const store = useStore()
  const here = () => ({
    key: keptPageKey(store.get(customerIdAtom), window.location.pathname),
    entry: openedChart(),
  })
  const [{ key, entry }] = useState(here)
  const [kept] = useState(() => {
    const search = pageSearch()
    const page = store.get(keptPagesAtom)[key]?.find(each => each.entry === entry && each.search === search)
    return page?.state as State | undefined
  })
  const keep = (state: State) => {
    // An effect can still run after the click that closes the page, or after another tab has signed in as someone else.
    const now = here()
    if (now.key === key && now.entry === entry) store.set(keepPageAtom, key, { entry, search: pageSearch(), state })
  }
  return [kept, keep] as const
}
