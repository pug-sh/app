import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Flag, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSearch } from 'wouter'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { useCan } from '@/auth/can'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { useUnseen } from '@/hooks/use-unseen'
import { dropGivenEvent, readGivenEvent } from '@/lib/goal-link'
import { i18n } from '@/lib/language'
import { readOpenRows, toggleRow } from '@/lib/open-rows'
import { ensureFilterSchemaAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { loadIdeasAtom } from '../ideas/ideas.atoms'
import { choiceOf } from './goal-event'
import { GoalForm } from './goal-form'
import { hasLinks } from './goal-links'
import { GoalRow } from './goal-row'
import { goalsAtom, loadGoalsAtom, MAX_GOALS } from './goals.atoms'
import { Suggestions } from './suggestions'
import { useNotedGoals } from './use-noted-goals'

const SKELETON_BLOCKS = ['mr-4 h-3 w-full max-w-24', 'mr-4 h-5 w-14', 'mr-4 h-3 w-full max-w-36', 'mr-4 h-3 w-16', []]

const GoalsTable = ({
  goals,
  counting,
  waiting,
}: {
  goals: Goal[] | null
  counting: boolean
  // Those whose event hasn't come in.
  waiting: Goal[]
}) => {
  const open = readOpenRows(useSearch())
  const isNoted = useNotedGoals(!!goals?.some(({ id, event }) => open.includes(id) && event && hasLinks(event)))

  return (
    // A phone has no room for the type, and what visitors do tells the three apart.
    <table className="w-full table-fixed max-sm:[&_tr>:nth-child(2)]:hidden max-sm:[&_tr>:not(:last-child)]:pr-2">
      {/* Set, so the columns stay put when the goals and their counts land, and when a row turns into the form. */}
      <colgroup>
        <col className="w-[25%] max-sm:w-[26%]" />
        <col className="w-[13%] max-sm:hidden" />
        <col className="w-[28%] max-sm:w-[33%]" />
        <col className="w-[22%]" />
        <col className="w-[12%] max-sm:w-[19%]" />
      </colgroup>
      <thead>
        <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
          <th className="py-2 pr-4 text-left font-medium">
            <Trans>Name</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium">
            <Trans>Type</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium">
            <Trans>What visitors do</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium">
            <Trans>Last 30 days</Trans>
          </th>
          <th />
        </tr>
      </thead>
      {goals ? (
        goals.map(goal => (
          <GoalRow
            key={goal.id}
            goal={goal}
            counting={counting}
            isUnseen={waiting.includes(goal)}
            open={open.includes(goal.id)}
            onToggle={() => toggleRow(goal.id)}
            noted={isNoted(goal)}
          />
        ))
      ) : (
        <SkeletonRows className="h-10.75" blocks={SKELETON_BLOCKS} rows={2} />
      )}
    </table>
  )
}

const kindsOf = (goals: Goal[]) => goals.flatMap(({ event }) => event?.kind ?? [])

// The form of a new goal, with the event that a chart or a listed event led here with.
interface NewGoal {
  event?: EventFilter
}

const givenGoal = (): NewGoal | null => {
  const event = readGivenEvent()
  return event ? { event } : null
}

const ProjectGoals = () => {
  const found = useAtomValue(goalsAtom)
  const goals = found?.goals ?? null
  const load = useSetAtom(loadGoalsAtom)
  const loadIdeas = useSetAtom(loadIdeasAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const canAdd = useCan()('create', 'goal')
  const [adding, setAdding] = useState(givenGoal)
  const [retrying, setRetrying] = useState(false)
  const newGoal = useRef<HTMLButtonElement>(null)

  // The ideas along with them, since a goal's row says how those about it stand.
  useEffect(() => {
    void load()
    void loadIdeas()
  }, [load, loadIdeas])
  useEffect(dropGivenEvent, [])

  // Without a page's and a button's, whose events have names that nobody picked.
  const forEvents = goals?.filter(({ event }) => event && choiceOf(event).type === 'event') ?? []
  const unseen = useUnseen(kindsOf(forEvents), {
    // A page's and a button's tell as well that their event is in.
    drawn: kindsOf(goals?.filter(({ counts }) => counts?.visitorCount) ?? []),
    // They are all counted together, and a count stays until the next one.
    answer: goals?.find(({ counts }) => counts)?.counts,
    loading: !!found?.counting,
    onArrival: load,
  })
  const waiting = forEvents.filter(({ event }) => event && unseen.includes(event.kind))
  // What the project sends decides how New goal opens, so that is read before anyone presses it. It also tells an event
  // that nobody did from one that hasn't come in.
  const needsEvents = canAdd || forEvents.some(({ counts }) => counts?.visitorCount === 0n)
  useEffect(() => {
    if (needsEvents) void readEvents()
  }, [needsEvents, readEvents])

  const retry = async () => {
    setRetrying(true)
    await load()
    setRetrying(false)
  }

  const closeForm = () => {
    flushSync(() => setAdding(null))
    newGoal.current?.focus()
  }

  if (found && !found.available) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>This Pug server doesn't have goals yet.</Trans>
      </p>
    )
  }

  const count = goals?.length
  const hasRoom = count === undefined || count < MAX_GOALS
  const lost = !goals && !!found?.failed

  return (
    <div className="max-w-4xl">
      {found?.failed && (
        <LoadError message={t`Couldn't load the goals`} retry={retry} disabled={retrying} className="mb-3" />
      )}

      {count === 0 && (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No goals yet. Until there is one, notes about a surge go by Pug's own guess at what a next step is.
          </Trans>
        </p>
      )}
      {count !== 0 && !lost && <GoalsTable goals={goals} counting={!!found?.counting} waiting={waiting} />}

      {/* First, so that no suggestion slides under the pointer on its way here: one press sets it. */}
      {canAdd && adding && goals && <GoalForm start={adding.event} onClose={closeForm} />}
      {canAdd && !adding && !lost && (
        <div className="mt-3 flex items-center gap-3">
          {hasRoom && (
            <Button
              ref={newGoal}
              variant="outline"
              size="sm"
              onClick={() => setAdding({})}
              disabled={!goals}
              className="print:hidden"
            >
              <Plus />
              <Trans>New goal</Trans>
            </Button>
          )}
          {count !== undefined && (
            <span className="text-xs text-muted-foreground tabular-nums">{t`${count} of ${MAX_GOALS}`}</span>
          )}
        </div>
      )}
      {canAdd && hasRoom && !lost && <Suggestions goals={goals} />}
    </div>
  )
}

const GoalsPage = () => {
  const projectId = useAtomValue(activeProjectAtom)?.id
  const title = i18n._(SECTION_LABELS.goals)
  if (!projectId) return <NoProject title={title} icon={Flag} />

  return (
    <Page title={title} description={sectionDescription('goals')}>
      {/* Keyed, so a goal half typed isn't there in the next project. */}
      <ProjectGoals key={projectId} />
    </Page>
  )
}

export default GoalsPage
