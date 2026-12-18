import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { GRANULARITY_PARAM, replaceUrlIfChanged, TIME_FROM_PARAM, TIME_TO_PARAM } from '@/hooks/use-filter-query-params'

// The id of the note a page opens with.
export const NOTE_PARAM = 'note'
const NOTE_ID = /^[0-9a-v]{20}$/

// The page at href, opening with a note. A URL without a window gets the one the note's chart draws: a rolling window
// leaves its notes behind, and a tile may have one of its own. It gets the buckets the chart drew too, or the page may
// draw others over that window, and read its notes from a later start than the chart did.
export const noteLinkHref = (
  href: string,
  id: string,
  chart: { from: Date; to: Date; granularity: Granularity | undefined },
) => {
  const url = new URL(href)
  const { searchParams } = url
  if (!searchParams.has(TIME_FROM_PARAM) && !searchParams.has(TIME_TO_PARAM)) {
    searchParams.set(TIME_FROM_PARAM, String(chart.from.getTime()))
    searchParams.set(TIME_TO_PARAM, String(chart.to.getTime()))
    if (chart.granularity) searchParams.set(GRANULARITY_PARAM, String(chart.granularity))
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
