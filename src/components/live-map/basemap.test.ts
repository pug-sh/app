import type { ExpressionSpecification } from 'maplibre-gl'
import { expect, it, vi } from 'vitest'
import { speak } from '@/test/speak'
import { BUILTINS } from '@/theme/builtin'
import { compileVariant } from '@/theme/compile'

vi.mock('@/lib/maplibre', () => ({
  cssColorToRgb: (value: string) => value,
  ensurePmtilesProtocol: () => {},
  mapAssetsOrigin: () => 'https://maps.example.com',
}))

const { buildBasemapStyle } = await import('./basemap')

const access = { contrast: 'standard', vision: 'standard' } as const
const { tokens } = compileVariant({ id: 'pug', builtin: true, family: BUILTINS.pug, polarity: 'light', access })

// What the map writes on a place, from every layer that writes one.
const labelsOf = (place: Record<string, string>) => {
  const { layers } = buildBasemapStyle({ dark: false, high: false, tokens })
  const labels = layers.flatMap(layer => (layer.type === 'symbol' ? [layer.layout?.['text-field']] : []))
  expect(labels.length).toBeGreaterThan(5)
  const written = labels.map(label => {
    const [first, ...names] = label as ExpressionSpecification
    expect(first).toBe('coalesce')
    return names.map(name => place[(name as ['get', string])[1]]).find(Boolean)
  })
  return [...new Set(written)]
}

const MOSCOW = { name: 'Москва', 'name:en': 'Moscow', 'name:ru': 'Москва' }
const BERLIN = { name: 'Berlin', 'name:en': 'Berlin', 'name:ru': 'Берлин' }

it('writes each place once, in English', () => {
  expect(labelsOf(MOSCOW)).toEqual(['Moscow'])
  expect(labelsOf({ name: '東京' })).toEqual(['東京'])
})

it('writes it in the app’s language, or in English where the map has no such name', () => {
  speak('ru')
  expect(labelsOf(BERLIN)).toEqual(['Берлин'])
  expect(labelsOf({ name: '東京', 'name:en': 'Tokyo' })).toEqual(['Tokyo'])
})

it('writes it in Simplified Chinese, of the two the map has', () => {
  speak('zh')
  const names = { name: 'Москва', 'name:en': 'Moscow', 'name:zh-Hans': '莫斯科', 'name:zh-Hant': '莫斯科市' }
  expect(labelsOf(names)).toEqual(['莫斯科'])
})
