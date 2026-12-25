import { t } from '@lingui/core/macro'
import type { CountryActivity } from '@/components/activity-map-view'
import { CountryFlag } from '@/components/country-flag'
import { formatCountryName } from '@/lib/location'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import { cn } from '@/lib/utils'
import { ROW_BUTTON, rowButton, usePartMenu } from './charts/part-menu'
import { countryPart } from './map'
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
  const { leads, open, shown, menu } = usePartMenu('country')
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
        {top.map(({ iso }, index) => {
          const [part, name] = [countryPart(iso), formatCountryName(iso)]
          const button =
            leads(part) &&
            rowButton(shown?.values?.[COUNTRY_PROPERTY] === iso, (under, byKeyboard) =>
              open(part, name, under, byKeyboard),
            )
          return (
            <li key={iso}>
              <div
                className={cn(
                  'flex items-center gap-2 text-xs',
                  button && cn(ROW_BUTTON, '-mx-1.5 rounded-md px-1.5 transition-colors hover:bg-muted/40'),
                )}
                {...button}
              >
                <CountryFlag code={iso} size={14} />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{name}</span>
                <span className="tabular-nums text-foreground">{values[index]}</span>
              </div>
            </li>
          )
        })}
      </ol>
      <div aria-hidden>
        <div className="h-1.5 rounded-full" style={{ background: SCALE }} />
        <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>{formatValue(Math.min(...counts), valueFormat, 'short')}</span>
          <span>{formatValue(Math.max(...counts), valueFormat, 'short')}</span>
        </div>
      </div>
      {menu}
    </aside>
  )
}
