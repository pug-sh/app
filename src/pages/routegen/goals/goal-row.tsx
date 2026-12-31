import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { ChevronDown, ChevronRight, Pencil } from 'lucide-react'
import { type MouseEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { Can } from '@/auth/can'
import { TwemojiText } from '@/components/twemoji-img'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { filterLabel } from '@/lib/chart-query-label'
import { getSeriesColor } from '@/lib/event-colors'
import { nameComma } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { isSelectedIn } from '@/lib/selection'
import { cn } from '@/lib/utils'
import { RemoveControl } from '@/pages/routegen/settings/organization/domain-row'
import { GoalIdea, useGoalIdeas } from '../ideas/goal-idea'
import { uncountable, visitorsOf } from './goal-count'
import { choiceOf, pagePath, TYPE_LABELS } from './goal-event'
import { GoalForm } from './goal-form'
import { GoalLinks, hasLinks } from './goal-links'
import { deleteGoalAtom } from './goals.atoms'

// What visitors do to reach a goal, whole in its title: an assistant can set one with many filters.
const What = ({ event, isUnseen }: { event: EventFilter; isUnseen: boolean }) => {
  const choice = choiceOf(event)
  const { dot } = getSeriesColor(event.kind)
  let label = [event.kind, ...event.filters.map(filterLabel)].join(nameComma())
  if (choice.type === 'page') label = pagePath(choice.path)
  if (choice.type === 'button') label = choice.text

  return (
    <span translate="no" title={label} className="flex gap-1.5">
      {choice.type === 'event' && (
        <span
          className={cn('mt-1.75 size-1.5 shrink-0 rounded-full', isUnseen && 'border')}
          style={isUnseen ? { borderColor: dot } : { backgroundColor: dot }}
        />
      )}
      <span className={cn('line-clamp-2 wrap-anywhere', choice.type === 'page' && 'font-mono text-xs')}>
        <TwemojiText>{label}</TwemojiText>
      </span>
    </span>
  )
}

// A body of its own for each goal, since what is wrong with its count takes a line below, as does where it leads.
export const GoalRow = ({
  goal,
  counting,
  isUnseen,
  open,
  onToggle,
  noted,
}: {
  goal: Goal
  counting: boolean
  // Whether its event hasn't come in.
  isUnseen: boolean
  open: boolean
  onToggle: () => void
  // Whether notes brought people to it.
  noted: boolean
}) => {
  const { displayName, event, counts } = goal
  const removeGoal = useSetAtom(deleteGoalAtom)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const edit = useRef<HTMLButtonElement>(null)
  const name = useRef<HTMLButtonElement>(null)
  const problem = counts && event && uncountable(counts, event.kind)
  const canOpen = !!event && hasLinks(event)
  const { holding, before } = useGoalIdeas(event)

  // A press anywhere in the row opens and closes it, as one on its name does, which ends up here. One on another button
  // or a link doesn't, nor one that selected some of the row's text.
  const toggle = ({ currentTarget, target }: MouseEvent<HTMLElement>) => {
    const control = (target as Element).closest('a,button')
    if (control ? control !== name.current : isSelectedIn(currentTarget)) return
    onToggle()
  }

  const closeForm = () => {
    flushSync(() => setEditing(false))
    edit.current?.focus()
  }

  const remove = async () => {
    setRemoving(true)
    try {
      await removeGoal(goal)
    } catch (err) {
      toastRPCError(err, t`Couldn't remove the goal`)
    } finally {
      setConfirming(false)
      setRemoving(false)
    }
  }

  let visitors = <Trans>Couldn't count it just now</Trans>
  if (counts && isUnseen) visitors = <Trans>none yet</Trans>
  else if (counts) visitors = <>{problem ? '–' : visitorsOf(counts)}</>
  else if (counting) visitors = <Skeleton className="h-3 w-16 bg-muted-foreground/15" />

  const isOpen = open && canOpen
  const Chevron = isOpen ? ChevronDown : ChevronRight
  const row = canOpen ? { className: 'cursor-pointer', onClick: toggle } : {}

  if (editing) {
    return (
      <tbody className="border-b border-border/50">
        <tr>
          <td colSpan={5}>
            <GoalForm goal={goal} counting={counting} onClose={closeForm} />
          </td>
        </tr>
      </tbody>
    )
  }

  return (
    <tbody
      className="group border-b border-border/50 transition-colors hover:bg-muted/40"
      onMouseLeave={() => setConfirming(false)}
      // The keyboard's way out. On keydown, since Shift and Tab lead to the pencil, which has to be back by then.
      onKeyDown={({ key }) => {
        if (key === 'Escape' || key === 'Tab') setConfirming(false)
      }}
    >
      <tr {...row}>
        <td translate="no" className="wrap-anywhere py-2.5 pr-4 text-sm">
          {canOpen ? (
            <button
              ref={name}
              type="button"
              aria-expanded={isOpen}
              className="cursor-pointer rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <TwemojiText>{displayName}</TwemojiText>
            </button>
          ) : (
            <TwemojiText>{displayName}</TwemojiText>
          )}
        </td>
        <td className="py-2.5 pr-4">
          {event && (
            <Badge variant="secondary" className="text-xs">
              {i18n._(TYPE_LABELS[choiceOf(event).type])}
            </Badge>
          )}
        </td>
        <td className="py-2.5 pr-4 text-sm">{event && <What event={event} isUnseen={isUnseen} />}</td>
        <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">{visitors}</td>
        <td className="py-2.5">
          <div className="flex min-h-5.5 items-center justify-end gap-1 max-sm:gap-0">
            <Can action="update" resource="goal">
              <button
                ref={edit}
                type="button"
                onClick={() => setEditing(true)}
                disabled={removing}
                aria-label={t`Edit ${displayName}`}
                className={cn(
                  'shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden',
                  // A narrow window has room for one of the two.
                  confirming && 'max-lg:hidden',
                )}
              >
                <Pencil className="size-3.5" />
              </button>
            </Can>
            <Can action="delete" resource="goal">
              <RemoveControl
                name={displayName}
                confirming={confirming}
                removing={removing}
                onConfirm={() => setConfirming(true)}
                onRemove={remove}
                onCancel={() => setConfirming(false)}
              />
            </Can>
            {/* Keeps its room in a row that doesn't open, so the buttons line up. On a phone the question gets it. */}
            <Chevron
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground print:hidden',
                confirming && 'max-sm:hidden',
                !canOpen && 'invisible',
                !isOpen &&
                  'opacity-0 transition-opacity group-hover:opacity-100 group-has-focus-visible:opacity-100 any-pointer-coarse:opacity-100',
              )}
            />
          </div>
        </td>
      </tr>
      {problem && (
        <tr {...row}>
          <td colSpan={5} className="pb-2.5 text-xs text-muted-foreground">
            {problem}
          </td>
        </tr>
      )}
      {before.map(idea => (
        <tr key={idea.id} {...row}>
          <td colSpan={5} className="pb-2.5 text-xs text-muted-foreground">
            <GoalIdea idea={idea} />
          </td>
        </tr>
      ))}
      {isOpen && (
        <tr className="print:hidden">
          <td colSpan={5} className="pb-3">
            <GoalLinks id={goal.id} event={event} noted={noted} explained={!!problem} />
            {holding.map(idea => (
              <p key={idea.id} className="mt-1 text-xs text-muted-foreground">
                <GoalIdea idea={idea} />
              </p>
            ))}
          </td>
        </tr>
      )}
    </tbody>
  )
}
