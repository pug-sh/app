import { timestampDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// The rail: a row of chips under a time-series chart's plot, one for each place that holds notes. All in px.
export const RAIL_HEIGHT = 28
export const CHIP_SIZE = 24
export const CHIP_ICON = 16
// Chips that would overlap draw as one stack, which shows this many of its notes, each this far from the one above
// it, and counts the rest.
export const STACK_SHOWN = 3
export const STACK_OFFSET = 8

// How wide a chip holding so many notes draws. A digit takes up to 8 px at text-xs.
export const chipWidth = (notes: number) => {
  const faces = CHIP_SIZE + (Math.min(notes, STACK_SHOWN) - 1) * STACK_OFFSET
  return notes > STACK_SHOWN ? faces + 4 + 8 * `+${notes - STACK_SHOWN}`.length : faces
}

// x is where its first note is in the plot and left is where it draws from. first and last are when its first and last
// notes start, and notes[0] is the top of its stack.
export type RailChip = { x: number; left: number; first: Date; last: Date; notes: Annotation[] }

// People's notes before pug's, then the latest, then the one written last.
export const stackOrder = (a: Annotation, b: Annotation) =>
  Number(b.origin === Origin.PERSON) - Number(a.origin === Origin.PERSON) ||
  ms(b.startTime) - ms(a.startTime) ||
  ms(b.createTime) - ms(a.createTime)

const ms = (time: Annotation['startTime']) => (time ? timestampMs(time) : 0)

// Places each note that starts in [from, windowEnd) on a plot width px wide. A chip is centred on its first note's time,
// or ends where one at the plot's end would when it is too wide for that. One that would cover the chip before it joins
// it, so no two overlap.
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
    return [{ note, start, x: Math.min(Math.max(x(start), 0), width) }]
  })
  placed.sort((a, b) => a.start.getTime() - b.start.getTime())

  const end = width + CHIP_SIZE / 2
  const draw = (chip: Omit<RailChip, 'left'>): RailChip => ({
    ...chip,
    left: Math.min(chip.x - CHIP_SIZE / 2, end - chipWidth(chip.notes.length)),
  })
  const chips: RailChip[] = []
  for (const { note, start, x } of placed) {
    let chip = draw({ x, first: start, last: start, notes: [note] })
    let before = chips.at(-1)
    while (before && chip.left < before.left + chipWidth(before.notes.length)) {
      chips.pop()
      chip = draw({ ...before, last: chip.last, notes: [...before.notes, ...chip.notes] })
      before = chips.at(-1)
    }
    chips.push(chip)
  }
  for (const chip of chips) chip.notes.sort(stackOrder)
  return chips
}
