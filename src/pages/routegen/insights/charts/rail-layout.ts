import { timestampMs } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { CHART_MARGIN } from './common'
import { MAX_LANES } from './note-ranges'

// A note's chip face, in the drawer and in its card. All in px.
export const CHIP_SIZE = 24
export const CHIP_ICON = 16

// The markers over a time-series chart's plot are bklit's: a badge this wide, centred this far above the plot, whose
// count reaches 33 px above it. The row they take is what bklit asks of the chart's top margin.
export const MARKER_SIZE = 28
export const MARKER_Y = -8
export const MARKER_ROW = 36
// How far a badge's count stands out to its right.
const COUNT_OVERHANG = 11
// How far a badge's shadow reaches past it, from the class in the vendored markers/marker-group.tsx.
const MARKER_SHADOW = 4

// Where a marker has to end for the chart's edge, just past the plot, to keep its shadow.
export const markerEnd = (width: number) => width + CHART_MARGIN.right - MARKER_SHADOW

// The rail under the plot holds the bars of its ranges, a lane each.
export const LANE_HEIGHT = 6
export const LANE_TOP = 4

// The pill over the plot, for the notes that cover all of the window.
export const PILL_HEIGHT = 24

export const railHeight = (lanes: number) => LANE_TOP + LANE_HEIGHT * Math.min(Math.max(lanes, 1), MAX_LANES + 1)

// A marker fans out this many of its notes, and its card lists them and counts the rest.
export const STACK_SHOWN = 3

// How wide a marker holding so many notes draws, with its count.
export const chipWidth = (notes: number) => MARKER_SIZE + (notes > 1 ? COUNT_OVERHANG : 0)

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

// Places each note, where it is at, on a plot width px wide. A marker is centred on its first note's time, or ends where
// one at the plot's end would when its count makes it too wide for that. One that would cover the marker before it
// joins it, so no two overlap.
export function layoutRail(
  notes: { note: Annotation; at: Date }[],
  x: (time: Date) => number,
  width: number,
  muted: ReadonlySet<string> = new Set(),
): RailChip[] {
  const placed = notes.map(({ note, at }) => ({ note, at, x: Math.min(Math.max(x(at), 0), width) }))
  placed.sort((a, b) => a.at.getTime() - b.at.getTime())

  const end = markerEnd(width)
  const draw = (chip: Omit<RailChip, 'left'>): RailChip => ({
    ...chip,
    left: Math.min(chip.x - MARKER_SIZE / 2, end - chipWidth(chip.notes.length)),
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
