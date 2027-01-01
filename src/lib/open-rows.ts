import { replaceUrlIfChanged, setOrDelete } from '@/hooks/use-filter-query-params'

// The rows that are open, by id, in the address: Back from where one led finds them as they were.
export const OPEN_PARAM = 'open'

export const readOpenRows = (search: string) => new URLSearchParams(search).get(OPEN_PARAM)?.split(',') ?? []

export const toggleRow = (id: string) => {
  const url = new URL(window.location.href)
  const open = readOpenRows(url.search)
  const next = open.includes(id) ? open.filter(each => each !== id) : [...open, id]
  setOrDelete(url, OPEN_PARAM, next.join(',') || undefined)
  replaceUrlIfChanged(url)
}
