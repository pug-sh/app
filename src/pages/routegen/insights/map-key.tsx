import { t } from '@lingui/core/macro'
import type { CountryActivity } from '@/components/activity-map-view'
import { CountryFlag } from '@/components/country-flag'
import { formatCountryName } from '@/lib/location'
import { formatValue, formatValues, type ValueFormat } from './value-format'

const TOP = 5

// The map paints from 16% to 90% of the data hue on a square-root scale between its lowest and highest country
// (opacityForValue in activity-heatmap-map.tsx), so the key steps through the same curve.
const SCALE = `linear-gradient(to right, ${[0, 0.1, 0.25, 0.5, 0.75, 1]
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS gradient
  .map(at => `color-mix(in srgb, var(--chart-1) ${Math.round(16 + 74 * Math.sqrt(at))}%, transparent) ${at * 100}%`)
  .join(', ')})`

// Shown only where a wide tile leaves room beside the world, which keeps its own proportions.
export const MapKey = ({
  countries,
  valueFormat,
}: {
  countries: readonly CountryActivity[]
  valueFormat?: ValueFormat
}) => {
  if (countries.length === 0) return null
  const counts = countries.map(country => country.count)
  const top = countries.slice(0, TOP)
  const values = formatValues(
    top.map(country => country.count),
    valueFormat,
    'short',
  )
  return (
    <aside
      aria-label={t`Top countries`}
      className="hidden min-w-44 max-w-56 shrink-0 flex-col justify-center gap-4 @min-[36rem]:flex"
    >
      <ol className="space-y-1.5">
        {top.map((country, index) => (
          <li key={country.iso} className="flex items-center gap-2 text-xs">
            <CountryFlag code={country.iso} size={14} />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{formatCountryName(country.iso)}</span>
            <span className="tabular-nums text-foreground">{values[index]}</span>
          </li>
        ))}
      </ol>
      <div aria-hidden>
        <div className="h-1.5 rounded-full" style={{ background: SCALE }} />
        <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>{formatValue(Math.min(...counts), valueFormat, 'short')}</span>
          <span>{formatValue(Math.max(...counts), valueFormat, 'short')}</span>
        </div>
      </div>
    </aside>
  )
}
