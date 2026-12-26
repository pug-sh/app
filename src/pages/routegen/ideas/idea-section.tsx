import { Trans } from '@lingui/react/macro'
import { useId } from 'react'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import SectionHeader from '@/components/section-header'
import { cn } from '@/lib/utils'
import { sameEvent } from '../goals/same-event'
import { ResultName } from './event-name'
import { IdeaRow } from './idea-row'
import { type IdeaSection, inOrder } from './outcomes'
import { shareFormat } from './shares'
import { allSharesOf, baseLine, obstacleHere, obstacleNow, sharesOf } from './verdicts'

const HEAD = cn('py-2 text-xs font-medium text-muted-foreground uppercase tracking-wider')

// The opened row and the placeholders count on these widths.
export const Columns = () => (
  <colgroup className="@max-2xl:hidden">
    <col className="w-[26%]" />
    <col className="w-[10%]" />
    <col className="w-[20%]" />
    <col className="w-[26%]" />
    <col className="w-[18%]" />
  </colgroup>
)

// The ideas about one thing that people do more often: coming back, or an event on the same day.
export const Section = ({
  section,
  goals,
  fresh,
  open,
  onToggle,
  nightly,
  now,
  onDeleted,
}: {
  section: IdeaSection<Goal>
  // Null when they couldn't be read.
  goals: Goal[] | null
  // The ideas written since the page was opened.
  fresh: string[]
  // The ones that are open.
  open: string[]
  onToggle: (id: string) => void
  nightly: boolean
  now: Date
  onDeleted: (beside: Element | null) => void
}) => {
  const titleId = useId()
  const { result, goal, test } = section
  const ideas = inOrder(section.ideas, fresh)
  const hasShares = ideas.some(idea => sharesOf(idea).now)
  // One way of writing for all of them, months and earlier ones too, since they are there to be compared.
  const format = shareFormat(...ideas.flatMap(allSharesOf))
  // Where nobody counts for coming back, the note over all the ideas says why. "0 of 0" would read as if nobody came.
  const count = test && (result || test.arrivalCount > 0n) && baseLine(test, !result)
  const name = result && <ResultName goal={goal} event={result} />
  const obstacle = obstacleHere(ideas)
  // By its event, since a goal keeps its id when another event takes its place.
  const goalIdOf = ({ event, goalId }: Idea) => {
    if (!goals) return goalId
    return goals.find(goal => sameEvent(goal.event, event))?.id
  }

  return (
    <section aria-labelledby={titleId}>
      <SectionHeader
        title={
          <span id={titleId}>
            {name ? <Trans>{name}, on the same day</Trans> : <Trans>Coming back in the second week</Trans>}
          </span>
        }
        count={count && <span className="max-sm:hidden">{count}</span>}
      />
      {count && <p className="-mt-1.5 mb-3 text-xs text-muted-foreground sm:hidden">{count}</p>}
      <div className="@container text-sm">
        <table className="w-full table-fixed border-collapse @max-2xl:block">
          <Columns />
          <thead className="@max-2xl:block">
            <tr className="border-b border-border text-left @max-2xl:block">
              <th className={cn(HEAD, 'pr-4 @max-2xl:block')}>
                {result ? <Trans>Earlier that day</Trans> : <Trans>On the first day</Trans>}
              </th>
              {hasShares && (
                <>
                  <th className={cn(HEAD, 'text-right @max-2xl:hidden')}>
                    <Trans context="those who did it, over a column">Did it</Trans>
                  </th>
                  <th className={cn(HEAD, 'text-right whitespace-nowrap @max-2xl:hidden')}>
                    <Trans>Others like them</Trans>
                  </th>
                </>
              )}
              <td colSpan={hasShares ? 2 : 4} className="@max-2xl:hidden" />
            </tr>
          </thead>
          {ideas.map(idea => (
            <IdeaRow
              key={idea.id}
              idea={idea}
              goalId={goalIdOf(idea)}
              result={name}
              format={format}
              hasShares={hasShares}
              obstacle={obstacleNow(idea, obstacle, now)}
              open={open.includes(idea.id)}
              onToggle={() => onToggle(idea.id)}
              nightly={nightly}
              now={now}
              onDeleted={onDeleted}
            />
          ))}
        </table>
      </div>
    </section>
  )
}
