import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Loader2, Plus } from 'lucide-react'
import { useState } from 'react'
import type { Goal, GoalSuggestion } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { choiceOf, TYPE_LABELS } from './goal-event'
import { createGoalAtom } from './goals.atoms'
import { sameEvent } from './same-event'

const MAX_SHOWN = 5
const PLACEHOLDERS = ['w-40', 'w-32', 'w-44', 'w-48', 'w-36']

const isNew = ({ event }: GoalSuggestion, goals: Goal[]) => !!event && !goals.some(goal => sameEvent(goal.event, event))

// What visitors already do that could be a goal, each set in one press. Nothing shows when there is none, or when the
// server can't say: New goal works without them. They hold their room from the start, before the goals are there.
export const Suggestions = ({ goals }: { goals: Goal[] | null }) => {
  const goalsRPC = useAtomValue(goalsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const addGoal = useSetAtom(createGoalAtom)
  const [saving, setSaving] = useState<GoalSuggestion | null>(null)
  // Asked for again with every change to the goals: the server leaves out what is one.
  const { data, error } = useDebouncedQuery(
    stringifyQueryKey(goals?.map(({ id, etag }) => [id, etag])),
    signal => goalsRPC.suggest({}, { headers, signal }),
    { enabled: goals !== null, debounceMs: 0 },
  )
  // The last answer stays while the next is on its way, so a goal just set is taken out of it here.
  const shown = data?.suggestions.filter(each => isNew(each, goals ?? [])).slice(0, MAX_SHOWN)
  if (error || shown?.length === 0) return null

  const add = async (suggestion: GoalSuggestion) => {
    const { displayName, event } = suggestion
    if (!event) return
    setSaving(suggestion)
    try {
      await addGoal({ displayName, event }, true)
    } catch (err) {
      toastRPCError(err, t`Couldn't add the goal`)
    } finally {
      setSaving(null)
    }
  }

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
