import { replaceUrlIfChanged, TIME_FROM_PARAM, TIME_TO_PARAM } from '@/hooks/use-filter-query-params'

// The id of the note a page opens with.
export const NOTE_PARAM = 'note'
const NOTE_ID = /^[0-9a-v]{20}$/

// The page at href, opening with a note. A URL without a window gets the one the note's chart draws: a rolling window
// leaves its notes behind, and a tile may have one of its own.
export const noteLinkHref = (href: string, id: string, window: { from: Date; to: Date }) => {
  const url = new URL(href)
  const { searchParams } = url
  if (!searchParams.has(TIME_FROM_PARAM) && !searchParams.has(TIME_TO_PARAM)) {
    searchParams.set(TIME_FROM_PARAM, String(window.from.getTime()))
    searchParams.set(TIME_TO_PARAM, String(window.to.getTime()))
  }
  searchParams.set(NOTE_PARAM, id)
  return url.href
}

export const readNoteParam = (search: string) => {
  const id = new URLSearchParams(search).get(NOTE_PARAM) ?? ''
  return NOTE_ID.test(id) ? id : undefined
}

export const dropNoteParam = () => {
  const url = new URL(window.location.href)
  url.searchParams.delete(NOTE_PARAM)
  replaceUrlIfChanged(url)
}
