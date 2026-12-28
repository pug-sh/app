import { msg } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { CSSProperties } from 'react'
import { formatCount, formatPercent, formatShort } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { statTileFill } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { CompiledTheme } from '@/theme/compile'
import { fontAttributes } from '@/theme/fonts'
import { statTileAt } from '@/theme/style'
import { usePreviewStrength } from './preview-strength'

const AREA = 'M0,62 L9,58 L18,60 L27,48 L36,50 L45,36 L54,40 L63,26 L72,30 L81,18 L90,22 L100,12'
const SMALL_CHART = 'M0,16 L20,11 L40,13 L60,6 L80,8 L100,3'
const AREA2 = 'M0,72 L9,70 L18,66 L27,68 L36,60 L45,62 L54,54 L63,56 L72,50 L81,52 L90,44 L100,46'

const NAV = [msg`Insights`, msg`Dashboards`, msg`Profiles`]
const PAGE_NAME = 'px-1.5 py-1 font-(family-name:--nav-font) font-(--nav-weight)'
// Fixed sample values, never customer data.
const FIGURES = [
  {
    label: msg({ message: 'Active users', context: 'where there is little room' }),
    value: () => formatCount(12_480),
    delta: 8.2,
    tone: 'text-positive',
  },
  { label: msg`Events`, value: () => formatShort(1_200_000), delta: 3.1, tone: 'text-positive' },
  { label: msg`Churn`, value: () => formatPercent(2.4, 1), delta: 0.6, tone: 'text-negative' },
]

// A miniature dashboard, the close look at a theme. Its root carries every token, so the plain token classes inside
// read this theme's colours, not the page's: the mapping is `@theme inline`, so a utility reads the variable where
// it's used. Its fonts go the same way, every one named, and `font-sans` starts the text over from them. No `dark:`
// classes in here, since the page's mode says nothing about this theme.
const ThemeLargePreview = ({ compiled }: { compiled: Pick<CompiledTheme, 'vars' | 'data' | 'style' | 'fonts'> }) => {
  const { data, style } = compiled
  const [first, second] = data.categorical.map((color, i) => statTileAt(style, i)?.color ?? color)
  const { strokeWidth, fillOpacity } = usePreviewStrength(style)
  const tileClass = cn(
    'rounded-md border bg-card',
    style.tiles === 'card' ? 'border-transparent shadow-sm' : 'border-border',
  )
  // The app fills under a single line as the theme says, and under several as it always has.
  const lines = [{ d: AREA, stroke: first.line }]
  if (style.area === null) lines.push({ d: AREA2, stroke: second.line })

  return (
    <div
      aria-hidden
      {...fontAttributes(compiled.fonts)}
      style={compiled.vars as CSSProperties}
      className="flex h-60 overflow-hidden rounded-lg border border-border bg-background font-sans text-xs text-foreground"
    >
      <div className="w-24 shrink-0 space-y-1 bg-sidebar p-2 text-sidebar-foreground">
        {/* oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name */}
        <p className="px-1.5 py-1 font-medium">Pug</p>
        <p className={cn(PAGE_NAME, 'rounded-md bg-sidebar-accent text-sidebar-accent-foreground')}>
          <Trans>Overview</Trans>
        </p>
        {NAV.map(item => (
          <p key={item.id} className={PAGE_NAME}>
            {i18n._(item)}
          </p>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-title text-base">
            <Trans>Overview</Trans>
          </span>
          <span className="shrink-0 rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground">
            <Trans>New dashboard</Trans>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {FIGURES.map(({ label, value, delta, tone }, i) => {
            const tile = statTileAt(style, i)
            const picked = i === 0
            const solid = picked ? tile?.fill?.picked : undefined
            const outline = picked && tile ? { borderColor: `${tile.color.line}80` } : undefined
            return (
              <div
                key={label.id}
                className={cn(
                  'min-w-0',
                  tile && !tile.fill && [tileClass, 'p-1.5'],
                  tile?.fill && 'rounded-md bg-background p-1.5 text-foreground',
                )}
                style={statTileFill(tile, picked) ?? outline}
              >
                <p className="truncate text-muted-foreground">{i18n._(label)}</p>
                <p className="font-title text-sm tabular-nums">{value()}</p>
                <p className={cn('tabular-nums', tone, tile?.fill && 'w-fit rounded-full bg-card px-1.5')}>
                  +{formatPercent(delta, 1)}
                </p>
                {tile && (
                  <svg viewBox="0 0 100 18" preserveAspectRatio="none" className="mt-1 h-3.5 w-full">
                    <path
                      d={SMALL_CHART}
                      fill="none"
                      stroke={solid?.ink ?? tile.color.line}
                      strokeWidth={0.75 * strokeWidth}
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                )}
              </div>
            )
          })}
        </div>
        <div className={cn(tileClass, 'flex min-h-0 flex-1 flex-col gap-1 p-2')}>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-(family-name:--title-font) font-[max(500,var(--title-weight))]">
              <Trans>Signups by week</Trans>
            </span>
            <span className="shrink-0 text-link">
              <Trans>View insight</Trans>
            </span>
          </div>
          <svg viewBox="0 0 100 80" preserveAspectRatio="none" className="min-h-0 w-full flex-1">
            <path data-chart="fill" d={`${AREA} L100,80 L0,80 Z`} fill={first.line} opacity={fillOpacity} />
            {lines.map(({ d, stroke }) => (
              <path
                key={d}
                data-chart="line"
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        </div>
      </div>
    </div>
  )
}

export default ThemeLargePreview
