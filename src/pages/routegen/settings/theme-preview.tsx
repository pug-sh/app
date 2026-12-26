import type { CompiledTheme } from '@/theme/compile'
import { statTileAt } from '@/theme/style'
import { usePreviewStrength } from './preview-strength'

const CHART = 'M46,88 L62,82 L78,85 L94,73 L110,76 L126,63 L142,69 L158,56 L188,60'
const SMALL_CHART = 'M3,8.5 L8,6.5 L13,7.5 L18,4 L23,5'

// A row of stat tiles, for a theme that colours them. The first is picked, as on the Overview.
const StatTiles = ({ compiled: { vars, style } }: Props) =>
  [44, 74, 104, 134, 164].map((x, i) => {
    const tile = statTileAt(style, i)
    if (!tile) return null
    const picked = i === 0
    const { color, fill } = tile
    let outline: string | undefined
    if (!fill && style.tiles === 'outline') outline = vars['--border']
    if (picked && !fill) outline = `${color.line}80`
    const solid = picked ? fill?.picked : undefined
    return (
      <g key={x} transform={`translate(${x} 26)`}>
        <rect
          width="26"
          height="12"
          rx="2.5"
          fill={solid?.ground ?? fill?.ground ?? vars['--card']}
          stroke={outline}
          vectorEffect="non-scaling-stroke"
        />
        <path d={SMALL_CHART} fill="none" stroke={solid?.ink ?? color.line} vectorEffect="non-scaling-stroke" />
      </g>
    )
  })

type Props = { compiled: Pick<CompiledTheme, 'vars' | 'data' | 'style'> }

// A tiny Pug drawn from a theme's own compiled variant, so it can preview themes that aren't active. One drawing
// that fills whatever box it's given. SVG attributes, not inline styles: happy-dom drops oklch() from a style, so a
// test couldn't see what's drawn.
const ThemePreview = ({ compiled }: Props) => {
  const { vars, data, style } = compiled
  const [picked] = style.stats
  const line = (picked?.color ?? data.categorical[0]).line
  const { strokeWidth, fillOpacity } = usePreviewStrength(style)
  const item = vars['--sidebar-foreground']
  // The stat tiles take the link's place, and a little of the chart's.
  const top = picked ? 42.5 : 38.5
  return (
    <svg aria-hidden viewBox="0 0 200 112" preserveAspectRatio="none" className="block size-full">
      <rect width="200" height="112" fill={vars['--background']} />
      <rect width="34" height="112" fill={vars['--sidebar']} />
      <rect x="7" y="12" width="20" height="3" rx="1.5" fill={item} opacity=".4" />
      <rect x="7" y="20" width="20" height="3" rx="1.5" fill={item} />
      <rect x="7" y="28" width="20" height="3" rx="1.5" fill={item} opacity=".4" />
      <rect x="7" y="36" width="20" height="3" rx="1.5" fill={item} opacity=".4" />
      <rect x="44" y="13" width="64" height="5" rx="2.5" fill={vars['--foreground']} />
      <rect x="136" y="9" width="54" height="13" rx="4" fill={vars['--primary']} />
      <rect x="147" y="14.5" width="32" height="2" rx="1" fill={vars['--primary-foreground']} />
      {picked ? (
        <StatTiles compiled={compiled} />
      ) : (
        <rect x="44" y="28" width="66" height="3" rx="1.5" fill={vars['--link']} />
      )}
      <rect
        x="44.5"
        y={top}
        width="145"
        height={102.5 - top}
        rx="4"
        fill={vars['--card']}
        stroke={style.tiles === 'card' ? undefined : vars['--border']}
        vectorEffect="non-scaling-stroke"
      />
      <path data-chart="fill" d={`${CHART} L188,101 L46,101 Z`} fill={line} opacity={fillOpacity} />
      <path
        data-chart="line"
        d={CHART}
        fill="none"
        stroke={line}
        strokeWidth={strokeWidth}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export default ThemePreview
