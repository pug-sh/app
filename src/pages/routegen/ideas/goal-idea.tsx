import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import ProjectLink from '@/components/project-link'
import { sentenceGap } from '@/lib/intl'
import { goalsAtom } from '../goals/goals.atoms'
import { sameEvent } from '../goals/same-event'
import { ResultName } from './event-name'
import { ideasAtom } from './ideas.atoms'
import { shareFormat } from './shares'
import { isReturn, limitOf, sharesOf } from './verdicts'

// What pug can say of an idea that held up before.
const SINCE = [Verdict.STOPPED_HOLDING_UP, Verdict.CANNOT_TELL, Verdict.NOT_THROUGHOUT, Verdict.ALMOST_EVERYBODY]

// The ideas about a goal's event that hold up, and those that did before. A goal can be older than all of them, and has
// no date to tell by, so nothing here says that it comes from one.
export const useGoalIdeas = (event?: EventFilter) => {
  const ideas = useAtomValue(ideasAtom)?.ideas?.filter(idea => sameEvent(idea.event, event)) ?? []
  // Only what held up at some time. An idea that pug can't tell about may never have.
  const those = (...verdicts: Verdict[]) => ideas.filter(({ test }) => test?.heldUp && verdicts.includes(test.verdict))
  return { holding: those(Verdict.HOLDS_UP), before: those(...SINCE) }
}

const IdeaLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <ProjectLink
    href={`/ideas?open=${id}`}
    className="text-link underline-offset-4 hover:underline"
    onClick={() => trackFeature({ featureId: 'goals.see_idea', featureName: 'See goal idea' })}
  >
    {children}
  </ProjectLink>
)

const Sentence = ({ idea }: { idea: Idea }) => {
  const goals = useAtomValue(goalsAtom)?.goals
  const { id, outcome, test } = idea
  const event = outcome?.kind.case === 'sameDayEvent' ? outcome.kind.value.event : undefined
  const result = event && <ResultName goal={goals?.find(goal => sameEvent(goal.event, event))} event={event} />

  if (test?.verdict === Verdict.STOPPED_HOLDING_UP) {
    return result ? (
      <Trans>
        <IdeaLink id={id}>Your idea</IdeaLink> about this stopped holding up: people who do it no longer reach {result}{' '}
        more often later that day.
      </Trans>
    ) : (
      <Trans>
        <IdeaLink id={id}>Your idea</IdeaLink> about this stopped holding up: people who do it no longer come back more
        often.
      </Trans>
    )
  }

  if (test?.verdict === Verdict.CANNOT_TELL) {
    return (
      <Trans>
        Pug can't tell any more whether <IdeaLink id={id}>your idea</IdeaLink> about this holds up.
      </Trans>
    )
  }

  if (test?.verdict === Verdict.NOT_THROUGHOUT) {
    return (
      <Trans>
        <IdeaLink id={id}>Your idea</IdeaLink> about this no longer holds up the whole time.
      </Trans>
    )
  }

  if (test?.verdict === Verdict.ALMOST_EVERYBODY) {
    return (
      <Trans>
        <IdeaLink id={id}>Your idea</IdeaLink> about this can't be tested any more: almost everybody does it now, so too
        few others are left to compare with.
      </Trans>
    )
  }

  const { now: shares } = sharesOf(idea)
  if (!shares) return null
  const format = shareFormat(shares.did, shares.others)
  const did = format(shares.did)
  const others = format(shares.others)
  return (
    <>
      {isReturn(idea) ? (
        <Trans>
          <IdeaLink id={id}>Your idea</IdeaLink> about this holds up: people who did it came back more often, {did}{' '}
          against {others}.
        </Trans>
      ) : (
        <Trans>
          <IdeaLink id={id}>Your idea</IdeaLink> about this holds up: people who did it reached {result} more often
          later that day, {did} against {others}.
        </Trans>
      )}
      {sentenceGap()}
      {limitOf(idea)}
    </>
  )
}

// How an idea about a goal stands, for the goal's row. Keyed by its test, since a page translator keeps the words and
// the numbers of the one before.
export const GoalIdea = ({ idea }: { idea: Idea }) => (
  <span key={String(idea.test?.testTime?.seconds)}>
    <Sentence idea={idea} />
  </span>
)
