import { create } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ChartSpline, Plus, Trash2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import {
  type GoalLine,
  GoalLineSchema,
  type VisualizationOptions,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Choice } from '@/components/choice'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import {
  analysisLabel,
  type Goal,
  goalUnit,
  parseGoal,
  RATE_FORMAT,
  rollingLabel,
  rollingWindows,
  runningTotalBlockedReason,
  SHARE_FORMAT,
  tileAnalysis,
  typedGoal,
  VIEW_ANALYSIS,
} from './analysis'
import type { ViewMode } from './constants'
import { durationSeconds } from './funnel-options'
import { rateTrendBlocked, rateTrendNeeds } from './funnel-points'
import { sessionFormat } from './sessions'
import { trendBlockedReason, trendNeeds } from './trend'
import { usualRangeBlockedReason } from './usual-range'
import { tileValueFormat, type ValueFormat } from './value-format'

const MAX_GOALS = 5
const GOAL_LABEL_MAX = 40
// More than any number needs. On Insights each key goes to the address, and Safari takes only 100 in ten seconds.
const GOAL_VALUE_MAX = 20
const WEEK_SECONDS = 604_800

type AnalysisProps = {
  viz: VisualizationOptions | undefined
  view: ViewMode
  granularity: Granularity
  // How many whole buckets the chart has, where that is known: a trend line needs a few. Of a funnel over time, how many
  // are final.
  buckets?: number
  // How long such a funnel gives everybody to convert, in seconds, where nobody picked it.
  autoLimit?: number
  // As a tile has it, with its formulas and whether it asks for the usual range.
  spec: InsightQuerySpec | undefined
  onChange: (next: Partial<VisualizationOptions>) => void
  // Apart from the rest, as the server works the range out: it is part of the query.
  onUsualRange: (on: boolean) => void
}

// Why a chart can't have a trend line, and what one needs.
const trendRules = ({
  viz,
  granularity,
  buckets,
  autoLimit,
  spec,
}: Omit<AnalysisProps, 'view' | 'onChange' | 'onUsualRange'>) => {
  if (!spec?.includePoints) {
    const { runningTotal } = tileAnalysis(viz, spec)
    return { blocked: trendBlockedReason({ granularity, runningTotal, buckets }), needs: trendNeeds(granularity) }
  }
  // Dates that are long enough for a trend get a week.
  const limitMs = (durationSeconds(spec.conversionWindow) ?? autoLimit ?? WEEK_SECONDS) * 1000
  return {
    blocked:
      spec.breakdowns.length > 0 ? t`Needs no breakdown` : rateTrendBlocked({ granularity, limitMs, final: buckets }),
    needs: rateTrendNeeds(granularity, limitMs),
  }
}

export function AnalysisControls({ onChange, onUsualRange, ...props }: AnalysisProps) {
  const { viz, view, granularity, buckets, spec } = props
  const id = useId()
  const { rolling, runningTotal, percentStack, trendLine, goals } = tileAnalysis(viz, spec)
  const usualBlocked = usualRangeBlockedReason({ spec, view, granularity, rolling, runningTotal })
  const takes = VIEW_ANALYSIS[view]
  // The rates of a funnel over time have no average or total of their own, but with few people a band of their own.
  const isRate = spec?.includePoints === true
  const shares = !isRate && takes.percentStack && percentStack
  const trend = trendRules(props)
  const trendBlocked = trend.blocked
  // A dashboard's editor can't tell how many days the tile will have, so it says what they have to be.
  const trendHint = trendBlocked ?? (trendLine && buckets === undefined ? trend.needs : null)
  let goalFormat = shares ? SHARE_FORMAT : sessionFormat(spec, tileValueFormat(viz))
  if (isRate) goalFormat = RATE_FORMAT
  const add = useRef<HTMLButtonElement>(null)
  const remove = (index: number) => {
    onChange({ goalLines: goals.filter((_, i) => i !== index) })
    // The pressed button can go with its row, and Add is off until a full list has room.
    setTimeout(() => add.current?.focus(), 0)
  }

  return (
    <div className="space-y-3">
      {isRate ? null : (
        <div role="group" aria-label={t`Rolling average or running total`} className="flex flex-wrap gap-1.5">
          <Choice
            label={t`None`}
            selected={!rolling && !runningTotal}
            onSelect={() => onChange({ rollingWindow: undefined, runningTotal: undefined })}
          />
          {rollingWindows(granularity, rolling).map(window => (
            <Choice
              key={window}
              label={rollingLabel(window, granularity)}
              selected={rolling === window}
              onSelect={() => onChange({ rollingWindow: window, runningTotal: undefined })}
            />
          ))}
          <Choice
            label={t`Running total`}
            selected={runningTotal}
            blockedReason={runningTotalBlockedReason(spec)}
            onSelect={() => onChange({ rollingWindow: undefined, runningTotal: true })}
          />
        </div>
      )}

      {takes.percentStack && !isRate ? (
        <div className="flex items-center gap-2 text-xs">
          <Checkbox
            id={`${id}-percent`}
            checked={percentStack}
            onCheckedChange={checked => onChange({ percentStack: checked === true })}
          />
          <label htmlFor={`${id}-percent`}>
            <Trans>Percent stack</Trans>
          </label>
        </div>
      ) : null}

      {takes.trendLine ? (
        <div className="flex items-center gap-2 text-xs">
          <Checkbox
            id={`${id}-trend`}
            aria-describedby={trendHint ? `${id}-trend-hint` : undefined}
            disabled={trendBlocked !== null}
            checked={trendLine && !trendBlocked}
            onCheckedChange={checked => onChange({ trendLine: checked === true })}
          />
          <label htmlFor={`${id}-trend`} className={cn('shrink-0', trendBlocked && 'text-muted-foreground')}>
            <Trans>Trend line</Trans>
          </label>
          {trendHint ? (
            <span id={`${id}-trend-hint`} className="text-muted-foreground">
              {trendHint}
            </span>
          ) : null}
        </div>
      ) : null}

      {isRate ? null : (
        <div className="flex items-center gap-2 text-xs">
          <Checkbox
            id={`${id}-usual`}
            aria-describedby={usualBlocked ? `${id}-usual-hint` : undefined}
            disabled={usualBlocked !== null}
            checked={!!spec?.includeUsualRange && !usualBlocked}
            onCheckedChange={checked => onUsualRange(checked === true)}
          />
          <label htmlFor={`${id}-usual`} className={cn('shrink-0', usualBlocked && 'text-muted-foreground')}>
            <Trans>Usual range</Trans>
          </label>
          {usualBlocked ? (
            <span id={`${id}-usual-hint`} className="text-muted-foreground">
              {usualBlocked}
            </span>
          ) : null}
        </div>
      )}

      {takes.goals ? (
        <div className="space-y-2">
          {goals.map((goal, index) => (
            <GoalRow
              key={index}
              goal={goal}
              format={goalFormat}
              onChange={next => onChange({ goalLines: goals.map((each, i) => (i === index ? next : each)) })}
              onRemove={() => remove(index)}
            />
          ))}
          {shares && goals.some(goal => Math.abs(goal.value) > 1) ? (
            <p className="text-muted-foreground text-xs">
              <Trans>Targets past 100% aren't drawn.</Trans>
            </p>
          ) : null}
          <Button
            ref={add}
            size="sm"
            variant="ghost"
            className="-ml-2"
            disabled={goals.length >= MAX_GOALS}
            onClick={() => onChange({ goalLines: [...goals, create(GoalLineSchema, { value: 0 })] })}
          >
            <Plus className="size-3.5" />
            <Trans>Add target line</Trans>
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function GoalRow({
  goal,
  format,
  onChange,
  onRemove,
}: {
  goal: GoalLine
  format: ValueFormat | undefined
  onChange: (goal: GoalLine) => void
  onRemove: () => void
}) {
  const patch = (next: Partial<Goal>) =>
    onChange(create(GoalLineSchema, { value: goal.value, label: goal.label, ...next }))
  // What is typed stays put until the field is left: an empty one is on its way to a number.
  const [draft, setDraft] = useState<string>()
  const unit = goalUnit(format)

  return (
    <div className="flex items-center gap-1.5">
      <Input
        aria-label={unit ? t`Target in ${unit}` : t`Target`}
        maxLength={GOAL_VALUE_MAX}
        className="h-7 w-20 shrink-0 px-2 text-xs md:text-xs"
        value={draft ?? typedGoal(goal.value, format)}
        onFocus={event => event.target.select()}
        onChange={event => {
          setDraft(event.target.value)
          const value = parseGoal(event.target.value, format)
          if (Number.isFinite(value)) patch({ value })
        }}
        onBlur={() => setDraft(undefined)}
      />
      {unit ? <span className="text-muted-foreground text-xs">{unit}</span> : null}
      <Input
        aria-label={t`Target label`}
        placeholder={t`Label`}
        maxLength={GOAL_LABEL_MAX}
        className="h-7 px-2 text-xs md:text-xs"
        value={goal.label}
        onChange={event => patch({ label: event.target.value })}
      />
      <Button size="icon-xs" variant="ghost" onClick={onRemove} aria-label={t`Remove target line`}>
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}

// The Insights page's toolbar has no column for the controls, so there they open from a chip.
export function AnalysisMenu(props: AnalysisProps) {
  const { viz, view, granularity, spec } = props
  const analysis = tileAnalysis(viz, spec)
  const takes = VIEW_ANALYSIS[view]
  const drawsTrend = takes.trendLine && analysis.trendLine && !trendRules(props).blocked
  const drawsUsual = spec?.includeUsualRange && !usualRangeBlockedReason({ ...analysis, spec, view, granularity })
  const on = [
    analysisLabel(analysis, granularity),
    takes.percentStack && analysis.percentStack && !spec?.includePoints && t`Percent stack`,
    drawsTrend && t`Trend line`,
    drawsUsual && t`Usual range`,
    takes.goals && analysis.goals.length > 0 && t`Target lines`,
  ].filter(Boolean)

  return (
    <Popover>
      <PopoverTrigger className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs transition-colors hover:bg-muted/40">
        <span className="flex h-full items-center gap-1 bg-muted/50 px-2 text-muted-foreground">
          <ChartSpline className="size-3" />
          <Trans>analysis</Trans>
        </span>
        <span className="flex h-full items-center px-2">
          {on.length > 1 ? plural(on.length, { other: '# on' }) : (on[0] ?? t`None`)}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t`Analysis`}
        // In dark, --input is the popover's own color, and the fields would have no edge.
        className="w-80 [--input:var(--border)]"
      >
        <AnalysisControls {...props} />
      </PopoverContent>
    </Popover>
  )
}
