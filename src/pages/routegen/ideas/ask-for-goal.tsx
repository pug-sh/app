import { Trans } from '@lingui/react/macro'
import { type ReactNode, type Ref, useId } from 'react'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import BusyLabel from '@/components/busy-label'
import ProjectLink from '@/components/project-link'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { sameEvent } from '../goals/same-event'
import { MAX_SUGGESTIONS, useSuggestions } from '../goals/use-suggestions'
import { LARGE, UNDER_LARGE } from './look'
import { ConsentLink } from './no-answer'

const PLACEHOLDERS = ['w-24', 'w-32', 'w-20', 'w-28']

const GoalsLink = ({ children }: { children?: ReactNode }) => (
  <ProjectLink href="/goals" className="text-link hover:underline underline-offset-4">
    {children}
  </ProjectLink>
)

/**
 * Stands for the whole page where nothing is there to get more of: pug would know hardly anybody again, and there is no goal.
 * So it offers what looks like one, and a press on it makes it one.
 */
export const AskForGoal = ({
  goals,
  except,
  heading,
  onAdded,
}: {
  goals: Goal[]
  // What the idea is about, which can't be its own result.
  except?: EventFilter
  heading: Ref<HTMLHeadingElement>
  onAdded: (event: EventFilter) => void
}) => {
  const titleId = useId()
  const { suggestions, saving, add } = useSuggestions(goals)
  const shown = suggestions
    ?.filter(({ looksLikeGoal, event }) => looksLikeGoal && !sameEvent(event, except))
    .slice(0, MAX_SUGGESTIONS)
  const hasNone = shown?.length === 0

  return (
    <>
      <h2 ref={heading} id={titleId} tabIndex={-1} className={LARGE}>
        <Trans>What do you want more of?</Trans>
      </h2>
      {!hasNone && (
        <div role="group" aria-labelledby={titleId} className="mt-6 flex flex-wrap gap-2 print:hidden">
          {!shown &&
            PLACEHOLDERS.map(width => <Skeleton key={width} className={cn('h-7 bg-muted-foreground/15', width)} />)}
          {shown?.map(suggestion => {
            const { displayName, event } = suggestion
            return (
              <Button
                key={displayName}
                variant="outline"
                size="sm"
                disabled={saving !== null}
                focusableWhenDisabled
                // The form comes up under the second click of a double click.
                onClick={async e => {
                  if (e.detail < 2 && (await add(suggestion)) && event) onAdded(event)
                }}
                className="max-w-full font-normal aria-disabled:opacity-50"
              >
                <BusyLabel busy={saving === suggestion}>
                  <span translate="no" className="block truncate">
                    <TwemojiText>{displayName}</TwemojiText>
                  </span>
                </BusyLabel>
              </Button>
            )
          })}
        </div>
      )}
      <div className={cn(UNDER_LARGE, 'space-y-2.5', !hasNone && 'mt-6')}>
        <p>
          {hasNone ? (
            <Trans>
              <GoalsLink>Set a goal</GoalsLink>, and Pug can test what leads to it.
            </Trans>
          ) : (
            <Trans>
              What you pick becomes a goal. If you want something else, <GoalsLink>set a goal</GoalsLink> for it.
            </Trans>
          )}
        </p>
        <p>
          <Trans>Nearly all visitors come without cookies, so Pug can't tell who comes back.</Trans>
          {sentenceGap()}
          <ConsentLink />
        </p>
      </div>
    </>
  )
}
