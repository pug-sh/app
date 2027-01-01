import { Trans } from '@lingui/react/macro'
import { type LucideIcon, Split, UserRoundCheck, UserRoundX } from 'lucide-react'
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  use,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ListLink } from '@/components/list-link'
import ProjectLink from '@/components/project-link'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { compactNumber } from '@/lib/format'
import type { FunnelSide } from '@/lib/funnel-people'
import type { InsteadLink, ListTarget } from '@/lib/insights-link'
import { pathsEntry } from '@/lib/page-entry'
import { cn } from '@/lib/utils'
import { hasBreakdown } from '../helpers'
import type { FunnelSeriesData } from './funnel-chart'
import { countSeeInstead, countSeePeople, PartLinksContext } from './part-links'
import { focusFirst, ROW_BUTTON } from './part-menu'

// How many the funnel counts on one side of a step, and the page that lists them.
interface Side {
  count: number
  to: ListTarget
  // Insights, with what they did instead of the step.
  instead?: InsteadLink
}

// All of it as it was then: an answer that comes in later changes nothing under the pointer.
interface Opened {
  step: number
  name: string
  completed?: Side
  before?: Side
  // The numbers of the step when it opened: in a finger's menu itself, and in a box beside a key's.
  numbers?: ReactNode
  box?: ReactNode
  place: () => DOMRect
  by: 'mouse' | 'finger' | 'keyboard'
}

const SideItem = ({ icon: Icon, side, children }: { icon: LucideIcon; side: Side; children: ReactNode }) => (
  <DropdownMenuItem render={<ListLink to={side.to} />} onClick={() => countSeePeople('step')}>
    <Icon className="size-4" />
    {children}
    <span className="ml-auto pl-6 text-muted-foreground tabular-nums">{compactNumber(side.count)}</span>
  </DropdownMenuItem>
)

/**
 * A button over each step of a funnel, and the menu it opens: who completed the step, who dropped off before it, and
 * what those did instead. A side that nobody is on is left out, and so is one that no list has. `buttons` is null where
 * no step leads anywhere, and `opened` is there for as long as the menu is.
 *
 * A finger gets the numbers of the step in the menu. Their box beside it would leave little of the chart on a phone. A
 * key gets that box, which the chart draws while the menu is open, so that a new answer changes neither.
 */
export const useStepMenu = ({
  series,
  names,
  numbersOf,
  boxOf,
  onPoint,
  box,
}: {
  series: FunnelSeriesData
  // Of the steps, told apart where two have the same.
  names: string[]
  // Without the counts of the two sides, which their entries have.
  numbersOf: (step: number) => ReactNode
  // With all of them.
  boxOf: (step: number) => ReactNode
  onPoint: (step: number | null) => void
  // Where that box is, for a mouse and a key.
  box: RefObject<HTMLElement | null>
}) => {
  const { label, breakdown = {}, steps } = series
  const linksTo = use(PartLinksContext)
  // It keeps what it was opened for until it has faded out.
  const [opened, setOpened] = useState<Opened>()
  const [isOpen, setIsOpen] = useState(false)
  const pointer = useRef<'mouse' | 'finger'>('mouse')
  const nameId = useId()
  const numbersId = useId()

  const sides = useMemo(() => {
    const { breakdown, steps, firstStep = 1 } = series
    const listed = (side: FunnelSide, index: number, count: number): Side | undefined => {
      const step = firstStep + index
      const { people: to, instead } = (count > 0 && linksTo?.({ values: breakdown, funnel: { side, step } })) || {}
      return to && { count, to, instead }
    }
    return steps.map(({ count }, i) => ({
      completed: listed('completed', i, count),
      before: i > 0 ? listed('before', i, steps[i - 1].count - count) : undefined,
    }))
  }, [linksTo, series])
  const nameOf = (step: number) => (hasBreakdown(breakdown) ? `${label} · ${names[step]}` : names[step])

  const open = (step: number, { currentTarget: button, clientX: x, clientY: y, detail }: MouseEvent<HTMLElement>) => {
    const by = detail === 0 ? 'keyboard' : pointer.current
    // Under a mouse. A finger covers what is under it, and a key has no place: below the step then, and below the box
    // that the focus brought up.
    const place = () => {
      if (by === 'mouse') return DOMRect.fromRect({ x, y, height: 8 })
      const { x: left, y: top, bottom } = button.getBoundingClientRect()
      const end = Math.max(bottom, box.current?.getBoundingClientRect().bottom ?? 0)
      return DOMRect.fromRect({ x: left, y: top, height: end - top })
    }
    const kept = { numbers: by === 'finger' && numbersOf(step), box: by === 'keyboard' && boxOf(step) }
    setOpened({ step, name: nameOf(step), ...sides[step], ...kept, place, by })
    setIsOpen(true)
  }

  // Not every browser says of a click what made it.
  const notePointer = ({ pointerType }: PointerEvent) => {
    pointer.current = pointerType === 'touch' ? 'finger' : 'mouse'
  }

  const leads = sides.map(({ completed, before }) => !!(completed || before))
  return {
    opened: isOpen ? opened : undefined,
    buttons: leads.includes(true) ? (
      <div className="absolute inset-0 grid auto-cols-fr grid-flow-col">
        {steps.map(({ count }, i) => {
          if (!leads[i]) return <div key={i} onMouseEnter={() => onPoint(i)} onMouseLeave={() => onPoint(null)} />
          return (
            <button
              key={i}
              type="button"
              translate="no"
              aria-haspopup="menu"
              aria-expanded={isOpen && opened?.step === i}
              aria-label={`${nameOf(i)}: ${compactNumber(count)}`}
              className={cn(ROW_BUTTON, 'rounded-sm')}
              onPointerEnter={notePointer}
              onPointerDown={notePointer}
              // A finger enters a step as well, and the box would come up once the menu is gone.
              onMouseEnter={() => pointer.current === 'mouse' && onPoint(i)}
              onMouseLeave={() => onPoint(null)}
              // Focus that a press left there shows nothing by itself, or the box would stay behind the pointer.
              onFocus={({ currentTarget }) => currentTarget.matches(':focus-visible') && onPoint(i)}
              onBlur={() => onPoint(null)}
              onClick={event => open(i, event)}
            />
          )
        })}
      </div>
    ) : null,
    menu: (
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <DropdownMenuContent
          ref={opened?.by === 'keyboard' ? focusFirst : undefined}
          anchor={opened && { getBoundingClientRect: opened.place }}
          aria-labelledby={nameId}
          aria-describedby={opened?.numbers ? numbersId : undefined}
          className="w-auto"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel id={nameId} translate="no">
              {opened?.name}
            </DropdownMenuLabel>
            {opened?.numbers && (
              <div id={numbersId} className="px-1.5 pb-1.5 text-xs">
                {opened.numbers}
              </div>
            )}
            {opened?.completed && (
              <SideItem icon={UserRoundCheck} side={opened.completed}>
                <Trans>See who completed it</Trans>
              </SideItem>
            )}
            {opened?.before && (
              <SideItem icon={UserRoundX} side={opened.before}>
                <Trans>See who dropped off before it</Trans>
              </SideItem>
            )}
            {opened?.before?.instead && (
              <DropdownMenuItem
                render={
                  <ProjectLink
                    href={opened.before.instead.href}
                    state={pathsEntry(opened.before.instead.hasSkippers)}
                  />
                }
                onClick={countSeeInstead}
              >
                <Split className="size-4" />
                <Trans>See what they did instead</Trans>
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  }
}
