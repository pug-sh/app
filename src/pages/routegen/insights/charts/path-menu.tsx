import { Trans } from '@lingui/react/macro'
import { EyeOff, type LucideIcon, UserRoundCheck, UserRoundX, UsersRound } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, use, useId, useMemo, useState } from 'react'
import { UserFlowNode_Role } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListLink } from '@/components/list-link'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import type { ListTarget } from '@/lib/insights-link'
import { formatCount } from '@/lib/intl'
import { canName, isListed, type PathNode, type PathPeople } from '@/lib/path-people'
import { type PathFigures, partOf, type SankeyNodeDatum } from '../user-flow'
import { countSeePeople, PartLinksContext } from './part-links'
import { focusFirst } from './part-menu'
import { type Columns, columnName, countText, endedText, isPickedNode } from './path-marks'
import type { LaidOutLink, SankeyLayout } from './sankey-layout'

// Where a node or a band of a flow leads: to who did it, and on the page to the chart without it.

/** A node or a band, by its place in the layout. */
export type Shape = { kind: 'link' | 'node'; index: number }

// How many people there are, and the page that lists them.
type Listed = { count: number; to: ListTarget }

// All of it as it was then: an answer that comes in later changes nothing under the pointer.
interface Opened {
  name: string
  // Whether the chart is of what led to an event.
  isBefore: boolean
  cameBack: boolean
  here?: Listed
  ended?: Listed
  onward?: Listed
  leaveOut?: () => void
  at: DOMRect
  byKeyboard: boolean
}

const { UNSPECIFIED, CAME_BACK_LATER } = UserFlowNode_Role

const placeOf = ({ stepDepth, label = '', role = UNSPECIFIED }: SankeyNodeDatum): PathNode => ({
  depth: stepDepth,
  label,
  role,
})

const PeopleItem = ({ icon: Icon, who, children }: { icon: LucideIcon; who: Listed; children: ReactNode }) => (
  <DropdownMenuItem render={<ListLink to={who.to} />} onClick={() => countSeePeople('step')}>
    <Icon className="size-4" />
    {children}
    <span className="ml-auto pl-6 text-muted-foreground tabular-nums">{formatCount(who.count)}</span>
  </DropdownMenuItem>
)

/**
 * The menu of a flow's nodes and bands. One that `leads` nowhere is to have none: those of several steps together, and
 * on a shared page all of them.
 */
export const usePathMenu = ({
  layout: { nodes, links },
  path,
  onLeaveOut,
}: {
  layout: SankeyLayout
  path: PathFigures | undefined
  // Leaves the steps with a name out of the chart, where it can be changed.
  onLeaveOut?: (name: string) => void
}) => {
  const linksTo = use(PartLinksContext)
  // It keeps what it was opened for until it has faded out.
  const [opened, setOpened] = useState<Opened>()
  const [isOpen, setIsOpen] = useState(false)
  const nameId = useId()

  // If those who did the event can be listed, so can those of every other place that is one. Visits have no such event.
  const canList = useMemo(() => {
    const event = nodes.find(isPickedNode)
    return event !== undefined && linksTo?.({ path: { node: placeOf(event) } })?.people !== undefined
  }, [nodes, linksTo])
  const hasList = (node: SankeyNodeDatum) => canList && isListed(placeOf(node))
  const canLeaveOut = ({ label = '', role, isOthers }: SankeyNodeDatum) =>
    onLeaveOut !== undefined && role === UNSPECIFIED && !isOthers && canName(label)
  const leads = ({ kind, index }: Shape) => {
    if (kind === 'node') return hasList(nodes[index]) || canLeaveOut(nodes[index])
    return hasList(nodes[links[index].source]) && hasList(nodes[links[index].target])
  }

  const itemsOf = ({ kind, index }: Shape): Omit<Opened, 'isBefore' | 'at' | 'byKeyboard'> => {
    const listed = (place: Omit<PathPeople, 'spec'>, count: number) => {
      const to = canList && count > 0 && isListed(place.node) ? linksTo?.({ path: place })?.people : undefined
      return to && { count, to }
    }
    if (kind === 'link') {
      const { source, target, sourceName, targetName, value } = links[index]
      return {
        name: `${sourceName} → ${targetName}`,
        cameBack: false,
        onward: listed({ node: placeOf(nodes[source]), next: placeOf(nodes[target]) }, value),
      }
    }
    const node = nodes[index]
    const { name, label = '', role, people = 0, ended = 0 } = node
    return {
      name,
      cameBack: role === CAME_BACK_LATER,
      here: listed({ node: placeOf(node) }, people),
      ended: listed({ node: placeOf(node), ended: true }, ended),
      leaveOut: canLeaveOut(node) ? () => onLeaveOut?.(label) : undefined,
    }
  }

  return {
    leads,
    isOpen,
    open: (shape: Shape, at: DOMRect, byKeyboard: boolean) => {
      setOpened({ ...itemsOf(shape), isBefore: path?.form === 'before', at, byKeyboard })
      setIsOpen(true)
    },
    menu: (
      <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
        <DropdownMenuContent
          ref={opened?.byKeyboard ? focusFirst : undefined}
          anchor={opened && { getBoundingClientRect: () => opened.at }}
          aria-labelledby={nameId}
          className="w-auto"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel id={nameId} translate="no" className="max-w-80 wrap-anywhere">
              {opened?.name}
            </DropdownMenuLabel>
            {opened?.here ? (
              <PeopleItem icon={UsersRound} who={opened.here}>
                {opened.cameBack ? <Trans>See who came back later</Trans> : <Trans>See who did it here</Trans>}
              </PeopleItem>
            ) : null}
            {opened?.ended ? (
              <PeopleItem icon={opened.isBefore ? UserRoundCheck : UserRoundX} who={opened.ended}>
                {opened.isBefore ? (
                  <Trans>See who did nothing before it</Trans>
                ) : (
                  <Trans>See who did nothing after it</Trans>
                )}
              </PeopleItem>
            ) : null}
            {opened?.onward ? (
              <PeopleItem icon={UsersRound} who={opened.onward}>
                <Trans>See who went on like this</Trans>
              </PeopleItem>
            ) : null}
            {opened?.leaveOut ? (
              <DropdownMenuItem onClick={opened.leaveOut}>
                <EyeOff className="size-4" />
                <Trans>Leave it out of the chart</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  }
}

// What pointing at a node says, in a line.
const NodeText = ({ node, path, columns }: { node: SankeyNodeDatum; path: PathFigures; columns: Columns }) => {
  const { people = 0, ended = 0 } = node
  const name = <span translate="no">{node.name}</span>
  const column = columnName(path, node.stepDepth, columns.last)
  const count = countText(people, path)
  const share = partOf(people, path.drawn)
  const end = endedText(ended, path)
  if (isPickedNode(node)) {
    return ended > 0 ? (
      <Trans>
        {name}: {count} ({end})
      </Trans>
    ) : (
      <Trans>
        {name}: {count}
      </Trans>
    )
  }
  return ended > 0 ? (
    <Trans>
      {name}, {column}: {count} ({share}, {end})
    </Trans>
  ) : (
    <Trans>
      {name}, {column}: {count} ({share})
    </Trans>
  )
}

const BandText = ({ link: { sourceName, targetName, value }, path }: { link: LaidOutLink; path: PathFigures }) => {
  const count = countText(value, path)
  return (
    <Trans>
      <span translate="no">{sourceName}</span> to <span translate="no">{targetName}</span>: {count}
    </Trans>
  )
}

// Where a key goes among so many, or undefined for a key that is the page's.
const placeAfter = (at: number, count: number, key: string) => {
  if (key === 'ArrowDown' || key === 'ArrowRight') return Math.min(at + 1, count - 1)
  if (key === 'ArrowUp' || key === 'ArrowLeft') return Math.max(at - 1, 0)
  if (key === 'Home') return 0
  return key === 'End' ? count - 1 : undefined
}

/**
 * All that a flow draws, as text, for whoever can't see it or has no mouse: its nodes from left to right, then its
 * bands, the largest first. What leads somewhere is a button, and they are one stop for the Tab key, with the arrow
 * keys between them. They have no look of their own: the chart lights up the one that has the focus.
 */
export const PathList = ({
  layout: { nodes, links },
  path,
  columns,
  leads,
  onPoint,
  onOpen,
}: {
  layout: SankeyLayout
  path: PathFigures
  columns: Columns
  leads: (shape: Shape) => boolean
  onPoint: (shape: Shape | null) => void
  onOpen: (shape: Shape) => void
}) => {
  const [stop, setStop] = useState(0)
  // Each text is keyed by its numbers, since a page translator keeps those of the answer before.
  const rows: { shape: Shape; text: ReactNode }[] = [
    ...nodes.map((node, index) => ({
      shape: { kind: 'node' as const, index },
      text: (
        <span key={[node.id, node.people, node.ended, path.drawn].join()}>
          <NodeText node={node} path={path} columns={columns} />
        </span>
      ),
    })),
    ...links
      .map((link, index) => ({
        link,
        shape: { kind: 'link' as const, index },
        text: (
          <span key={link.value}>
            <BandText link={link} path={path} />
          </span>
        ),
      }))
      .sort((a, b) => b.link.value - a.link.value),
  ]
  const buttons = rows.filter(({ shape }) => leads(shape))

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const all = [...event.currentTarget.querySelectorAll('button')]
    const next = placeAfter(all.indexOf(event.target as HTMLButtonElement), all.length, event.key)
    if (next === undefined) return
    event.preventDefault()
    all[next].focus()
  }

  return (
    <ul className="sr-only" onKeyDown={onKeyDown}>
      {rows.map(row => {
        const { shape, text } = row
        const place = buttons.indexOf(row)
        return (
          <li key={`${shape.kind}-${shape.index}`}>
            {place < 0 ? (
              text
            ) : (
              <button
                type="button"
                aria-haspopup="menu"
                tabIndex={place === Math.min(stop, buttons.length - 1) ? 0 : -1}
                onFocus={() => {
                  setStop(place)
                  onPoint(shape)
                }}
                onBlur={() => onPoint(null)}
                onClick={() => onOpen(shape)}
              >
                {text}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
