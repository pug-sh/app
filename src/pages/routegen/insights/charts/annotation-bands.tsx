import { useAtomValue } from 'jotai'
import { useId } from 'react'
import { useChartStable } from '@/components/charts/chart-context'
import { resolvedThemeAtom } from '@/data/theme.atoms'
import { type RangeSpan, useHoveredRange, useRangeSpans } from './chart-notes'
import { useCategoryColor } from './note-chip'

const FILL_OPACITY = { light: 0.08, dark: 0.12 } as const
// How far from now an ongoing range starts to fade out, in px.
const FADE_WIDTH = 32

// Tints the plot over the time of each range, for a chart to draw behind its series. Ranges that overlap would mix into
// a tint of neither, so they have none but while one is pointed at.
export function AnnotationBands() {
  const { innerHeight } = useChartStable()
  const spans = useRangeSpans()
  const hovered = useHoveredRange()
  return spans
    .filter(({ note, crosses, left, right }) => left < right && (!crosses || note.id === hovered))
    .map(span => (
      <Band
        key={span.note.id}
        span={span}
        height={innerHeight}
        lit={span.note.id === hovered}
        dim={hovered !== undefined && span.note.id !== hovered}
      />
    ))
}

// The chart shell files its children by name, and minification mangles the function's.
AnnotationBands.displayName = 'AnnotationBands'

function Band({
  span: { note, left, right, startedBefore, continues, live },
  height,
  lit,
  dim,
}: {
  span: RangeSpan
  height: number
  lit: boolean
  dim: boolean
}) {
  const color = useCategoryColor(note.category)
  const polarity = useAtomValue(resolvedThemeAtom)
  const fade = useId()
  // None where the window cuts it, as if it started or ended there, nor at now for one that has yet to end.
  const edges = [...(startedBefore ? [] : [left]), ...(continues || live ? [] : [right])]
  return (
    <g
      data-note-band={note.id}
      opacity={dim ? 0.35 : undefined}
      className="pointer-events-none duration-120 motion-safe:animate-in motion-safe:transition-opacity motion-safe:fade-in"
    >
      {live ? (
        <linearGradient id={fade} gradientUnits="userSpaceOnUse" x1={Math.max(left, right - FADE_WIDTH)} x2={right}>
          <stop stopColor={color} />
          <stop offset={1} stopColor={color} stopOpacity={0} />
        </linearGradient>
      ) : null}
      <rect
        x={left}
        width={right - left}
        height={height}
        fill={live ? `url(#${fade})` : color}
        fillOpacity={FILL_OPACITY[polarity]}
      />
      {edges.map(x => (
        <line key={x} x1={x} x2={x} y2={height} stroke={color} strokeOpacity={lit ? 0.9 : 0.35} />
      ))}
    </g>
  )
}
