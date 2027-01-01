import { describe, expect, it } from 'vitest'
import { fitNumbers } from './fit-numbers'

// As they are worked out for plain counts, whose longest line takes 180px with its whole name.
const EVENTS = { named: false, column: 144, withTrend: 144, line: 128, wholeLine: 180, list: 176, chart: 184 }
const SPLIT = { ...EVENTS, named: true, column: 128, withTrend: 128 }

const HALF = { width: 438, height: 238 }
const THIRD = { width: 276, height: 238 }
const PHONE = { width: 324, height: 254 }
const SMALLEST = { width: 114, height: 185 }

const fit = (
  room: Parameters<typeof fitNumbers>[0],
  numbers: Parameters<typeof fitNumbers>[1],
  options: Partial<Parameters<typeof fitNumbers>[2]> = {},
) => fitNumbers(room, numbers, { canStandBeside: true, ...options })

describe('numbers that leave the chart its height', () => {
  // The widest and the lowest tile of each kind, as measured in a browser.
  it.each([
    ['half at 1280px', HALF, 4],
    ['half at 1440px', { width: 518, height: 238 }, 6],
    ['half at 1920px', { width: 757, height: 238 }, 8],
    ['a third at 1280px', THIRD, 2],
    ['a third at 1440px', { width: 329, height: 238 }, 4],
    ['a third at 1920px', { width: 489, height: 238 }, 6],
    ['a phone', PHONE, 4],
    ['the smallest', SMALLEST, 1],
  ])('stay as they are, and one more no longer fits: %s', (_, room, most) => {
    expect(fit(room, { ...EVENTS, count: most })).toEqual({ form: 'usual', shown: most })
    expect(fit(room, { ...EVENTS, count: most + 1 }).form).not.toBe('usual')
  })

  it.each([
    ['half at 1280px', HALF, 12],
    ['half at 1920px', { width: 757, height: 238 }, 20],
    ['a third at 1280px', THIRD, 8],
  ])('do so as the values of a split too: %s', (_, room, most) => {
    expect(fit(room, { ...SPLIT, count: most })).toEqual({ form: 'usual', shown: most })
    expect(fit(room, { ...SPLIT, count: most + 1 }).form).not.toBe('usual')
  })

  it.each([114, 438])('has one alone stay in the lowest tile, also at the next answer: %ipx', width => {
    const room = { width, height: 150 }
    expect(fit(room, { ...EVENTS, count: 1 })).toEqual({ form: 'usual', shown: 1 })
    expect(fit(room, { ...EVENTS, count: 1 }, { kept: 'usual' })).toEqual({ form: 'usual', shown: 1 })
  })

  it('counts the columns that a longer value leaves', () => {
    expect(fit(HALF, { ...SPLIT, column: 152, line: 152, withTrend: 152, count: 9 }).form).not.toBe('usual')
  })

  // A trend needs a wider column, and goes where two of those don't fit.
  it.each([
    [{ width: 437, height: 238 }, 12],
    [HALF, 8],
  ])('counts those with a trend where there is room for it: %o', (room, most) => {
    const numbers = { ...SPLIT, withTrend: 211 }
    expect(fit(room, { ...numbers, count: most })).toEqual({ form: 'usual', shown: most })
    expect(fit(room, { ...numbers, count: most + 1 }).form).not.toBe('usual')
  })

  it('goes by the size of the type', () => {
    const larger = { ...HALF, rem: 20 }
    const numbers = { ...EVENTS, column: 180, withTrend: 180, line: 160, wholeLine: 225 }
    expect(fit(larger, { ...numbers, count: 2 }).form).toBe('usual')
    expect(fit(larger, { ...numbers, count: 3 }).form).toBe('beside')
  })
})

describe('numbers that no longer fit above the chart', () => {
  it.each([
    [5, 5],
    [8, 8],
    [9, 7],
    [25, 7],
  ])('stand beside it, as many as the height holds: %i', (count, shown) => {
    expect(fit(HALF, { ...EVENTS, count })).toEqual({ form: 'beside', shown })
    if (count > 12) expect(fit(HALF, { ...SPLIT, count })).toEqual({ form: 'beside', shown })
  })

  it.each([
    [375, 'lines'],
    [376, 'beside'],
  ])('leave the chart its width too: %ipx', (width, form) => {
    expect(fit({ width, height: 238 }, { ...EVENTS, count: 9 }).form).toBe(form)
  })

  it('need more of it where they are long, and so does the chart', () => {
    const formAt = (width: number, longer: Partial<typeof EVENTS>) =>
      fit({ width, height: 238 }, { ...EVENTS, ...longer, count: 9 }).form
    expect([399, 400].map(width => formAt(width, { list: 200 }))).toEqual(['lines', 'beside'])
    expect([411, 412].map(width => formAt(width, { chart: 220 }))).toEqual(['lines', 'beside'])
  })

  it('stay above a chart that needs the width, in two fifths of the height', () => {
    const above = { canStandBeside: false }
    expect(fit(HALF, { ...EVENTS, count: 6 }, above)).toEqual({ form: 'lines', columns: 2, shown: 6 })
    expect(fit(HALF, { ...EVENTS, count: 7 }, above)).toEqual({ form: 'lines', columns: 2, shown: 5 })
    expect(fit(HALF, { ...SPLIT, count: 25 }, above)).toEqual({ form: 'lines', columns: 3, shown: 8 })
  })

  it('take as many columns as their names leave, and two with names that are cut', () => {
    const above = { canStandBeside: false }
    const columns = (wholeLine: number) => fit(HALF, { ...EVENTS, wholeLine, count: 9 }, above).columns
    expect([90, 135, 136, 300].map(columns)).toEqual([3, 3, 2, 2])
  })

  it('have their whole names where there is a line for each, and go in two columns from the next one on', () => {
    expect(fit(THIRD, { ...EVENTS, count: 3 })).toEqual({ form: 'lines', columns: 1, shown: 3 })
    expect(fit(THIRD, { ...EVENTS, count: 4 })).toEqual({ form: 'lines', columns: 2, shown: 4 })
    expect(fit(THIRD, { ...EVENTS, wholeLine: 120, count: 3 })).toEqual({ form: 'lines', columns: 2, shown: 3 })
  })

  it('are all left out beside a chart that is lower than a line', () => {
    expect(fit({ width: 438, height: 12 }, { ...EVENTS, count: 5 })).toEqual({ form: 'beside', shown: 0 })
  })

  it('say at least one of them, and how many more there are', () => {
    expect(fit({ width: 114, height: 153 }, { ...EVENTS, count: 2 })).toEqual({ form: 'lines', columns: 1, shown: 2 })
    expect(fit({ width: 114, height: 153 }, { ...EVENTS, count: 5 })).toEqual({ form: 'lines', columns: 1, shown: 1 })
  })
})

// Nobody can tell its parts without their names, and it can be read at half the height.
describe('the numbers of a pie', () => {
  const pie = { shrinks: true }

  it.each([
    ['a third at 1280px', THIRD, 12],
    ['a third at 1440px', { width: 329, height: 238 }, 12],
    ['a phone', PHONE, 12],
    ['the smallest', SMALLEST, 4],
  ])("stay above it while it gets smaller, where they can't stand beside it: %s", (_, room, most) => {
    expect(fit(room, { ...SPLIT, count: most }, pie)).toEqual({ form: 'usual', shown: most })
    expect(fit(room, { ...SPLIT, count: most + 1 }, pie).form).toBe('lines')
  })

  it('do so too where somebody chose that place', () => {
    const chosen = { ...pie, canStandBeside: false }
    expect(fit(HALF, { ...SPLIT, count: 18 }, chosen)).toEqual({ form: 'usual', shown: 18 })
    expect(fit(HALF, { ...SPLIT, count: 19 }, chosen).form).toBe('lines')
  })

  it('stand beside it as soon as they do beside any other chart', () => {
    expect(fit(HALF, { ...SPLIT, count: 12 }, pie)).toEqual({ form: 'usual', shown: 12 })
    expect(fit(HALF, { ...SPLIT, count: 13 }, pie)).toEqual({ form: 'beside', shown: 7 })
  })

  it('stay there once a later answer has more of them, whose place is for the rest', () => {
    expect(fit(THIRD, { ...SPLIT, count: 13 }, { ...pie, kept: 'usual' })).toEqual({ form: 'usual', shown: 11 })
  })
})

describe('a later answer to the same question', () => {
  it('leaves a split above its chart, where the last place is for the rest of it', () => {
    expect(fit(HALF, { ...SPLIT, count: 13 }, { kept: 'usual' })).toEqual({ form: 'usual', shown: 11 })
    expect(fit(HALF, { ...SPLIT, count: 9 }, { kept: 'usual' })).toEqual({ form: 'usual', shown: 9 })
  })

  it('leaves it beside the chart, or in its lines, also once it would fit as ever', () => {
    expect(fit(HALF, { ...SPLIT, count: 9 }, { kept: 'beside' })).toEqual({ form: 'beside', shown: 7 })
    expect(fit(THIRD, { ...SPLIT, count: 8 }, { kept: 'lines' })).toEqual({ form: 'lines', columns: 2, shown: 5 })
  })

  it('leaves it there as well once it has a single number', () => {
    expect(fit(HALF, { ...SPLIT, count: 1 }, { kept: 'beside' })).toEqual({ form: 'beside', shown: 1 })
    expect(fit(THIRD, { ...SPLIT, count: 1 }, { kept: 'lines' })).toEqual({ form: 'lines', columns: 2, shown: 1 })
  })

  it('leaves it there as well where its numbers are longer now, or shorter', () => {
    expect(fit(HALF, { ...SPLIT, list: 260, count: 13 }, { kept: 'beside' }).form).toBe('beside')
    expect(fit(HALF, { ...SPLIT, count: 13 }, { kept: 'lines' }).form).toBe('lines')
  })
})
