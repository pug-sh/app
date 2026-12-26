import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, type IdeaTest, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { eventKey, sameEvent } from '../goals/same-event'

interface GoalLike {
  event?: EventFilter
}

export interface IdeaSection<Goal> {
  key: string
  // The event its ideas are about, or none where they are about coming back.
  result?: EventFilter
  // The goal with that event.
  goal?: Goal
  ideas: Idea[]
  // The test that saw the most of those who came. An event is tested from its first day on, so they saw different ones.
  test?: IdeaTest
}

const RETURN = 'return'

// The ideas under what they are about: coming back, then each goal in the order of the goals, then any other event.
export const sectionsOf = <Goal extends GoalLike>(ideas: Idea[], goals: Goal[]) => {
  const sections = new Map<string, IdeaSection<Goal>>()
  for (const idea of ideas) {
    const kind = idea.outcome?.kind
    // A newer server's can be about something that this build has no words for.
    if (!kind?.case) continue
    const result = kind.case === 'sameDayEvent' ? kind.value.event : undefined
    const key = result ? eventKey(result) : RETURN
    const section = sections.get(key) ?? {
      key,
      result,
      goal: goals.find(({ event }) => sameEvent(event, result)),
      ideas: [],
    }
    section.ideas.push(idea)
    // Below 0, so that the first one counts though it saw nobody.
    if (idea.test && idea.test.arrivalCount > (section.test?.arrivalCount ?? -1n)) section.test = idea.test
    sections.set(key, section)
  }

  const placeOf = ({ result, goal }: IdeaSection<Goal>) => {
    if (!result) return -1
    return goal ? goals.indexOf(goal) : goals.length
  }
  return [...sections.values()].sort((a, b) => placeOf(a) - placeOf(b))
}

// What holds up first, what needs people last, and the rest between them in the order it came in. Ones just written
// stand over all of them, the last one on top.
export const inOrder = (ideas: Idea[], fresh: string[]) => {
  const placeOf = ({ id, test }: Idea) => {
    if (fresh.includes(id)) return -1 - fresh.indexOf(id)
    if (!test) return 3
    if (test.verdict === Verdict.NEEDS_MORE_PEOPLE) return 2
    return test.verdict === Verdict.HOLDS_UP ? 0 : 1
  }
  return [...ideas].sort((a, b) => placeOf(a) - placeOf(b))
}
