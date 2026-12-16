import { timestampDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// The rail: a row of chips under a time-series chart's plot, one for each place that holds notes. All in px.
export const RAIL_HEIGHT = 28
export const CHIP_SIZE = 24
export const CHIP_ICON = 16
// Chips closer than this draw as one stack.
export const MERGE_PX = 24
// A stack shows this many of its notes, each this far from the one above it, and counts the rest.
export const STACK_SHOWN = 3
export const STACK_OFFSET = 8

// x is where it draws in the plot, and notes[0] is the top of its stack.
export type RailChip = { x: number; notes: Annotation[] }

// People's notes before pug's, then the latest, then the one written last.
export const stackOrder = (a: Annotation, b: Annotation) =>
  Number(b.origin === Origin.PERSON) - Number(a.origin === Origin.PERSON) ||
  ms(b.startTime) - ms(a.startTime) ||
  ms(b.createTime) - ms(a.createTime)

const ms = (time: Annotation['startTime']) => (time ? timestampMs(time) : 0)

// Places each note that starts in [from, windowEnd) on a plot width px wide. Going left to right, a note within
// MERGE_PX of a chip's first note joins that chip, which stays where its first note is, so no two chips overlap.
export function layoutRail(
  notes: Annotation[],
  x: (time: Date) => number,
  width: number,
  from: Date,
  windowEnd: Date,
): RailChip[] {
  const placed = notes.flatMap(note => {
    const start = note.startTime && timestampDate(note.startTime)
    if (!start || start < from || start >= windowEnd) return []
    return [{ note, x: Math.min(Math.max(x(start), 0), width) }]
  })
  placed.sort((a, b) => a.x - b.x)

  const chips: RailChip[] = []
  for (const { note, x } of placed) {
    const last = chips.at(-1)
    if (last && x - last.x < MERGE_PX) last.notes.push(note)
    else chips.push({ x, notes: [note] })
  }
  for (const chip of chips) chip.notes.sort(stackOrder)
  return chips
}
