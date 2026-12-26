import { replaceUrlIfChanged } from '@/hooks/use-filter-query-params'

// The goal that What worked goes by, in the address, since an open goal on its own page leads here in its order.
const GOAL_PARAM = 'goal'

export const notesByGoal = (goal: string) => `/notes?${new URLSearchParams({ [GOAL_PARAM]: goal })}`

export const readSortGoal = (search: string) => new URLSearchParams(search).get(GOAL_PARAM) ?? undefined

export const writeSortGoal = (goal: string) => {
  const url = new URL(window.location.href)
  url.searchParams.set(GOAL_PARAM, goal)
  replaceUrlIfChanged(url)
}
