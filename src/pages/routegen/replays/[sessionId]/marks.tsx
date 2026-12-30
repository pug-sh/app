import { Toolbar } from '@base-ui/react/toolbar'
import { plural, t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { Flag } from 'lucide-react'
import { memo } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { replayClock } from '@/lib/duration'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount } from '@/lib/intl'
import { resolveInlineProps } from '@/lib/well-known-events'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { GoalNames } from './goal-names'
import { goalsOf, type Mark, type Reached } from './steps'

const STEPS_SHOWN = 5

const detailOf = ({ kind, customProperties, autoProperties }: ActivityEvent) => {
  const { headline, headlinePairs, props } = resolveInlineProps(kind, customProperties, autoProperties)
  return headline ?? [...headlinePairs, ...props].map(([key, value]) => `${key}: ${value}`).join(' · ')
}

const labelOf = ({ at, steps }: Mark, [goal]: Goal[]) => {
  const count = steps.length
  const event = count > 1 ? plural(count, { one: '# event', other: '# events' }) : steps[0].event.kind
  const [what, when] = [goal?.displayName ?? event, replayClock(at)]
  return t`${what}, ${when}`
}

const StepRow = ({ step, withClock }: { step: Step; withClock: boolean }) => (
  <li className="flex items-center gap-1.5">
    <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: getSeriesColor(step.event.kind).dot }} />
    <span translate="no" className="max-w-40 shrink-0 truncate font-medium">
      {step.event.kind}
    </span>
    {step.count > 1 && <span className="tabular-nums text-muted-foreground">×{formatCount(step.count)}</span>}
    <span translate="no" className="truncate text-muted-foreground">
      {detailOf(step.event)}
    </span>
    {withClock && <span className="ml-auto pl-2 tabular-nums text-faint">{replayClock(step.at)}</span>}
  </li>
)

export const MarkTooltip = ({
  steps,
  goals,
  withClock = true,
}: {
  steps: Step[]
  goals: Goal[]
  withClock?: boolean
}) => {
  const hidden = steps.length - STEPS_SHOWN
  return (
    <ul className="min-w-0 flex-1 space-y-1">
      {goals.length > 0 && (
        <li className="space-y-1">
          <GoalNames goals={goals} />
        </li>
      )}
      {steps.slice(0, STEPS_SHOWN).map(step => (
        <StepRow key={step.key} step={step} withClock={withClock} />
      ))}
      {hidden > 0 && <li className="text-muted-foreground">{plural(hidden, { other: '+# more' })}</li>}
    </ul>
  )
}

// Memoized, since the player around it draws again at every frame.
export const Marks = memo(function Marks({
  marks,
  reached,
  total,
  onSeek,
}: {
  marks: Mark[]
  reached: Reached[]
  total: number
  onSeek: (to: number) => void
}) {
  useAtomValue(themeRevisionAtom)
  if (marks.length === 0) return null
  return (
    // On the slider's bar, and as far in as the middle of its thumb gets. One stop for Tab, however many there are.
    <Toolbar.Root aria-label={t`Events`} className="absolute inset-x-1.5 bottom-1/2 mb-0.5 h-0">
      {marks.map(mark => {
        const color = getSeriesColor(mark.steps[0].event.kind).dot
        const goals = goalsOf(mark.steps, reached)
        return (
          <Tooltip key={mark.at}>
            <TooltipTrigger
              render={<Toolbar.Button />}
              translate="no"
              aria-label={labelOf(mark, goals)}
              className="group absolute bottom-0 flex h-4 w-3 -translate-x-1/2 cursor-pointer items-end justify-center"
              style={{ left: `${(100 * mark.at) / (total || 1)}%` }}
              onClick={() => onSeek(mark.at)}
            >
              {goals.length > 0 ? (
                <Flag className="pointer-events-none size-3.5 shrink-0 translate-x-1" fill={color} stroke={color} />
              ) : (
                <span
                  className="pointer-events-none h-2.5 w-1 rounded-full transition-[height] group-hover:h-3.5"
                  style={{ backgroundColor: color }}
                />
              )}
            </TooltipTrigger>
            <TooltipContent>
              <MarkTooltip steps={mark.steps} goals={goals} />
            </TooltipContent>
          </Tooltip>
        )
      })}
    </Toolbar.Root>
  )
})
