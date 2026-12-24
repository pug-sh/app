import { plural, t } from '@lingui/core/macro'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { isPugOrigin } from '@/lib/note-origin'
import { noteTitle } from '../insights/charts/note-text'
import { newestFirst } from './months'

// What went wrong: visitors who stopped coming, as pug saw, and the incidents people wrote down. The newest is first.
export const setbacksOf = (notes: Annotation[]) =>
  notes
    .filter(
      ({ origin, category }) =>
        origin === Origin.TRAFFIC_GAP || (origin === Origin.PERSON && category === Category.INCIDENT),
    )
    .sort(newestFirst)

// The line under a note's title, as plain text. pug's notes have none: their title says it all.
export const nextLine = (note: Annotation) => {
  if (isPugOrigin(note.origin)) return ''
  const [, ...rest] = note.text.trim().split('\n')
  return noteTitle({ ...note, text: rest.join('\n') })
}

// What the row of one says: how far visitors fell, or what someone wrote under the incident. A drop has a short title of
// its own, since the server's sentence would give the same numbers above that line.
export const tellSetback = (note: Annotation) => {
  if (note.details.case !== 'trafficGap') return { line: nextLine(note) }
  const { firstWindowVisitorCount, secondWindowVisitorCount, usualDailyVisitorCount } = note.details.value
  const first = Number(firstWindowVisitorCount)
  const second = Number(secondWindowVisitorCount)
  const usual = Number(usualDailyVisitorCount)
  return {
    title: t`Visitors fell far below usual`,
    line: t`${plural(first, { 0: 'No visitors', one: '# visitor', other: '# visitors' })} in the first 24 hours and ${plural(second, { 0: 'none', other: '#' })} in the next, usually about ${plural(usual, { other: '#' })} a day`,
  }
}
