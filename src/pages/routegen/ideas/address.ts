import { replaceUrlIfChanged, setOrDelete } from '@/hooks/use-filter-query-params'
import { OPEN_PARAM, readOpenRows } from '@/lib/open-rows'

const IDEA_PARAM = 'idea'

/**
 * The idea that an address shows large, and whether what pug knows about it is open. A link from Goals opens that, and one
 * from before can name several ideas: the first that there still is counts.
 */
export const readShown = (search: string) => {
  const open = readOpenRows(search)
  if (open.length > 0) return { ids: open, isOpen: true }
  const id = new URLSearchParams(search).get(IDEA_PARAM)
  return { ids: id ? [id] : [], isOpen: false }
}

/** Puts an idea in the address, or takes the one in it out. */
export const showInAddress = (id?: string, isOpen = false) => {
  const url = new URL(window.location.href)
  setOrDelete(url, OPEN_PARAM, isOpen ? id : undefined)
  setOrDelete(url, IDEA_PARAM, isOpen ? undefined : id)
  replaceUrlIfChanged(url)
}
