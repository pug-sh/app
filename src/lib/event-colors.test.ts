import { describe, expect, it } from 'vitest'
import series from '@/theme/__fixtures__/series.json'
import { BUILTINS } from '@/theme/builtin'
import { compileDataPalette } from '@/theme/data-palette'
import { PUG_CANVAS } from '@/theme/fit'
import {
  fadedSeriesColor,
  getIndexedColor,
  getSeriesColor,
  OTHERS_SERIES_COLOR,
  setSeriesPalette,
} from './event-colors'

// Golden: every colour the series palette hands out matches the pinned one, byte for byte, in both modes, badge text
// included. A deliberate retune moves both together.
describe.each(['light', 'dark'] as const)('series colours on Pug %s', polarity => {
  const golden = series[polarity]
  setSeriesPalette(
    compileDataPalette(BUILTINS.pug.variants[polarity]?.data, polarity, 'standard', PUG_CANVAS[polarity]),
  )

  it('match today for every named, family and unmapped event', () => {
    setSeriesPalette(
      compileDataPalette(BUILTINS.pug.variants[polarity]?.data, polarity, 'standard', PUG_CANVAS[polarity]),
    )
    for (const [name, line] of Object.entries(golden.named)) {
      const ink = (golden.ink as Record<string, string>)[name]
      expect(getSeriesColor(name), name).toEqual({ line, fill: `${line}1a`, dot: line, ink })
    }
  })

  it('match today for generic labels and breakdown indices', () => {
    setSeriesPalette(
      compileDataPalette(BUILTINS.pug.variants[polarity]?.data, polarity, 'standard', PUG_CANVAS[polarity]),
    )
    golden.generic.forEach((line, i) => expect(getSeriesColor(`Step ${i + 1}`, i).line).toBe(line))
    golden.indexed.forEach((line, i) => expect(getIndexedColor(i).line).toBe(line))
  })
})

it('colours an event named after an Object.prototype key like any other', () => {
  setSeriesPalette(compileDataPalette(undefined, 'light', 'standard', PUG_CANVAS.light))
  expect(typeof getSeriesColor('constructor').dot).toBe('string')
})

it('fades a reference series with alpha', () => {
  expect(fadedSeriesColor({ line: '#2563eb', fill: '#2563eb1a', dot: '#2563eb' })).toEqual({
    line: '#2563eb99',
    fill: '#2563eb1a',
    dot: '#2563eb99',
  })
})

it('leaves a color that is not plain hex as it is', () => {
  expect(fadedSeriesColor(OTHERS_SERIES_COLOR)).toEqual(OTHERS_SERIES_COLOR)
})
