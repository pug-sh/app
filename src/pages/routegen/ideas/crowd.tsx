import type { ComponentProps } from 'react'

// From the top of each one's head.
const FIGURE = 'a2.9,2.9,0,1,1,0,5.8a2.9,2.9,0,1,1,0-5.8zm-5.2,14.7v-2.4a5.2,5.2,0,0,1,10.4,0v2.4z'
const DOT = 'a1.5,1.5,0,1,1,0,3a1.5,1.5,0,1,1,0-3z'

// A hundred are little figures, a thousand are dots, and more than that nobody could count.
const SIZES = new Map([
  [100, { columns: 10, across: 17, down: 21, left: 6, top: 0.3, height: 206, shape: FIGURE }],
  [1000, { columns: 40, across: 4.15, down: 4.15, left: 1.5, top: 0, height: 104, shape: DOT }],
])

const People = ({
  heads,
  shape,
  ...look
}: { heads: { x: number; y: number }[]; shape: string } & ComponentProps<'path'>) => (
  <path d={heads.map(({ x, y }) => `M${x.toFixed(1)},${y.toFixed(1)}${shape}`).join('')} {...look} />
)

/** A round number of people, with so many of them in colour. */
export const Crowd = ({ count, of, color }: { count: number; of: number; color: string }) => {
  const size = SIZES.get(of)
  if (!size) return null
  const { columns, across, down, left, top, height, shape } = size
  const heads = Array.from({ length: of }, (_, i) => ({
    x: left + (i % columns) * across,
    y: top + Math.floor(i / columns) * down,
  }))
  return (
    <svg viewBox={`0 0 166 ${height}`} className="w-full" aria-hidden>
      {count > 0 && <People heads={heads.slice(0, count)} shape={shape} fill={color} />}
      {count < of && <People heads={heads.slice(count)} shape={shape} className="fill-foreground/11" />}
    </svg>
  )
}
