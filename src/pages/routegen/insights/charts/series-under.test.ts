import { describe, expect, it } from 'vitest'
import { type Box, barUnder, lineUnder, type Point } from './series-under'

describe('lineUnder', () => {
  const level = (y: number) => [0, 100, 200].map(x => ({ x, y }))

  it.each<[string, Point, number | undefined]>([
    ['on a line', { x: 50, y: 100 }, 0],
    ['a little off it', { x: 50, y: 115 }, 0],
    ['near the other', { x: 150, y: 190 }, 1],
    ['far from both', { x: 50, y: 150 }, undefined],
  ])('knows the line of a pointer %s', (_, at, line) => {
    expect(lineUnder(at, [level(100), level(200)])).toBe(line)
  })

  it('goes by the way to a steep line, not by how far up or down it is', () => {
    const steep = [
      { x: 0, y: 0 },
      { x: 20, y: 400 },
    ]
    expect(lineUnder({ x: 18, y: 100 }, [steep])).toBe(0)
  })

  // Straight from its first point to its second, it would be further off than the level line below.
  it.each<[string, Point]>([
    ['half way down', { x: 50, y: 93.75 }],
    ['where it levels off', { x: 87.5, y: 6.74 }],
  ])('follows a line round its bends, as the chart draws it: %s', (_, at) => {
    const falling = [
      { x: 0, y: 300 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
    ]
    expect(lineUnder(at, [falling, level(at.y + 6)])).toBe(0)
  })

  it('knows none where two are about as near', () => {
    const close = [level(100), level(106)]
    expect(lineUnder({ x: 50, y: 103 }, close)).toBeUndefined()
    expect(lineUnder({ x: 50, y: 98 }, close)).toBe(0)
  })

  it('has no line in a gap, and one at a point alone between two', () => {
    const [first, , last] = level(100)
    const alone = [undefined, { x: 100, y: 100 }, undefined, last]
    expect(lineUnder({ x: 50, y: 100 }, [[first, undefined, last]])).toBeUndefined()
    expect(lineUnder({ x: 104, y: 100 }, [alone])).toBe(0)
  })

  it('knows none on a chart without lines', () => {
    expect(lineUnder({ x: 0, y: 0 }, [])).toBeUndefined()
    expect(lineUnder({ x: 0, y: 0 }, [[]])).toBeUndefined()
  })
})

describe('barUnder', () => {
  // Side by side on a baseline at 100: a tall one and a short one.
  const pair: Box[] = [
    { left: 0, top: 50, width: 10, height: 50 },
    { left: 16, top: 98, width: 10, height: 2 },
  ]
  const pieces: Box[] = [
    { left: 0, top: 60, width: 10, height: 40 },
    { left: 0, top: 20, width: 10, height: 40 },
  ]

  it.each<[string, Point, number | undefined]>([
    ['on a bar', { x: 5, y: 60 }, 0],
    ['just above a short one', { x: 20, y: 85 }, 1],
    ['far above it', { x: 20, y: 50 }, undefined],
    ['between two', { x: 13, y: 99 }, undefined],
  ])('knows the bar of a pointer %s', (_, at, bar) => {
    expect(barUnder(at, pair, false)).toBe(bar)
  })

  it.each<[string, Point, number | undefined]>([
    ['on the lower piece', { x: 5, y: 70 }, 0],
    ['on the upper one', { x: 5, y: 59 }, 1],
    ['just above them', { x: 5, y: 15 }, undefined],
  ])('knows the piece of a stack of a pointer %s', (_, at, piece) => {
    expect(barUnder(at, pieces, true)).toBe(piece)
  })

  it('has nothing where no bar is drawn', () => {
    const empty = { left: 0, top: 100, width: 10, height: 0 }
    expect(barUnder({ x: 5, y: 99 }, [empty, undefined], false)).toBeUndefined()
    expect(barUnder({ x: 5, y: 100 }, [empty, undefined], true)).toBeUndefined()
  })
})
