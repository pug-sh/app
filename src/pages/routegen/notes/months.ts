import { timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { capitalized, dateFormat } from '@/lib/intl'

const startMs = ({ startTime }: Annotation) => (startTime ? timestampMs(startTime) : 0)

export const newestFirst = (a: Annotation, b: Annotation) => startMs(b) - startMs(a)

const isPlanned = (note: Annotation, now: Date) => startMs(note) > now.getTime()

// Notes as the page lists them: what is planned first, the nearest on top, and then the newest first.
export const inListOrder = (notes: Annotation[], now = new Date()) => [
  ...notes.filter(note => isPlanned(note, now)).sort((a, b) => newestFirst(b, a)),
  ...notes.filter(note => !isPlanned(note, now)).sort(newestFirst),
]

// Those under a heading each: what is planned, and then every month of the project's zone.
export const byMonth = (listed: Annotation[], timeZone: string, now = new Date()) => {
  const months: { label: string; notes: Annotation[] }[] = []
  for (const note of listed) {
    const label = isPlanned(note, now)
      ? t`Coming up`
      : capitalized(dateFormat({ timeZone, month: 'long', year: 'numeric' }).format(startMs(note)))
    const last = months.at(-1)
    if (last?.label === label) last.notes.push(note)
    else months.push({ label, notes: [note] })
  }
  return months
}
