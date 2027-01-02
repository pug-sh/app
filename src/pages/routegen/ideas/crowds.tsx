import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { Crowd } from './crowd'
import { pairOf } from './shares'
import type { Counts } from './tries'
import type { Shares } from './verdicts'

const Group = ({
  count,
  of,
  color,
  className,
  children,
}: {
  count: number
  of: number
  color: string
  className?: string
  children: ReactNode
}) => {
  const some = formatCount(count)
  const all = formatCount(of)
  return (
    <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-3">
      <p className={className}>
        {/* Smaller on a phone and for the longest ones, or two in Chinese would run into each other. */}
        <span
          className={cn(
            'block leading-8 break-keep',
            of > 10_000 ? 'text-[min(1.25rem,5cqi)]' : 'text-[min(1.5rem,6cqi)]',
          )}
        >
          {/* Not a <Trans>, of which a page translator would keep the numbers from the night before. */}
          {t({ message: `${some} of ${all}`, context: 'so many people of a round number of them' })}
        </span>{' '}
        <span className="block text-sm">{children}</span>
      </p>
      <Crowd count={count} of={of} color={color} />
    </div>
  )
}

const SIDE_BY_SIDE = cn(
  'mt-7 grid grid-cols-[repeat(2,minmax(0,--spacing(41.5)))] grid-rows-[auto_auto] gap-x-14 @max-[24rem]:gap-x-5',
)
const SECOND = cn('text-muted-foreground')

/** Those who do it beside others like them, both with whoever gets there in the same colour. */
export const GetThere = ({
  shares,
  differs,
  color,
  goal,
}: {
  shares: Shares
  // Whether pug says that one of them is ahead, so that they never read alike.
  differs: boolean
  color: string
  // The name of what visits reach, or nothing where people come back.
  goal?: ReactNode
}) => {
  const { did, others, of } = pairOf(shares.did, shares.others, differs)
  return (
    <div className={SIDE_BY_SIDE}>
      <Group count={did} of={of} color={color}>
        {goal ? <Trans>who do it reach “{goal}” that day</Trans> : <Trans>who do it come back</Trans>}
      </Group>
      <Group count={others} of={of} color={color} className={SECOND}>
        {goal ? <Trans>similar visitors who don't</Trans> : <Trans>similar people who don't</Trans>}
      </Group>
    </div>
  )
}

/** Those who do it since somebody began to try it, beside those who did before. */
export const DoIt = ({
  counts: { now, before, of },
  hasEnded,
  isReturn,
  color,
}: {
  counts: Counts
  hasEnded: boolean
  // Whether people are to come back, and not to reach something.
  isReturn: boolean
  color: string
}) => (
  <div className={SIDE_BY_SIDE}>
    {/* Keyed, or a page translator would keep "now" once it has ended. */}
    <Group key={String(hasEnded)} count={now} of={of} color={color}>
      {isReturn && (hasEnded ? <Trans>new visitors did it then</Trans> : <Trans>new visitors do it now</Trans>)}
      {!isReturn && (hasEnded ? <Trans>visitors did it then</Trans> : <Trans>visitors do it now</Trans>)}
    </Group>
    {before !== undefined && (
      <Group count={before} of={of} color={color} className={SECOND}>
        <Trans>did it before</Trans>
      </Group>
    )}
  </div>
)
