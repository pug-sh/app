import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { useCan } from '@/auth/can'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { ensureFilterSchemaAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { GoalForm } from './goal-form'
import { GoalRow } from './goal-row'
import { goalsAtom, loadGoalsAtom, MAX_GOALS } from './goals.atoms'
import { Suggestions } from './suggestions'

const SKELETON_BLOCKS = ['mr-4 h-3 w-full max-w-24', 'mr-4 h-5 w-14', 'mr-4 h-3 w-full max-w-36', 'mr-4 h-3 w-16', []]

const GoalsTable = ({ goals, counting }: { goals: Goal[] | null; counting: boolean }) => (
  // A phone has no room for the type, and what visitors do tells the three apart.
  <table className="w-full table-fixed max-sm:[&_tr>:nth-child(2)]:hidden">
    {/* Set, so the columns stay put when the goals and their counts land, and when a row turns into the form. */}
    <colgroup>
      <col className="w-[25%] max-sm:w-[28%]" />
      <col className="w-[13%] max-sm:hidden" />
      <col className="w-[30%] max-sm:w-[35%]" />
      <col className="w-[22%] max-sm:w-[23%]" />
      <col className="w-[10%] max-sm:w-[14%]" />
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
      goals.map(goal => <GoalRow key={goal.id} goal={goal} counting={counting} />)
    ) : (
      <SkeletonRows className="h-10.75" blocks={SKELETON_BLOCKS} rows={2} />
    )}
  </table>
)

const ProjectGoals = () => {
  const found = useAtomValue(goalsAtom)
  const load = useSetAtom(loadGoalsAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const canAdd = useCan()('create', 'goal')
  const [adding, setAdding] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const newGoal = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void load()
  }, [load])
  // What the project sends decides how New goal opens, so that is read before anyone presses it.
  useEffect(() => {
    if (canAdd) void readEvents()
  }, [canAdd, readEvents])

  const retry = async () => {
    setRetrying(true)
    await load()
    setRetrying(false)
  }

  const closeForm = () => {
    flushSync(() => setAdding(false))
    newGoal.current?.focus()
  }

  if (found && !found.available) return null

  const goals = found?.goals ?? null
  const count = goals?.length
  const hasRoom = count === undefined || count < MAX_GOALS
  const lost = !goals && !!found?.failed

  return (
    <section id="goals">
      <SectionHeader
        title={t`Goals`}
        count={count === undefined ? undefined : t`${count} of ${MAX_GOALS}`}
        description={t`What you want visitors to do after they arrive. Notes about a surge on your site or new content in your app say how many of them did it.`}
      />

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
      {count !== 0 && !lost && <GoalsTable goals={goals} counting={!!found?.counting} />}

      {/* First, so that no suggestion slides under the pointer on its way here: one press sets it. */}
      {canAdd && adding && <GoalForm onClose={closeForm} />}
      {canAdd && !adding && hasRoom && !lost && (
        <Button
          ref={newGoal}
          variant="outline"
          size="sm"
          onClick={() => setAdding(true)}
          disabled={!goals}
          className="mt-3"
        >
          <Plus />
          <Trans>New goal</Trans>
        </Button>
      )}
      {canAdd && hasRoom && !lost && <Suggestions goals={goals} />}
    </section>
  )
}

// What the project wants its visitors to do. Keyed, so a goal half typed isn't there in the next project.
const Goals = () => {
  const projectId = useAtomValue(activeProjectAtom)?.id
  return projectId ? <ProjectGoals key={projectId} /> : null
}

export default Goals
