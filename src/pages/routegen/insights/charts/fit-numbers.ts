// How the numbers of a tile and its chart share the tile. The widths and heights are in px, and `rem` is the browser's.

// What a chart needs (`chartClassName` in content.tsx), and the gap between it and its numbers.
const CHART_HEIGHT = 120
const GAP_REM = 0.75

// As summary-stats.tsx draws them, in rem: a number over its small figures, and one with its name on a line.
const BLOCK = { height: 2.75, rowGap: 1, columnGap: 1.25 }
const LINE = { height: 1.25, rowGap: 0.5, columnGap: 1 }

// Beside a chart they take this, its gap of 1rem included, and leave it that.
const LIST_REM = 12
export const CHART_WIDTH = 184

// Those above a chart that no longer all fit leave it most of the height.
const MOST_ABOVE = 2 / 5

export type Room = { width: number; height: number; rem?: number }

export type NumberWidths = {
  count: number
  // Whether each is on a line with its name anyway, as the values of a split are.
  named: boolean
  // The least width of a column of them as ever, and of one that shows their trends.
  column: number
  withTrend: number
  // The same of a line, and what the longest one takes with its whole name.
  line: number
  wholeLine: number
}

export type Fit = {
  // As ever, above or below the chart. Or each on a line with its name: there too, or beside the chart.
  form: 'usual' | 'lines' | 'beside'
  // How many of them there is room for, where the last place goes to "+3 more".
  shown: number
  columns?: number
}

// The small part is for two halves that add up to a hair more than the whole.
const howMany = (room: number, each: number, gap: number) => Math.floor((room + gap) / (each + gap) + 1e-6)

/**
 * Where the numbers of a tile go, and how many it has room for. They stay as ever while that leaves the chart its height.
 *
 * `kept` is where they are, for a later answer to the same question, which can have a value more or fewer.
 */
export const fitNumbers = (
  { width, height, rem = 16 }: Room,
  { count, named, column, withTrend, line, wholeLine }: NumberWidths,
  { canStandBeside, kept }: { canStandBeside: boolean; kept?: Fit['form'] },
): Fit => {
  const left = height - CHART_HEIGHT - GAP_REM * rem
  const rowsIn = (room: number, { height, rowGap }: typeof LINE) => howMany(room, height * rem, rowGap * rem)
  const upTo = (places: number) => (count <= places ? count : places - 1)

  const usual = named ? LINE : BLOCK
  const track = width >= 2 * withTrend + rem ? withTrend : column
  const columns = Math.max(1, howMany(width, track, usual.columnGap * rem))
  const places = columns * rowsIn(left, usual)
  if (count === 1) return { form: 'usual', shown: 1 }
  if (!kept || kept === 'usual') {
    if (count <= places) return { form: 'usual', shown: count }
    if (kept && named && places > 1) return { form: 'usual', shown: places - 1 }
  }

  if (canStandBeside && width >= LIST_REM * rem + CHART_WIDTH) {
    return { form: 'beside', shown: upTo(rowsIn(height, LINE)) }
  }

  const half = (width - LINE.columnGap * rem) / 2
  const narrowest = Math.max(line, Math.min(wholeLine, half))
  const lineColumns = named ? columns : Math.max(1, howMany(width, narrowest, LINE.columnGap * rem))
  const rows = rowsIn(Math.min(left, height * MOST_ABOVE), LINE)
  return { form: 'lines', columns: lineColumns, shown: upTo(Math.max(2, lineColumns * rows)) }
}
