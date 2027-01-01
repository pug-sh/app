import { plural, t } from '@lingui/core/macro'
import { UserFlowNode_Role } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipContent, TooltipHeader } from '@/components/charts/tooltip/tooltip-content'
import { getSeriesColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { formatCount } from '@/lib/intl'
import { stepName } from '../helpers'
import { type PathFigures, type PathForm, partOf, type SankeyNodeDatum } from '../user-flow'
import { plainLabelWidth } from './helpers'
import { type LaidOutNode, stepRange } from './sankey-layout'

// What a flow draws beside its steps and bands: how far each column is from the event, what share of everybody a step
// has, and a grey end where nothing follows for some of them. From the start of a visit it's about visits, not people.

const { PICKED, CAME_BACK_LATER, MORE_STEPS, ARRIVED } = UserFlowNode_Role

/** The first column that is drawn, and the last. */
export type Columns = { first: number; last: number }

/** Whether a node is an event that the flow was asked about. */
export const isPickedNode = ({ role }: SankeyNodeDatum) => role === PICKED

const GREY = 'var(--muted-foreground)'

/** A node's colour, and that of its bands. What is no step has none: in the colour of an event it would read as one. */
export const pathNodeColor = ({ name, role, isOthers }: SankeyNodeDatum) => {
  if (role === CAME_BACK_LATER || role === MORE_STEPS) return GREY
  return isOthers ? OTHERS_SERIES_COLOR.line : getSeriesColor(name).line
}

/** What a flow counts, as the name of a number. */
export const countName = ({ form }: PathFigures) =>
  form === 'start' ? t`Visits` : t({ context: 'how many', message: 'People' })

const peopleText = (people: number) => plural(people, { one: '# person', other: '# people' })

/** So many of what a flow counts. */
export const countText = (count: number, { form }: PathFigures) =>
  form === 'start' ? plural(count, { one: '# visit', other: '# visits' }) : peopleText(count)

/** What a node says beside it: its share of everybody or, below an event itself, how many did it. */
export const pathNodeText = (node: SankeyNodeDatum, path: PathFigures) => {
  const people = node.people ?? 0
  return isPickedNode(node) ? { below: countText(people, path) } : { share: partOf(people, path.drawn) }
}

/** How far a column is from the event or, from the start of a visit, which step it is. */
export const columnName = ({ form }: { form: PathForm }, depth: number, last: number) => {
  if (form === 'start') return stepName(depth + 1)
  if (form === 'before') {
    const steps = last - depth
    if (steps === 1) return t`right before`
    return t({ message: `${steps} before`, context: 'a column that is so many steps before an event' })
  }
  if (depth === 1) return t`right after`
  return t({ message: `${depth} after`, context: 'a column that is so many steps after an event' })
}

/** The heading of each column but those of the events themselves, which have their names. */
export const ColumnNames = ({
  nodes,
  path,
  columns,
  y,
}: {
  nodes: readonly LaidOutNode[]
  path: PathFigures
  columns: Columns
  y: number
}) => {
  const named = new Map(nodes.filter(node => !isPickedNode(node)).map(node => [node.stepDepth, node]))
  return [...named].map(([depth, { x, width }]) => {
    // As the names in it, which stand to the left of the first column.
    const onLeft = depth === columns.first
    return (
      <text
        key={depth}
        data-heading
        x={onLeft ? x + width : x}
        y={y}
        textAnchor={onLeft ? 'end' : 'start'}
        className="fill-muted-foreground text-xs"
      >
        {columnName(path, depth, columns.last)}
      </text>
    )
  })
}

/** The paints that these need, by ids of its own. */
export const PathPaints = ({ id, path }: { id: string; path: PathFigures }) => {
  // It fades away from its step.
  const from = path.form === 'before' ? 1 : 0
  return (
    <>
      <linearGradient id={`${id}-end`} x1={from} x2={1 - from}>
        <stop stopColor={GREY} stopOpacity={0.26} />
        <stop offset="0.55" stopColor={GREY} stopOpacity={0.2} />
        <stop offset="1" stopColor={GREY} stopOpacity={0} />
      </linearGradient>
      <pattern id={`${id}-stripes`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="4" height="4" className="fill-chart-background" />
        <rect width="2.5" height="4" fill={GREY} />
      </pattern>
    </>
  )
}

/** The bar of a node. More steps are striped and a pause is hollow, or both would look like other steps together. */
export const PathNodeBar = ({
  node: { role, x, y, width, height },
  color,
  paints,
  laneOpacity,
}: {
  node: LaidOutNode
  color: string
  paints: string
  laneOpacity: number
}) => {
  const bar = { 'data-bar': true, x, y, width, height }
  // Those who are there already go on as one band.
  if (role === ARRIVED) return <rect {...bar} fill={color} opacity={laneOpacity} />
  if (role === MORE_STEPS) return <rect {...bar} rx={3} fill={`url(#${paints}-stripes)`} />
  if (role !== CAME_BACK_LATER) return <rect {...bar} rx={3} fill={color} />
  const inside = { x: x + 0.5, y: y + 0.5, width: width - 1, height: Math.max(height - 1, 1) }
  return <rect {...bar} {...inside} rx={2.5} className="fill-chart-background" stroke={color} />
}

const END_LENGTH = 46
// An end that is lower than its words has none.
const NAMED_END = 14
// Between the words of an end and the next step.
const WORDS_GAP = 6

// The names of the outer column take the room of its ends. A column on its own has them on the other side.
const hasRoomForEnd = ({ stepDepth }: SankeyNodeDatum, { form }: PathFigures, { first, last }: Columns) =>
  first === last || stepDepth !== (form === 'before' ? first : last)

/** Whether the chart of a flow has a grey end at any step. */
export const showsEnds = (nodes: readonly SankeyNodeDatum[], path: PathFigures) => {
  const columns = stepRange(nodes)
  return nodes.some(node => (node.ended ?? 0) > 0 && hasRoomForEnd(node, path, columns))
}

/** The grey end of a node, on the side where some of its people have no other step. */
export const PathNodeEnd = ({
  node,
  path,
  columns,
  gap,
  paints,
}: {
  node: LaidOutNode
  path: PathFigures
  columns: Columns
  /** The room between two columns. */
  gap: number
  paints: string
}) => {
  const { x, y, width, height, value, ended = 0 } = node
  const isBefore = path.form === 'before'
  const tall = value > 0 ? (height * ended) / value : 0
  if (tall < 1 || !hasRoomForEnd(node, path, columns)) return null

  const share = partOf(ended, path.drawn)
  const words = isBefore ? t`nothing before ${share}` : t`nothing after ${share}`
  const away = Math.min(isBefore ? END_LENGTH + 2 : END_LENGTH - 12, gap - WORDS_GAP - plainLabelWidth(words))
  return (
    <>
      <rect
        data-end
        x={isBefore ? x - END_LENGTH : x + width}
        y={y + height - tall}
        width={END_LENGTH}
        height={tall}
        fill={`url(#${paints}-end)`}
      />
      {isPickedNode(node) && tall > NAMED_END ? (
        <text
          data-end-name
          x={isBefore ? x - away : x + width + away}
          y={y + height - 12}
          textAnchor={isBefore ? 'end' : 'start'}
          dominantBaseline="middle"
          paintOrder="stroke"
          strokeLinejoin="round"
          strokeWidth={3}
          strokeOpacity={0.65}
          className="fill-muted-foreground stroke-chart-background text-xs"
        >
          {words}
        </text>
      ) : null}
    </>
  )
}

/** For how many a node is the end. */
export const endedText = (people: number, { form }: PathFigures) => {
  if (form === 'start') return plural(people, { other: '# ended here' })
  if (form === 'before') {
    return plural(people, { other: '# did nothing before it' })
  }
  return plural(people, { other: '# did nothing after it' })
}

const roleText = ({ role }: SankeyNodeDatum, { first, last }: Columns) => {
  if (role === ARRIVED) return t`Already there`
  if (role === CAME_BACK_LATER) return t`More than 30 minutes went by`
  if (role !== MORE_STEPS) return undefined
  const between = last - first - 1
  return plural(between, { one: 'More than # step in between', other: 'More than # steps in between' })
}

/** What pointing at a node says. */
export const PathNodeSummary = ({
  node,
  color,
  path,
  columns,
}: {
  node: LaidOutNode
  color: string
  path: PathFigures
  columns: Columns
}) => {
  const { name, value, ended = 0, stepDepth } = node
  const role = roleText(node, columns)
  return (
    <>
      <TooltipHeader>
        <span translate="no">{name}</span>
        {isPickedNode(node) ? null : (
          <p className="mt-0.5 font-normal text-chart-tooltip-muted text-xs">
            {columnName(path, stepDepth, columns.last)}
          </p>
        )}
      </TooltipHeader>
      <TooltipContent
        rows={[
          {
            color,
            label: countName(path),
            value: `${formatCount(value)} (${partOf(value, path.drawn)})`,
          },
        ]}
      >
        {role || ended > 0 ? (
          <div className="text-chart-tooltip-muted text-xs tabular-nums">
            {role ? <p>{role}</p> : null}
            {ended > 0 ? <p>{endedText(ended, path)}</p> : null}
          </div>
        ) : null}
      </TooltipContent>
    </>
  )
}
