import { plural } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Loader2, Plus } from 'lucide-react'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { choiceOf, TYPE_LABELS } from './goal-event'
import { MAX_SUGGESTIONS, useSuggestions } from './use-suggestions'

const PLACEHOLDERS = ['w-40', 'w-32', 'w-44', 'w-48', 'w-36']

// What visitors already do that could be a goal, each set in one press. Nothing shows when there is none, or when the
// server can't say: New goal works without them. They hold their room from the start, before the goals are there.
export const Suggestions = ({ goals }: { goals: Goal[] | null }) => {
  const { suggestions, saving, add } = useSuggestions(goals)
  const shown = suggestions?.slice(0, MAX_SUGGESTIONS)
  if (shown?.length === 0) return null

  return (
    <div className="mt-6 print:hidden">
      <p className="mb-2 text-xs text-muted-foreground">
        <Trans>Suggested, with their visitors in the last 30 days</Trans>
      </p>
      <div className="flex flex-wrap gap-2">
        {!shown &&
          PLACEHOLDERS.map(width => <Skeleton key={width} className={cn('h-7 bg-muted-foreground/15', width)} />)}
        {shown?.map(suggestion => {
          const { displayName, event, counts } = suggestion
          const visitors = Number(counts?.afterArrivingVisitorCount ?? 0)
          return (
            <Button
              key={displayName}
              variant="outline"
              size="sm"
              disabled={saving !== null}
              focusableWhenDisabled
              aria-label={plural(visitors, {
                one: `Add ${displayName} as a goal, # visitor`,
                other: `Add ${displayName} as a goal, # visitors`,
              })}
              // With this one gone, the next one slides under the second click of a double click.
              onClick={e => e.detail < 2 && add(suggestion)}
              className="max-w-full gap-1.5 font-normal aria-disabled:opacity-50"
            >
              {saving === suggestion ? <Loader2 className="animate-spin" /> : <Plus />}
              <span translate="no" className="truncate">
                <TwemojiText>{displayName}</TwemojiText>
              </span>
              {event && <span className="text-muted-foreground">{i18n._(TYPE_LABELS[choiceOf(event).type])}</span>}
              <span className="text-muted-foreground tabular-nums">{formatCount(visitors)}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}
