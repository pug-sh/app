import { timestampMs } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { MAX_LANES } from './note-ranges'

// The rail: a row of chips under a time-series chart's plot, one for each place that holds notes, and under them lanes
// for the bars of its ranges. All in px.
export const CHIP_SIZE = 24
export const CHIP_ICON = 16
export const LANE_HEIGHT = 6

// The pill over the plot, for the notes that cover all of the window.
export const PILL_HEIGHT = 24

export const railHeight = (lanes: number) => 28 + LANE_HEIGHT * (Math.min(Math.max(lanes, 1), MAX_LANES + 1) - 1)

// Chips that would overlap draw as one stack, which shows this many of its notes, each this far from the one above
// it, and counts the rest.
export const STACK_SHOWN = 3
export const STACK_OFFSET = 8

// How wide a chip holding so many notes draws. A digit takes up to 8 px at text-xs.
export const chipWidth = (notes: number) => {
  const faces = CHIP_SIZE + (Math.min(notes, STACK_SHOWN) - 1) * STACK_OFFSET
  return notes > STACK_SHOWN ? faces + 4 + 8 * `+${notes - STACK_SHOWN}`.length : faces
}

// x is where its first note is in the plot and left is where it draws from. first and last are where its first and last
// notes are at, and notes[0] is the top of its stack.
export type RailChip = { x: number; left: number; first: Date; last: Date; notes: Annotation[] }

// A chart's own notes before those from other charts, whose ids muted has. Then people's before pug's, then the latest,
// then the one written last.
export const stackOrder = (muted: ReadonlySet<string>) => (a: Annotation, b: Annotation) =>
  Number(muted.has(a.id)) - Number(muted.has(b.id)) ||
  Number(b.origin === Origin.PERSON) - Number(a.origin === Origin.PERSON) ||
  ms(b.startTime) - ms(a.startTime) ||
  ms(b.createTime) - ms(a.createTime)

const ms = (time: Annotation['startTime']) => (time ? timestampMs(time) : 0)

// Places each note, where it is at, on a plot width px wide. A chip is centred on its first note's time, or ends where
// one at the plot's end would when it is too wide for that. One that would cover the chip before it joins it, so no two
// overlap.
export function layoutRail(
  notes: { note: Annotation; at: Date }[],
  x: (time: Date) => number,
  width: number,
  muted: ReadonlySet<string> = new Set(),
): RailChip[] {
  const placed = notes.map(({ note, at }) => ({ note, at, x: Math.min(Math.max(x(at), 0), width) }))
  placed.sort((a, b) => a.at.getTime() - b.at.getTime())

  const end = width + CHIP_SIZE / 2
  const draw = (chip: Omit<RailChip, 'left'>): RailChip => ({
    ...chip,
    left: Math.min(chip.x - CHIP_SIZE / 2, end - chipWidth(chip.notes.length)),
  })
  const chips: RailChip[] = []
  for (const { note, at, x } of placed) {
    let chip = draw({ x, first: at, last: at, notes: [note] })
    let before = chips.at(-1)
    while (before && chip.left < before.left + chipWidth(before.notes.length)) {
      chips.pop()
      chip = draw({ ...before, last: chip.last, notes: [...before.notes, ...chip.notes] })
      before = chips.at(-1)
    }
    chips.push(chip)
  }
  for (const chip of chips) chip.notes.sort(stackOrder(muted))
  return chips
}
