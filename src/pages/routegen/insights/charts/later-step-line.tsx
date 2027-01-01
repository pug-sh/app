import { Trans } from '@lingui/react/macro'
import { sum } from 'd3-array'
import { SentName } from '@/components/sent-name'
import { compactNumber } from '@/lib/format'
import type { FunnelSeriesData } from './funnel-chart'

/** Of a funnel that a later step splits: how many got to that step, which is where its parts begin. */
export const LaterStepLine = ({ series }: { series: readonly FunnelSeriesData[] }) => {
  const never = series.find(({ neverGotTo }) => neverGotTo)
  const parts = series.filter(part => part !== never)
  const name = never?.neverGotTo ?? (parts[0]?.firstStep && parts[0].steps[0]?.label)
  if (!name) return null

  const reached = sum(parts, ({ steps }) => steps[0]?.count)
  const got = compactNumber(reached)
  const started = compactNumber(reached + (never?.steps[0]?.count ?? 0))
  return (
    // Keyed by the numbers, since a page translator keeps the ones before.
    <p key={`${got} ${started}`} className="text-xs text-muted-foreground">
      {reached > 0 ? (
        <Trans>
          {got} of {started} got to <SentName>{name}</SentName>. Each funnel starts there.
        </Trans>
      ) : (
        <Trans>
          Nobody got to <SentName>{name}</SentName>, so there are no parts to compare.
        </Trans>
      )}
    </p>
  )
}
