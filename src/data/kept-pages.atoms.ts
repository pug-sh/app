import { atom } from 'jotai'

// How a page was left at one of its entries in the history: its own part of the address, and what that can't hold.
type KeptPage = { entry: number | undefined; search: string; state: unknown }

// As many as browsers keep of a tab's history.
const MAX_ENTRIES = 50

// How Insights, Events and Profiles were left in this tab, the last entry last. In memory only: what someone filters by can
// be their customers' data.
export const keptPagesAtom = atom<Record<string, KeptPage[]>>({})

// By account and by path, which names the project, so nothing carries over from one of either to another.
export const keptPageKey = (customerId: string | undefined, path: string) => `${customerId} ${path}`

export const keepPageAtom = atom(null, (_get, set, key: string, page: KeptPage) =>
  set(keptPagesAtom, all => {
    const others = (all[key] ?? []).filter(({ entry }) => entry !== page.entry)
    return { ...all, [key]: [...others, page].slice(-MAX_ENTRIES) }
  }),
)
