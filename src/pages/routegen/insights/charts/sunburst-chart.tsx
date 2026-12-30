import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ChevronRight } from 'lucide-react'
import { Fragment, type MouseEvent, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { NestedTotal } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipBox } from '@/components/charts/tooltip/tooltip-box'
import { TooltipContent, TooltipHeader } from '@/components/charts/tooltip/tooltip-content'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import {
  isSplit,
  type NestedPart,
  nestedParts,
  type OpenedPart,
  openedTrail,
  sharesBlockedReason,
} from '../nested-totals'
import { formatValue, formatValues, type ValueFormat } from '../value-format'
import { labelWidth, rootScale } from './helpers'
import {
  cardLeft,
  figureSizeIn,
  holeRadius,
  layoutSunburst,
  partShade,
  type Slice,
  sliceLabel,
  slicePath,
} from './sunburst-layout'

const LARGEST = 408
const SMALLEST = 140
// Between the rings and the edge of their picture.
const MARGIN = 4

// From this width on the table stands beside the rings. The page's is Tailwind's @3xl, by which the placeholder goes.
const wideFrom = (compact: boolean) => (compact ? 480 : 768) * rootScale()

// The path above the rings, and the top of the table under them, which says that there is more to scroll to.
const BESIDE_THE_RINGS = 76

const ringsSize = (box: { width: number; height: number }, isWide: boolean, compact: boolean) => {
  let room = Math.min(LARGEST, box.width)
  if (compact) {
    room = isWide ? Math.min(room, box.width * 0.45, box.height) : Math.min(room, box.height - BESIDE_THE_RINGS)
  }
  return Math.floor(Math.max(room, SMALLEST))
}

type DrawnSlice = Slice & {
  key: string
  path?: string
  fill: string
  ink: string
  label: ReturnType<typeof sliceLabel>
}

export const SunburstChart = ({
  rows,
  breakdowns,
  valueFormat,
  compact = false,
}: {
  rows: readonly NestedTotal[]
  breakdowns: readonly string[]
  valueFormat?: ValueFormat
  // In a tile, whose height it keeps to.
  compact?: boolean
}) => {
  const theme = useAtomValue(compiledThemeAtom)
  const boxRef = useRef<HTMLDivElement>(null)
  const pathRef = useRef<HTMLElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  // The parts that were opened, one inside the other. They are looked up in every answer.
  const [opened, setOpened] = useState<OpenedPart[]>([])
  const [over, setOver] = useState<{ part: NestedPart; point?: { x: number; y: number } }>()
  const whole = useMemo(() => nestedParts(rows, breakdowns), [rows, breakdowns])

  useLayoutEffect(() => {
    const element = boxRef.current
    if (!element) return
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // What names were measured in. A theme's font is on the page only after this is drawn, or later still, when it loads.
  const [measuredIn, setMeasuredIn] = useState<string>()
  useEffect(() => {
    let isCurrent = true
    void document.fonts?.ready.then(() => isCurrent && setMeasuredIn(theme.fonts.text))
    return () => void (isCurrent = false)
  }, [theme.fonts.text])

  // A finger doesn't leave a slice as a mouse does.
  useEffect(() => {
    if (!over) return
    const putAway = ({ pointerType, target }: PointerEvent) => {
      if (pointerType === 'touch' && !(target as Element).closest('[data-slice]')) setOver(undefined)
    }
    document.addEventListener('pointerdown', putAway)
    return () => document.removeEventListener('pointerdown', putAway)
  }, [over])

  const isWide = box.width >= wideFrom(compact)
  const size = ringsSize(box, isWide, compact)
  const trail = whole ? openedTrail(whole, opened) : []
  const shown = trail.at(-1)
  const radius = size / 2 - MARGIN
  const slices = useMemo(() => (shown ? drawSlices(shown, radius, theme) : []), [shown, radius, theme, measuredIn])
  const hole = shown ? holeRadius(shown, radius) : 0
  const figure = shown ? formatValue(shown.total, valueFormat, 'short') : ''
  // Without rings, or without the room in their hole, the total stands beside the path.
  const figureSize = slices.length > 0 ? figureSizeIn(hole, figure) : undefined

  const show = (parts: NestedPart[]) => {
    setOpened(parts.map(({ property, value }) => ({ property, value })))
    setOver(undefined)
    // What was pressed is gone, and the focus with it.
    pathRef.current?.focus()
  }
  const open = (part: NestedPart) => show([...trail.slice(1), part])

  const sliceAt = (target: EventTarget) => {
    const key = (target as Element).closest('[data-slice]')?.getAttribute('data-slice')
    return slices.find(slice => slice.key === key)
  }
  const track = ({ target, currentTarget, clientX, clientY }: MouseEvent) => {
    const rings = currentTarget.getBoundingClientRect()
    const fromMiddle = Math.hypot(clientX - rings.left - size / 2, clientY - rings.top - size / 2)
    // In the gap between two slices the last one stays, or the card would blink.
    const isInGap = fromMiddle > hole && fromMiddle < radius
    const part = sliceAt(target)?.part ?? (isInGap ? over?.part : undefined)
    const rect = boxRef.current?.getBoundingClientRect()
    setOver(part && rect && { part, point: { x: clientX - rect.left, y: clientY - rect.top } })
  }

  // Looked up again, since an answer can have moved on under a pointer that rests.
  const hovered = slices.find(({ part }) => part === over?.part)
  const left = over?.point && cardLeft(over.point.x, box.width)

  return (
    <div
      ref={boxRef}
      className={cn('relative', compact && 'h-full min-h-0')}
      data-keeps-width
      data-lost-on-reload={trail.length > 1 || undefined}
    >
      {shown && box.width > 0 ? (
        <div className={layoutClass(isWide, compact)}>
          <nav
            ref={pathRef}
            tabIndex={-1}
            aria-label={t`Opened part`}
            className={cn(
              'flex h-7 min-w-0 shrink-0 items-center gap-1.5 text-sm outline-none',
              isWide && 'col-start-2',
            )}
          >
            {trail.map((part, i) => (
              <Fragment key={part.at.join('.')}>
                {i > 0 ? <ChevronRight className="size-3.5 shrink-0 text-faint" /> : null}
                <Crumb part={part} onOpen={i < trail.length - 1 ? () => show(trail.slice(1, i + 1)) : undefined} />
              </Fragment>
            ))}
            {figureSize ? null : <span className="ml-auto shrink-0 pl-3 tabular-nums">{figure}</span>}
          </nav>
          <div
            className={cn(
              'shrink-0',
              isWide ? 'col-start-1 row-span-2 row-start-1' : 'mx-auto',
              compact && 'self-center',
            )}
            style={{ width: size, height: size }}
          >
            <Rings
              shown={shown}
              slices={slices}
              hovered={hovered}
              size={size}
              hole={hole}
              figure={figure}
              figureSize={figureSize}
              onMouseMove={track}
              onMouseLeave={() => setOver(undefined)}
              onClick={event => {
                const slice = sliceAt(event.target)
                if (slice?.opens) open(slice.opens)
              }}
            />
          </div>
          <div
            className={cn(
              '@container min-w-0',
              isWide && 'col-start-2 overflow-y-auto print:max-h-none',
              isWide && !compact && 'max-h-95',
            )}
          >
            <PartsTable
              shown={shown}
              property={breakdowns[trail.length - 1] ?? ''}
              hovered={hovered}
              hasStickyHead={isWide}
              valueFormat={valueFormat}
              onOver={part => setOver(part && { part })}
              onOpen={open}
            />
          </div>
        </div>
      ) : null}
      <TooltipBox
        className={left === undefined ? 'w-max max-w-[min(50%-1rem,20rem)]' : 'w-48 max-w-full'}
        left={left}
        containerRef={boxRef}
        containerWidth={box.width}
        containerHeight={box.height}
        visible={!!hovered && !!over?.point}
        x={over?.point?.x ?? 0}
        y={over?.point?.y ?? 0}
      >
        {hovered && shown ? <PartCard slice={hovered} shown={shown} valueFormat={valueFormat} /> : null}
      </TooltipBox>
    </div>
  )
}

const layoutClass = (isWide: boolean, compact: boolean) => {
  /* oxlint-disable lingui/no-unlocalized-strings -- CSS classes */
  if (!isWide) return cn('flex flex-col', compact ? 'h-full gap-2 overflow-x-hidden overflow-y-auto' : 'gap-3')
  if (compact) return 'grid h-full grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-6'
  return 'grid grid-cols-[auto_minmax(0,36rem)] grid-rows-[auto_minmax(0,1fr)] justify-center gap-x-16 py-2'
  /* oxlint-enable lingui/no-unlocalized-strings */
}

const shareOf = (value: number, { total }: NestedPart) => formatPercent((value / total) * 100, 1)

const drawSlices = (shown: NestedPart, radius: number, theme: Parameters<typeof partShade>[2]): DrawnSlice[] => {
  if (sharesBlockedReason(shown)) return []
  return layoutSunburst(shown, radius).map(slice => ({
    ...slice,
    ...partShade(slice.part, shown, theme),
    key: slice.part.at.join('.'),
    path: slicePath(slice),
    label: sliceLabel(slice, shareOf(slice.part.total, shown)),
  }))
}

const allLabel = () => t({ context: 'everything, above the parts that a chart is opened to', message: 'All' })

const Crumb = ({ part, onOpen }: { part: NestedPart; onOpen?: () => void }) => {
  const isAll = part.at.length === 0
  const name = isAll ? allLabel() : <span translate="no">{part.name}</span>
  if (!onOpen) return <span className={cn('truncate', isAll && 'text-muted-foreground')}>{name}</span>
  return (
    <button type="button" className="truncate text-link underline-offset-4 hover:underline" onClick={onOpen}>
      {name}
    </button>
  )
}

const Rings = ({
  shown,
  slices,
  hovered,
  size,
  hole,
  figure,
  figureSize = 0,
  ...handlers
}: {
  shown: NestedPart
  slices: readonly DrawnSlice[]
  hovered: DrawnSlice | undefined
  size: number
  hole: number
  figure: string
  figureSize: number | undefined
  onMouseMove: (event: MouseEvent) => void
  onMouseLeave: () => void
  onClick: (event: MouseEvent) => void
}) => {
  const reason = sharesBlockedReason(shown)
  if (reason) {
    return <p className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">{reason}</p>
  }

  // A part stays lit with what lies in it, or with what it lies in.
  const lit = hovered
    ? slices.filter(({ part, opens }) => part === hovered.part || part === hovered.opens || opens === hovered.part)
    : []
  const captionTop = Math.max(15, figureSize * 0.86)
  const room = 2 * Math.sqrt(Math.max(0, hole ** 2 - (captionTop + 6) ** 2))
  const name = shown.at.length === 0 ? t`total` : shown.name
  const hasCaption = figureSize > 0 && labelWidth(name) <= room

  return (
    // Its names are a customer's.
    <div translate="no">
      <svg
        width={size}
        height={size}
        viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
        className="block"
        role="img"
        aria-label={t`Sunburst chart`}
        {...handlers}
      >
        <g className="transition-opacity duration-200" opacity={lit.length > 0 ? 0.3 : 1}>
          <Slices slices={slices} />
        </g>
        {lit.length > 0 ? (
          <g className="pointer-events-none">
            <Slices slices={lit} />
          </g>
        ) : null}
        {figureSize > 0 ? (
          <text
            textAnchor="middle"
            y={hasCaption ? 1 : figureSize * 0.35}
            fontSize={figureSize}
            className="fill-foreground font-(family-name:--title-font) font-[max(500,var(--title-weight))] tabular-nums"
          >
            {figure}
          </text>
        ) : null}
        {hasCaption ? (
          <text textAnchor="middle" y={1 + captionTop} className="fill-muted-foreground text-xs">
            {name}
          </text>
        ) : null}
      </svg>
    </div>
  )
}

const Slices = memo(({ slices }: { slices: readonly DrawnSlice[] }) =>
  slices.map(({ key, path, fill, ink, label, opens }) => (
    <g key={key} data-slice={key} className={opens && 'cursor-pointer'}>
      <path d={path} fill={fill} />
      {label ? (
        <text textAnchor="middle" fill={ink} className="text-xs font-medium">
          {label.lines.map((line, i) => {
            const isShare = label.hasShare && i === label.lines.length - 1
            return (
              <tspan
                key={i}
                x={label.x}
                y={label.y + (i - (label.lines.length - 1) / 2) * label.line + 4}
                className={isShare ? 'font-normal tabular-nums' : undefined}
              >
                {line}
              </tspan>
            )
          })}
        </text>
      ) : null}
    </g>
  )),
)

// In a narrow table the names come first: its type is small, and nothing stands over its numbers.
const NUMBER = 'pl-4 text-right @max-2xs:pl-3'
const NUMBER_HEAD = '@max-2xs:sr-only'

const PartsTable = ({
  shown,
  property,
  hovered,
  hasStickyHead,
  valueFormat,
  onOver,
  onOpen,
}: {
  shown: NestedPart
  property: string
  hovered: DrawnSlice | undefined
  hasStickyHead: boolean
  valueFormat: ValueFormat | undefined
  onOver: (part: NestedPart | undefined) => void
  onOpen: (part: NestedPart) => void
}) => {
  const theme = useAtomValue(compiledThemeAtom)
  const dots = useMemo(() => shown.parts.map(part => partShade(part, shown, theme).fill), [shown, theme])
  const values = formatValues(
    shown.parts.map(({ total }) => total),
    valueFormat,
    'full',
  )
  const hasShares = !sharesBlockedReason(shown)
  return (
    <table className="w-full text-sm @max-2xs:text-xs">
      <caption className="sr-only" translate="no">
        {`${shown.at.length === 0 ? t`total` : shown.name}: ${formatValue(shown.total, valueFormat, 'full')}`}
      </caption>
      <thead>
        <tr
          className={cn(
            'border-b border-border text-left text-xs text-muted-foreground *:py-2 *:font-medium',
            hasStickyHead && '*:sticky *:top-0 *:bg-background',
          )}
        >
          <th scope="col" className="font-mono" translate="no">
            {property}
          </th>
          <th scope="col" className={cn(NUMBER, 'uppercase tracking-wider')}>
            <span className={NUMBER_HEAD}>
              <Trans>Value</Trans>
            </span>
          </th>
          <th scope="col" className={cn(NUMBER, 'uppercase tracking-wider')}>
            <span className={NUMBER_HEAD}>
              <Trans context="a part of the whole">Share</Trans>
            </span>
          </th>
          <td />
        </tr>
      </thead>
      <tbody>
        {shown.parts.map((part, i) => {
          const opens = isSplit(part)
          const { name } = part
          return (
            <tr
              key={part.at.join('.')}
              className={cn(
                'border-b border-border/50 transition-colors *:py-1.5 hover:bg-muted/40',
                (part === hovered?.part || part === hovered?.opens) && 'bg-muted/40',
                opens && 'cursor-pointer',
              )}
              onClick={opens ? () => onOpen(part) : undefined}
              onMouseEnter={() => onOver(part)}
              onMouseLeave={() => onOver(undefined)}
            >
              <td className="w-full max-w-0">
                <span className="flex min-w-0 items-center gap-2" translate="no" title={name}>
                  <span className="size-2 shrink-0 rounded-full" style={{ background: dots[i] }} />
                  {opens ? (
                    // Its click is the row's.
                    <button type="button" className="truncate" aria-label={t`Show the parts of ${name}`}>
                      {name}
                    </button>
                  ) : (
                    <span className="truncate">{name}</span>
                  )}
                </span>
              </td>
              <td className={cn(NUMBER, 'whitespace-nowrap tabular-nums')}>{values[i]}</td>
              <td className={cn(NUMBER, 'whitespace-nowrap text-muted-foreground tabular-nums')}>
                {hasShares ? shareOf(part.total, shown) : '–'}
              </td>
              <td className="pl-3 @max-2xs:pl-2">
                <ChevronRight className={cn('size-3.5 text-faint', !opens && 'invisible')} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const PartCard = ({
  slice: { part, opens, fill },
  shown,
  valueFormat,
}: {
  slice: DrawnSlice
  shown: NestedPart
  valueFormat: ValueFormat | undefined
}) => (
  <>
    <TooltipHeader className="wrap-anywhere">
      <span translate="no">{part.name}</span>
      {opens && opens !== part ? (
        <p className="mt-0.5 text-xs font-normal text-chart-tooltip-muted" translate="no">
          {opens.name}
        </p>
      ) : null}
    </TooltipHeader>
    <div className="whitespace-nowrap">
      <TooltipContent
        rows={[
          { label: t`Value`, color: fill, value: formatValue(part.total, valueFormat, 'full') },
          {
            label: t({ context: 'a part of the whole', message: 'Share' }),
            color: fill,
            value: shareOf(part.total, shown),
          },
        ]}
      />
    </div>
  </>
)
