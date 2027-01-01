import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { AnimatePresence, motion } from 'motion/react'
import {
  type CSSProperties,
  type MouseEvent,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { TooltipBox } from '@/components/charts/tooltip/tooltip-box'
import { TooltipContent, TooltipHeader } from '@/components/charts/tooltip/tooltip-content'
import { themeFontsAtom, themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { compactNumber, countRead } from '@/lib/format'
import { formatCount, formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { stepName } from '../helpers'
import type { PathFigures, SankeyChartData, SankeyNodeDatum } from '../user-flow'
import { plainLabelFont, plainLabelWidth, rootScale, shorten } from './helpers'
import {
  ColumnNames,
  countName,
  isPickedNode,
  PathNodeBar,
  PathNodeEnd,
  PathNodeSummary,
  PathPaints,
  pathNodeColor,
  pathNodeText,
} from './path-marks'
import { PathList, type Shape, usePathMenu } from './path-menu'
import {
  type LaidOutLink,
  type LaidOutNode,
  layoutSankey,
  type SankeyLayout,
  sankeyExtent,
  sankeyLinkPath,
  stepRange,
} from './sankey-layout'
import './sankey-chart.css'

const NODE_WIDTH = 12
const NODE_PADDING = 18
const PADDING_Y = 16
// Gap between a node and its label.
const LABEL_OFFSET = 6

// The names of the end columns stand in the gutters, which are as wide as the longest of them, up to a cap. Those of the
// columns between read into the gap before the next one, and end in an ellipsis where they are longer.
const MIN_GUTTER = 72
// Past this the labels start costing the flow more room than they are worth.
const MAX_GUTTER_RATIO = 0.24
// But with its paths, what everybody starts with has room in any font that a theme can name: page_view 100%.
const MIN_PATH_GUTTER_CAP = 110

// With `path` a flow has the names of its columns in a row of their own. In a box too narrow for all of it, the name of
// its event and how many did it stand in two more rows above that, since beside the event they take the room of a column.
const NAMES_ROW = 18
const PICKED_ROWS = 28
const NARROW_GUTTER = 4
// How long the name of an event above a narrow chart gets.
const PICKED_NAME_WIDTH = 150
// Between the name of a step and its share, and between two lines.
const SHARE_GAP = 5
const LINE_HEIGHT = 16

// Pixels the busiest column's bands get to share, over and above the padding between its
// nodes. A column pays that padding first, so on a short viewport a 20-node step spends
// everything on gaps and draws every band as a hairline. Below this the chart grows its own
// canvas and the container scrolls instead of compressing.
const MIN_FLOW_HEIGHT = 260
// How tall a flow is at least where it has a page to itself.
const PAGE_HEIGHT = 420
// Enough room between two columns for a name such as product_viewed and its share. Six of them fit a window of 1366px.
const MIN_COLUMN_WIDTH = 146

type Gutters = { left: number; right: number }

// The names are in rem, so the browser's font size setting scales the room they need.
const neededWidth = ({ left, right }: Gutters, stepCount: number) =>
  left + right + NODE_WIDTH + Math.max(stepCount - 1, 0) * MIN_COLUMN_WIDTH * rootScale()

// Gives the names of the end columns no more room than those between two columns have.
const evenGutters = ({ left, right }: Gutters, stepCount: number, width: number) => {
  const free = width - stepCount * NODE_WIDTH
  const most = Math.max(free / (stepCount + 1), (free - Math.min(left, right)) / stepCount)
  return { left: Math.min(left, most), right: Math.min(right, most) }
}

// How far the cut-off edge fades. Long enough to read as "this continues", short enough not
// to dim a row that is fully in view.
const FADE_PX = 28

/* oxlint-disable lingui/no-unlocalized-strings -- CSS */
const fadeAlong = (side: 'bottom' | 'right', before: number, after: number, scrollbar: number) => {
  // With a 1px slack, because what a box holds and what it shows are rounded independently and can disagree by a
  // subpixel at the end, which would otherwise leave the fade on forever.
  const [atStart, atEnd] = [before > 1, after > 1]
  if (!atStart && !atEnd) return []
  const from = atStart ? `transparent 0, #000 ${FADE_PX}px` : '#000 0'
  const to = atEnd ? `#000 calc(100% - ${scrollbar + FADE_PX}px), transparent calc(100% - ${scrollbar}px)` : '#000 100%'
  return [`linear-gradient(to ${side}, ${from}, ${to})`]
}

// How much of its box a scrollbar takes, but for 1px, since it can begin between two pixels of the screen.
const barRoom = (whole: number, inside: number) => Math.max(whole - inside - 1, 0)

// Fading the content rather than laying a coloured panel over it means the chart carries
// no assumption about the surface behind it: it reads the same on a card, a tile, or the
// canvas. Only the edges that actually have content past them fade.
const fadesOf = (el: HTMLElement) => {
  const { scrollTop: above, scrollLeft: left, clientWidth, clientHeight } = el
  const below = barRoom(el.offsetHeight, clientHeight)
  const beside = barRoom(el.offsetWidth, clientWidth)
  const fades = [
    ...fadeAlong('bottom', above, el.scrollHeight - clientHeight - above, below),
    ...fadeAlong('right', left, el.scrollWidth - clientWidth - left, beside),
  ]
  if (fades.length === 0) return ''
  // A mask covers the scrollbars too, and each fade crosses one of them. So both have a strip that shows all of it.
  return [
    `linear-gradient(to top, #000 ${below}px, transparent 0)`,
    `linear-gradient(to left, #000 ${beside}px, transparent 0)`,
    ...fades,
  ].join(', ')
}

// What either fade hides stays hidden, except in the two strips. Chrome knew that only by its second name before
// version 120.
const MASK_COMPOSITE = {
  maskComposite: 'add, add, intersect',
  WebkitMaskComposite: 'source-over, source-over, source-in',
}
/* oxlint-enable lingui/no-unlocalized-strings */

// A gutter is its longest name's width plus what is taken off again for this, and can come back a hair narrower. A name
// never goes away for lack of room: React can't remove a text that a browser's translation has replaced.
const cutTo = (name: string, room: number) => shorten(name, room + 1e-6, plainLabelWidth) || '…'

type NodeText = { name: string; share?: string; below?: string }

const nodeText = (node: SankeyNodeDatum, path: PathFigures | undefined): NodeText => ({
  name: node.name,
  ...(path && pathNodeText(node, path)),
})

const shareWidth = (share: string | undefined) => (share ? SHARE_GAP + plainLabelWidth(share) : 0)

const textWidth = ({ name, share, below }: NodeText) =>
  Math.max(plainLabelWidth(name) + shareWidth(share), below ? plainLabelWidth(below) : 0)

const RIBBON_OPACITY = 0.35
const LIT_RIBBON_OPACITY = 0.6
const FADED_OPACITY = 0.3

const shapeAt = (target: EventTarget): Shape | null => {
  const shape = (target as Element).closest('[data-link], [data-node]')
  if (!shape) return null
  const link = shape.getAttribute('data-link')
  if (link !== null) return { kind: 'link', index: Number(link) }
  return { kind: 'node', index: Number(shape.getAttribute('data-node')) }
}

type Lit = { links: Set<number>; nodes: Set<number> }

// A hovered shape's ribbons and the nodes they join stay lit while the rest fades, so a hover answers
// "where did these sessions come from and go" without a second interaction.
const litAround = (shape: Shape, links: readonly LaidOutLink[]) => {
  const lit: Lit = { links: new Set(), nodes: new Set() }
  if (shape.kind === 'node') lit.nodes.add(shape.index)
  links.forEach((link, index) => {
    const joins =
      shape.kind === 'link' ? index === shape.index : link.source === shape.index || link.target === shape.index
    if (!joins) return
    lit.links.add(index)
    lit.nodes.add(link.source).add(link.target)
  })
  return lit
}

const middleOf = ({ kind, index }: Shape, { nodes, links }: SankeyLayout) => {
  if (kind === 'node') {
    const { x, y, width, height } = nodes[index]
    return { x: x + width / 2, y: y + height / 2 }
  }
  const { sourceX, sourceY, targetX, targetY } = links[index]
  return { x: (sourceX + targetX) / 2, y: (sourceY + targetY) / 2 }
}

// The server sends the biggest first, and an element moved to a new rank restarts its draw-in.
const inKeyOrder = (keys: string[]) =>
  keys.map((key, index) => ({ key, index })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

export const SankeyChart = ({
  data: sankeyData,
  className,
  onLeaveOut,
}: {
  data: SankeyChartData
  // The box of a tile. A page has none.
  className?: string
  // Leaves the steps with a name out, where the chart can be changed.
  onLeaveOut?: (name: string) => void
}) => {
  // The outer box positions the hover card; the inner one scrolls and carries the fade
  // mask. Keeping them apart is what stops the mask from dimming the card near an edge.
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [maskImage, setMaskImage] = useState('')
  // Kept with the graph it was read off. A refetch rebuilds the layout under a resting cursor, which
  // fires no mousemove to correct the index, and one still *in range* would report another node's figures.
  const [hover, setHover] = useState<{ graph: SankeyChartData; shape: Shape } | null>(null)
  const [pointer, setPointer] = useState({ x: 0, y: 0 })
  // The memo key for colours from the active theme's palette (see lib/event-colors.ts).
  const themeRevision = useAtomValue(themeRevisionAtom)
  const font = useAtomValue(themeFontsAtom).text
  // Another theme's font is on the page only once this has been drawn, and its file loads only then. After both, the
  // gutters are measured again, and every name with them.
  const [measured, measureAgain] = useReducer((times: number) => times + 1, 0)
  const { path } = sankeyData
  // A page has the room for all of the paths, so there it's as tall as it needs, and only scrolls sideways.
  const isWhole = path !== undefined && className === undefined

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect
      setSize({ width: rect?.width ?? 0, height: rect?.height ?? 0 })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => measureAgain(), [font])
  // Safari has no event for a font that has loaded, and its `fonts.ready` doesn't always wait for one.
  useEffect(() => {
    const texts = sankeyData.nodes.flatMap(node => Object.values(nodeText(node, path)))
    void document.fonts?.load(plainLabelFont(), texts.join('')).then(measureAgain, measureAgain)
  }, [font, sankeyData, path])

  const syncFades = useCallback(() => {
    if (scrollRef.current) setMaskImage(fadesOf(scrollRef.current))
  }, [])

  // Only the end columns read into a gutter, so they are the only ones that size it. Both
  // are measured independently: a long name on the left shouldn't cost the right column
  // room it doesn't need.
  const { gutters, isNarrow } = useMemo(() => {
    const { nodes } = sankeyData
    if (nodes.length === 0 || size.width <= 0) {
      return { gutters: { left: MIN_GUTTER, right: MIN_GUTTER }, isNarrow: false }
    }

    const depths = nodes.map(node => node.stepDepth)
    const columnAt = (depth: number) => nodes.filter(node => node.stepDepth === depth)
    const first = columnAt(Math.min(...depths))
    const last = columnAt(Math.max(...depths))
    const cap = Math.max(size.width * MAX_GUTTER_RATIO, (path ? MIN_PATH_GUTTER_CAP : MIN_GUTTER) * rootScale())
    const gutterOf = (column: SankeyNodeDatum[]) => {
      const widest = Math.max(...column.map(node => textWidth(nodeText(node, path))))
      return Math.min(Math.max(widest + LABEL_OFFSET * 2, MIN_GUTTER), cap)
    }
    const beside = { left: gutterOf(first), right: gutterOf(last) }
    const { stepCount } = sankeyExtent(sankeyData)
    const fits = (gutters: Gutters) => neededWidth(gutters, stepCount) <= size.width
    if (fits(beside)) return { gutters: beside, isNarrow: false }

    const isNarrow = [...first, ...last].some(isPickedNode)
    const above = {
      left: first.some(isPickedNode) ? NARROW_GUTTER : beside.left,
      right: last.some(isPickedNode) ? NARROW_GUTTER : beside.right,
    }
    // Shorter names at both ends only where that brings every step into sight.
    const even = evenGutters(above, stepCount, size.width)
    return { gutters: !fits(above) && fits(even) ? even : above, isNarrow }
  }, [sankeyData, path, size.width, measured])

  const headingsY = PADDING_Y + (isNarrow ? PICKED_ROWS : 0)
  const paddingTop = path ? headingsY + NAMES_ROW : PADDING_Y

  // The canvas is the viewport until the graph outgrows it, then it is whatever the graph
  // needs and the container scrolls. Drawing into the viewport regardless is what turns a
  // busy flow into hairlines.
  const canvas = useMemo(() => {
    const { widestColumn, stepCount } = sankeyExtent(sankeyData)
    const neededHeight = paddingTop + PADDING_Y + Math.max(widestColumn - 1, 0) * NODE_PADDING + MIN_FLOW_HEIGHT

    return {
      width: Math.max(size.width, neededWidth(gutters, stepCount)),
      // Never its own height where the drawing is what gives it one: then it could only grow.
      height: Math.max(isWhole ? PAGE_HEIGHT : size.height, neededHeight),
    }
  }, [sankeyData, isWhole, size.width, size.height, gutters, paddingTop])

  const layout = useMemo(
    () =>
      layoutSankey(sankeyData, {
        width: canvas.width,
        height: canvas.height,
        nodeWidth: NODE_WIDTH,
        nodePadding: NODE_PADDING,
        paddingLeft: gutters.left,
        paddingRight: gutters.right,
        paddingTop,
        paddingBottom: PADDING_Y,
      }),
    [sankeyData, canvas, gutters, paddingTop],
  )

  // What the layout actually used, which is the estimate unless a lopsided column's band floors
  // pushed a column past it. Sizing the SVG from the estimate is what clipped those bands, and
  // because the scroll container measures the SVG, scrolling could not reach them either.
  const drawnHeight = Math.max(canvas.height, layout.contentHeight)

  // Re-check after the drawn size changes: growing the graph is what makes it scrollable in the
  // first place, and that happens without a scroll event. Keyed on the height actually drawn, not
  // the estimated one: a column that overflows only changes the former.
  useEffect(() => {
    syncFades()
  }, [syncFades, canvas.width, drawnHeight, size.width, size.height])

  // What led to an event is read towards it, so a chart that is wider than its box opens at that end. A new answer about
  // the same event leaves it as far from there as somebody has scrolled it, since more steps come in on the other side.
  const eventAtEnd = path?.form === 'before' ? path.to : undefined
  const scrolled = useRef<{ event?: string; fromEnd: number }>({ fromEnd: 0 })
  // In time: the browser moves a chart that has become narrower by itself, and that isn't somebody's scrolling.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || size.width === 0) return
    if (scrolled.current.event !== eventAtEnd) scrolled.current = { event: eventAtEnd, fromEnd: 0 }
    if (eventAtEnd !== undefined) el.scrollLeft = el.scrollWidth - el.clientWidth - scrolled.current.fromEnd
  }, [eventAtEnd, canvas.width, size.width])
  const onScroll = () => {
    const el = scrollRef.current
    if (el) scrolled.current.fromEnd = el.scrollWidth - el.clientWidth - el.scrollLeft
    syncFades()
  }

  const nodeColors = useMemo(() => {
    if (path) return layout.nodes.map(pathNodeColor)
    // By its English name, the overflow keeps its colour in every language.
    return layout.nodes.map(node => getSeriesColor(node.isOthers ? '(others)' : node.name).line)
  }, [layout.nodes, path, themeRevision])
  const steps = useMemo(() => stepRange(layout.nodes), [layout.nodes])
  // Every user flow on a board draws gradients of its own, so their ids can't repeat.
  const gradientId = useId()
  const drawing = { layout, path, isNarrow, headingsY, steps, gutters, width: canvas.width, nodeColors, gradientId }

  const hovered = hover?.graph === sankeyData ? hover.shape : null
  const lit = useMemo(() => (hovered ? litAround(hovered, layout.links) : null), [hovered, layout.links])
  const hoveredLink = hovered?.kind === 'link' ? layout.links[hovered.index] : undefined
  const hoveredNode = hovered?.kind === 'node' ? layout.nodes[hovered.index] : undefined

  // Measured against the outer box, which does not scroll, so these are simply where the
  // cursor is. The card lives in that same box, so no scroll offset enters into it.
  const track = (event: MouseEvent) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const shape = shapeAt(event.target)
    setHover(prev => {
      if (!shape) return null
      const same = prev?.graph === sankeyData && prev.shape.kind === shape.kind && prev.shape.index === shape.index
      return same ? prev : { graph: sankeyData, shape }
    })
    if (shape) setPointer({ x: event.clientX - rect.left, y: event.clientY - rect.top })
  }

  const { leads, open, isOpen, menu } = usePathMenu({ layout, path, onLeaveOut })
  // Not every browser says of a click what made it.
  const isFinger = useRef(false)
  const press = (event: MouseEvent) => {
    const shape = shapeAt(event.target)
    if (!shape || !leads(shape)) return
    setHover(null)
    const { clientX: x, clientY: y } = event
    // A finger covers what is around it.
    const at = isFinger.current ? { x, y: y - 16, height: 40 } : { x, y, height: 8 }
    open(shape, DOMRect.fromRect(at), false)
  }

  // What the list below the chart has the focus on is pointed at, and scrolled to if it's out of sight.
  const pointTo = (shape: Shape | null) => {
    const el = scrollRef.current
    if (!shape || !el) return setHover(null)
    const { x, y } = middleOf(shape, layout)
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth) el.scrollLeft = x - el.clientWidth / 2
    if (y < el.scrollTop || y > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight / 2
    setHover({ graph: sankeyData, shape })
    setPointer({ x: x - el.scrollLeft, y: y - el.scrollTop })
  }
  const openFromList = (shape: Shape) => {
    const el = scrollRef.current
    const { left = 0, top = 0 } = el?.getBoundingClientRect() ?? {}
    const { x, y } = middleOf(shape, layout)
    const at = { x: left + x - (el?.scrollLeft ?? 0), y: top + y - (el?.scrollTop ?? 0), height: 8 }
    open(shape, DOMRect.fromRect(at), true)
  }

  // No early return before the tree below: the ResizeObserver attaches to `scrollRef` from a
  // mount-only effect, so a render that skipped the container left the observer holding a
  // detached node and `size` frozen at 0 for the rest of the instance's life. The caller decides
  // whether there is anything worth drawing; this component always mounts its box.
  return (
    <div ref={viewportRef} className={cn('relative min-h-0', className ?? (isWhole ? 'w-full' : 'h-[420px] w-full'))}>
      <div
        ref={scrollRef}
        className={cn('w-full overflow-auto print:mask-none!', !isWhole && 'h-full')}
        onScroll={onScroll}
        style={maskImage ? { maskImage, WebkitMaskImage: maskImage, ...MASK_COMPOSITE } : undefined}
      >
        {canvas.width > 0 && drawnHeight > 0 ? (
          // Nobody can scroll on paper, so there a drawing larger than its box is shrunk to it, and no edge fades.
          <svg
            width={canvas.width}
            height={drawnHeight}
            style={{ '--fit': Math.min(size.width / canvas.width, size.height / drawnHeight) } as CSSProperties}
            className={cn('print:[zoom:var(--fit)]', hovered && leads(hovered) ? 'cursor-pointer' : 'cursor-default')}
            role="img"
            aria-label={t`User flow: ${plural(layout.links.length, { one: '# transition', other: '# transitions' })} across ${plural(steps.count, { one: '# step', other: '# steps' })}`}
            onMouseMove={track}
            onMouseLeave={() => setHover(null)}
            onPointerDown={({ pointerType }) => {
              isFinger.current = pointerType === 'touch'
            }}
            onClick={press}
          >
            {/* Faded as one, with only the lit shapes drawn again over it: fading each shape restyles all
                350 of a busy flow on every frame. */}
            <g className="sankey-draw-in transition-opacity duration-200" opacity={lit ? FADED_OPACITY : 1}>
              <Flow {...drawing} />
            </g>
            <AnimatePresence>
              {lit ? (
                <motion.g
                  key="lit"
                  className="pointer-events-none"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <Flow {...drawing} lit={lit} />
                </motion.g>
              ) : null}
            </AnimatePresence>
          </svg>
        ) : null}
      </div>

      {/* The chart is role="img", so assistive technology never reaches the shapes inside it, and
          every ribbon and node is pointer-driven: there is nothing to tab to. This carries the
          hover card's *link* figures as text, which is the only route to them without a mouse.
          Ordered by volume so the largest paths are read first. The card's per-node summary (step
          number, and the continued/ended split) has no equivalent here, but PathList has both. */}
      {path ? (
        <PathList layout={layout} path={path} columns={steps} leads={leads} onPoint={pointTo} onOpen={openFromList} />
      ) : (
        <ul className="sr-only">
          {[...layout.links]
            .sort((a, b) => b.value - a.value)
            .map((link, index) => (
              <li key={`flow-${link.source}-${link.target}-${index}`}>
                <LinkSummary {...link} />
              </li>
            ))}
        </ul>
      )}
      {menu}

      {/* Gated on the resolved datum, not just on `hovered`: a box too small to lay out has no shapes,
          and an index into them otherwise rendered an empty card floating over the chart. */}
      <TooltipBox
        className="w-max max-w-[clamp(10rem,50%-1rem,20rem)] wrap-anywhere"
        containerRef={viewportRef}
        containerWidth={size.width}
        containerHeight={size.height}
        visible={!isOpen && (hoveredLink !== undefined || hoveredNode !== undefined)}
        x={pointer.x}
        y={pointer.y}
      >
        {hoveredLink ? (
          <TooltipContent
            title={`${hoveredLink.sourceName} → ${hoveredLink.targetName}`}
            rows={[
              {
                color: nodeColors[hoveredLink.source],
                label: path ? countName(path) : t`Sessions`,
                value: path ? formatCount(hoveredLink.value) : compactNumber(hoveredLink.value),
              },
            ]}
          />
        ) : null}
        {hoveredNode && hovered && path ? (
          <PathNodeSummary node={hoveredNode} color={nodeColors[hovered.index]} path={path} columns={steps} />
        ) : null}
        {hoveredNode && hovered && !path ? (
          <NodeSummary
            node={hoveredNode}
            color={nodeColors[hovered.index]}
            isEntryColumn={hoveredNode.stepDepth === steps.first}
            isTerminalColumn={hoveredNode.stepDepth === steps.last}
          />
        ) : null}
      </TooltipBox>
    </div>
  )
}

// Outlined, so that a name can be read over a ribbon.
const LABEL = {
  dominantBaseline: 'middle',
  paintOrder: 'stroke',
  strokeLinejoin: 'round',
  strokeWidth: 3,
  strokeOpacity: 0.65,
} as const

// The ribbons, the nodes and their names, or just the ones a hover lights up.
const Flow = memo(
  ({
    layout: { nodes, links },
    path,
    isNarrow,
    headingsY,
    steps,
    gutters,
    width,
    nodeColors,
    gradientId,
    lit,
  }: {
    layout: SankeyLayout
    path: PathFigures | undefined
    isNarrow: boolean
    headingsY: number
    steps: ReturnType<typeof stepRange>
    gutters: Gutters
    width: number
    nodeColors: string[]
    gradientId: string
    lit?: Lit
  }) => {
    // A middle column's label reads into the gap before the next column, which is far wider
    // than a gutter, and sizing it by the gutter truncated names that had room to spare.
    const columnXs = [...new Set(nodes.map(node => node.x))].sort((a, b) => a - b)
    const columnGap = columnXs.length > 1 ? columnXs[1] - columnXs[0] : width
    const gap = columnGap - NODE_WIDTH
    const roomFor = (depth: number) => {
      if (depth === steps.first) return gutters.left - LABEL_OFFSET * 2
      if (depth === steps.last) return gutters.right - LABEL_OFFSET * 2
      return gap - LABEL_OFFSET * 2
    }
    const linkOrder = inKeyOrder(links.map(link => `${nodes[link.source].id} ${nodes[link.target].id}`))
    const nodeOrder = inKeyOrder(nodes.map(node => node.id))

    return (
      <>
        {/* In the plot's own coordinates: a level ribbon's box has no height, which a gradient sized
            to it can't be drawn on. */}
        {lit ? null : (
          <defs>
            {links.map((link, index) => (
              <linearGradient
                key={`${link.source}-${link.target}`}
                id={`${gradientId}-${index}`}
                gradientUnits="userSpaceOnUse"
                x1={link.sourceX}
                x2={link.targetX}
              >
                <stop stopColor={nodeColors[link.source]} />
                <stop offset="1" stopColor={nodeColors[link.target]} />
              </linearGradient>
            ))}
            {path ? <PathPaints id={gradientId} path={path} /> : null}
          </defs>
        )}
        {path && !lit ? <ColumnNames nodes={nodes} path={path} columns={steps} y={headingsY} /> : null}

        <g fill="none" strokeOpacity={lit ? LIT_RIBBON_OPACITY : RIBBON_OPACITY}>
          {linkOrder.map(({ key, index }) => {
            if (lit && !lit.links.has(index)) return null
            const link = links[index]
            return (
              <path
                key={key}
                data-link={index}
                style={{ '--step': nodes[link.source].stepDepth - steps.first } as CSSProperties}
                d={sankeyLinkPath(link)}
                pathLength={1}
                stroke={`url(#${gradientId}-${index})`}
                strokeWidth={link.thickness}
              />
            )
          })}
        </g>

        {/* After the ribbons, and outlined in the canvas colour: a lit ribbon leaves a bare name under
            4.5:1 on nearly every event's colour. */}
        <g>
          {nodeOrder.map(({ key, index }) => {
            if (lit && !lit.nodes.has(index)) return null
            const node = nodes[index]
            // The first column reads into the left gutter; every other column reads
            // rightward, which keeps the last column's text inside the right gutter. So does an
            // event that nothing led to: on its left is what says so.
            const onLeft = node.stepDepth === steps.first && !(path?.form === 'before' && isPickedNode(node))
            const { name, share, below } = nodeText(node, path)
            const isAbove = isNarrow && isPickedNode(node)
            // Beside its node, or in a narrow box above it.
            const x = onLeft ? node.x : node.x + node.width
            const isAnchoredRight = onLeft !== isAbove
            const place = {
              x: isAbove ? x : x + (onLeft ? -LABEL_OFFSET : LABEL_OFFSET),
              textAnchor: isAnchoredRight ? ('end' as const) : ('start' as const),
            }
            const y = isAbove ? PADDING_Y - 4 : node.y + node.height / 2
            const room = isAbove ? PICKED_NAME_WIDTH * rootScale() : roomFor(node.stepDepth)
            return (
              <g
                key={key}
                data-node={index}
                style={
                  { '--step': node.stepDepth - steps.first, '--name-from': onLeft ? '8px' : '-8px' } as CSSProperties
                }
              >
                {path ? (
                  <>
                    <PathNodeEnd node={node} path={path} columns={steps} gap={gap} paints={gradientId} />
                    <PathNodeBar
                      node={node}
                      color={nodeColors[index]}
                      paints={gradientId}
                      laneOpacity={lit ? LIT_RIBBON_OPACITY : RIBBON_OPACITY}
                    />
                  </>
                ) : (
                  <rect x={node.x} y={node.y} width={node.width} height={node.height} fill={nodeColors[index]} rx={3} />
                )}
                <text {...LABEL} {...place} y={y} className="fill-foreground stroke-chart-background text-xs">
                  {cutTo(name, room - shareWidth(share))}
                  {share ? (
                    <tspan dx={SHARE_GAP} className="fill-muted-foreground">
                      {share}
                    </tspan>
                  ) : null}
                </text>
                {below ? (
                  <text
                    {...LABEL}
                    {...place}
                    y={y + LINE_HEIGHT}
                    className="fill-muted-foreground stroke-chart-background text-xs"
                  >
                    {below}
                  </text>
                ) : null}
              </g>
            )
          })}
        </g>
      </>
    )
  },
)

const LinkSummary = ({ sourceName, targetName, value }: LaidOutLink) => {
  const count = compactNumber(value)
  const sessions = countRead(value, count)
  return (
    <Trans>
      <span translate="no">{sourceName}</span> to <span translate="no">{targetName}</span>:{' '}
      <Plural value={sessions} other={`${count} sessions`} />
    </Trans>
  )
}

// Entry and terminal nodes have only one side, so each gets the sentence that is true for it
// rather than a "0 continued" that reads like a bug.
//
// Every sentence here is qualified, because a missing side does not only mean "end of the flow".
// buildSankeyData drops links it cannot draw, and a node whose inbound was dropped has inflow 0
// while sitting mid-funnel, so position in the flow decides whether a missing side is a fact
// about the data or a gap in it. Unqualified, this relabelled a middle step as the funnel's
// start, and reported "All continued" over a step that shed sessions. Where the two disagree, say
// nothing and let the chart's caption carry it.
const NodeSummary = ({
  node,
  color,
  isEntryColumn,
  isTerminalColumn,
}: {
  node: LaidOutNode
  color: string
  isEntryColumn: boolean
  isTerminalColumn: boolean
}) => {
  const bothSides = node.inflow > 0 && node.outflow > 0
  const ended = node.inflow - node.outflow
  const share = formatPercent(node.inflow > 0 ? (node.outflow / node.inflow) * 100 : 0)
  const wentOn = compactNumber(node.outflow)
  const left = compactNumber(ended)
  const onward = countRead(node.outflow, wentOn)
  const gone = countRead(ended, left)

  return (
    <>
      <TooltipHeader>
        <span translate="no">{node.name}</span>
        <p className="mt-0.5 font-normal text-chart-tooltip-muted text-xs">{stepName(node.stepDepth + 1)}</p>
      </TooltipHeader>
      <TooltipContent rows={[{ color, label: t`Sessions`, value: compactNumber(node.value) }]}>
        <div className="text-chart-tooltip-muted text-xs tabular-nums">
          {isEntryColumn && node.inflow === 0 ? (
            <p>
              <Trans>Entry point</Trans>
            </p>
          ) : null}
          {isTerminalColumn && node.inflow > 0 && node.outflow === 0 ? (
            <p>
              <Trans>Flow ends here</Trans>
            </p>
          ) : null}
          {bothSides && ended > 0 ? (
            <>
              <p>{plural(onward, { other: `${wentOn} continued (${share})` })}</p>
              <p>{plural(gone, { other: `${left} ended` })}</p>
            </>
          ) : null}
          {bothSides && ended === 0 ? (
            <p>
              <Trans>All continued</Trans>
            </p>
          ) : null}
        </div>
      </TooltipContent>
    </>
  )
}
