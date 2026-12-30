import { Trans } from '@lingui/react/macro'
import { TrendingUp, TriangleAlert } from 'lucide-react'
import { formatPercent, sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { HowToSendIt } from '../how-to-send-it'
import type { MissingId } from '../once-per'

// A long one breaks, or is cut to one line where the chart needs the room.
const Name = ({ children, short = false }: { children: string; short?: boolean }) => (
  <span
    translate="no"
    title={short ? children : undefined}
    className={cn(
      'font-mono text-foreground',
      // The full stop after it stays on its line.
      short ? 'inline-block max-w-[calc(100%-0.5rem)] truncate align-bottom' : 'wrap-anywhere',
    )}
  >
    {children}
  </span>
)

const WhyLow = ({
  property,
  missing,
  nameOf,
  short,
}: {
  property: string
  missing: MissingId
  nameOf: (step: number) => string
  short: boolean
}) => {
  const event = nameOf(missing.step)
  const number = missing.step + 1
  if (missing.case === 'never') {
    return (
      <Trans>
        Nobody gets to step {number} with the same <Name short={short}>{property}</Name>.
      </Trans>
    )
  }
  if (missing.case === 'some') {
    const share = formatPercent(missing.percent)
    return short ? (
      <Trans>
        {share} of <Name short>{event}</Name> events don't have it.
      </Trans>
    ) : (
      <Trans>
        {share} of <Name>{event}</Name> events don't have it and are left out.
      </Trans>
    )
  }
  return short ? (
    <Trans>
      No <Name short>{event}</Name> event has it.
    </Trans>
  ) : (
    <Trans>
      No <Name>{event}</Name> event has it in this period, so step {number} stays at 0.
    </Trans>
  )
}

/** Over a funnel that counts once per property: what its numbers are, and why they are low where events lack it. */
export const OncePerLine = ({
  property,
  missing,
  nameOf,
  short,
  saysHow,
}: {
  property: string
  missing: MissingId | undefined
  nameOf: (step: number) => string
  short: boolean
  /** Links to how the property is sent, for who can change that. */
  saysHow: boolean
}) => (
  <div className="flex shrink-0 gap-1.5 pb-2 text-xs text-muted-foreground">
    {missing && <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-caution" />}
    {/* Keyed by the warning, since a page translator keeps the numbers of the one before. */}
    <p key={JSON.stringify(missing)} className="min-w-0">
      <Trans>
        Each person counts once per <Name short={short}>{property}</Name>.
      </Trans>
      {missing && (
        <>
          {sentenceGap()}
          <span className="text-caution">
            <WhyLow property={property} missing={missing} nameOf={nameOf} short={short} />
          </span>
        </>
      )}
      {missing && missing.case !== 'never' && saysHow && (
        <>
          {sentenceGap()}
          <HowToSendIt />
        </>
      )}
    </p>
  </div>
)

/** In place of a funnel whose first step never has the property: nothing can begin without it. */
export const NoIdAtStart = ({ property, event, compact }: { property: string; event: string; compact: boolean }) => {
  const text = (
    <Trans>
      No <Name>{event}</Name> event has <Name>{property}</Name> in this period
    </Trans>
  )
  if (compact) {
    return (
      <div className="flex h-full min-h-32 items-center justify-center text-muted-foreground">
        <p className="text-center text-sm">{text}</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
      <TrendingUp className="mb-4 h-10 w-10 opacity-15" />
      <p className="text-sm">{text}</p>
      <p className="mt-1 text-xs">
        <HowToSendIt />
      </p>
    </div>
  )
}
