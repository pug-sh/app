import { useAtomValue } from 'jotai'
import { useId } from 'react'
import { useChartStable } from '@/components/charts/chart-context'
import { accessModeAtom, resolvedThemeAtom } from '@/data/theme.atoms'
import { type RangeSpan, useHoveredRange, useRangeSpans } from './chart-notes'
import { useCategoryColor } from './note-chip'
import { MARKER_Y } from './rail-layout'

const FILL_OPACITY = { light: 0.08, dark: 0.12 } as const
const CORNER_RADIUS = 6
// How strong a band's sides are at rest, and how far under its line they get there, in px.
const SIDE_OPACITY = 0.5
const SIDE_FADE = 28
// How far from now an ongoing range starts to fade out, in px.
const FADE_WIDTH = 32

// Frames the time of each range that has a band, for a chart to draw behind its series, and of any that is pointed at: a
// tint under a line that runs from its marker to its end, so that all of it reads as the note's. clip is where the line
// can be.
export function AnnotationBands({ clip }: { clip?: string }) {
  const { innerHeight } = useChartStable()
  const spans = useRangeSpans()
  const hovered = useHoveredRange()
  return spans
    .filter(({ note, hasBand, left, right }) => left < right && (hasBand || note.id === hovered))
    .map(span => (
      <Band
        key={span.note.id}
        span={span}
        clip={clip}
        height={innerHeight}
        lit={span.note.id === hovered}
        dim={hovered !== undefined && span.note.id !== hovered}
      />
    ))
}

// The chart shell files its children by name, and minification mangles the function's.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
AnnotationBands.displayName = 'AnnotationBands'

// Up its start, along the middle of the markers and down its end, or level to an end that has no side.
const outlineOf = ({ left, right, startedBefore, continues, live }: RangeSpan, height: number) => {
  const r = Math.min(CORNER_RADIUS, (right - left) / 2)
  // No side where the window cuts it, as if it started or ended there, nor at now for one that has yet to end.
  /* oxlint-disable lingui/no-unlocalized-strings -- an SVG path */
  const start = startedBefore
    ? `M${left},${MARKER_Y}`
    : `M${left},${height} L${left},${MARKER_Y + r} A${r} ${r} 0 0 1 ${left + r},${MARKER_Y}`
  const end =
    continues || live
      ? `L${right},${MARKER_Y}`
      : `L${right - r},${MARKER_Y} A${r} ${r} 0 0 1 ${right},${MARKER_Y + r} L${right},${height}`
  /* oxlint-enable lingui/no-unlocalized-strings */
  return `${start} ${end}`
}

function Band({
  span,
  clip,
  height,
  lit,
  dim,
}: {
  span: RangeSpan
  clip?: string
  height: number
  lit: boolean
  dim: boolean
}) {
  const { note, left, right, live } = span
  const color = useCategoryColor(note.category)
  const polarity = useAtomValue(resolvedThemeAtom)
  const { contrast } = useAtomValue(accessModeAtom)
  const id = useId()
  const outline = outlineOf(span, height)
  // With the half of the line that is outside the range.
  const area = { x: left - 1, y: MARKER_Y - 1, width: right - left + 1, height: height - MARKER_Y + 1 }
  return (
    <g
      data-note-band={note.id}
      opacity={dim ? 0.35 : undefined}
      className="pointer-events-none duration-120 motion-safe:animate-in motion-safe:transition-opacity motion-safe:fade-in"
    >
      <linearGradient id={`${id}line`} gradientUnits="userSpaceOnUse" x2={0} y1={MARKER_Y} y2={MARKER_Y + SIDE_FADE}>
        <stop stopColor={color} />
        <stop offset={1} stopColor={color} stopOpacity={lit || contrast === 'high' ? 1 : SIDE_OPACITY} />
      </linearGradient>
      {live ? (
        <mask id={`${id}fade`} maskUnits="userSpaceOnUse" {...area}>
          <linearGradient
            id={`${id}now`}
            gradientUnits="userSpaceOnUse"
            x1={Math.max(left, right - FADE_WIDTH)}
            x2={right}
          >
            <stop stopColor="white" />
            <stop offset={1} stopColor="white" stopOpacity={0} />
          </linearGradient>
          <rect {...area} fill={`url(#${id}now)`} />
        </mask>
      ) : null}
      <g mask={live ? `url(#${id}fade)` : undefined}>
        <path
          d={`${outline} L${right},${height} L${left},${height} Z`}
          fill={color}
          fillOpacity={FILL_OPACITY[polarity]}
        />
        <path d={outline} fill="none" stroke={`url(#${id}line)`} clipPath={clip} />
      </g>
    </g>
  )
}
