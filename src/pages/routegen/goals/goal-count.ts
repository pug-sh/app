import { plural, t } from '@lingui/core/macro'
import type { GoalCounts } from '@/api/genproto/shared/goals/v1/goals_pb'

// Why a goal that people did reach counts nobody, or undefined where it counts somebody. As in a note about a surge,
// they have to do it within a day after arriving, so landing on a page isn't reaching it, nor is landing on a screen of
// an app.
export const uncountable = ({ visitorCount, afterArrivingVisitorCount }: GoalCounts, kind: string) => {
  if (visitorCount === 0n || afterArrivingVisitorCount > 0n) return undefined
  const people = Number(visitorCount)
  if (kind === 'page_view') {
    return plural(people, {
      one: '# person opened this page, but landed on it. Notes only count people who get there from another page.',
      other:
        '# people opened this page, but all of them landed on it. Notes only count people who get there from another page.',
    })
  }
  // Says nothing of notes. An app's are about new content, and count from when somebody opened that.
  if (kind === 'screen_view') {
    return plural(people, {
      one: '# person opened this screen, but landed on it. Only people who get there from another screen count.',
      other:
        '# people opened this screen, but all of them landed on it. Only people who get there from another screen count.',
    })
  }
  return plural(people, {
    one: "# person did this, but Pug didn't see them arrive in the day before, so notes about a surge can't count it. Pick the page, screen or button before it.",
    other:
      "# people did this, but Pug saw none of them arrive in the day before, so notes about a surge can't count it. Pick the page, screen or button before it.",
  })
}

// The visitors who did it after arriving.
export const visitorsOf = ({ afterArrivingVisitorCount }: GoalCounts) => {
  const visitors = Number(afterArrivingVisitorCount)
  return plural(visitors, { one: '# visitor', other: '# visitors' })
}

// The same in a sentence, for a goal being picked.
export const countSentence = (counts: GoalCounts, kind: string) => {
  const visitors = Number(counts.afterArrivingVisitorCount)
  if (counts.visitorCount === 0n) return t`Nobody did this in the last 30 days.`
  return (
    uncountable(counts, kind) ??
    plural(visitors, {
      one: '# visitor did this after arriving, in the last 30 days.',
      other: '# visitors did this after arriving, in the last 30 days.',
    })
  )
}
