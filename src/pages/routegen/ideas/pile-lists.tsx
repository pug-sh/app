import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ReactNode, type Ref, useId, useState } from 'react'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { cn } from '@/lib/utils'
import type { Aim } from './aims'
import { type pilesOf, type Reason, shortListOf, type Thing } from './piles'
import { AimName, ThingName } from './thing-name'

const NAME = cn(
  'min-w-0 cursor-pointer rounded-sm text-left wrap-anywhere underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 aria-[current=true]:font-medium',
)
const LINK = cn(
  'cursor-pointer rounded-sm text-sm text-link underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50',
)
const NOTE = cn('text-xs text-muted-foreground text-pretty')

// Three things at most are worth trying at once, whatever else there is.
const MOST_TO_TRY = 3
const MOST_NAMES = 5

const REASONS: Reason[] = ['same', 'less', 'usual', 'needed']

// Why some things aren't worth pushing, over their names. What a goal needs says so, or somebody would take the cart away.
const Why = ({ reason, goal }: { reason: Reason; goal?: ReactNode }) => {
  switch (reason) {
    case 'same':
      return goal ? (
        <Trans>Visitors who do these don't reach “{goal}” more often than similar visitors.</Trans>
      ) : (
        <Trans>People who do these don't come back more often than similar people.</Trans>
      )
    case 'less':
      return goal ? (
        <Trans>Visitors who do these reach “{goal}” less often.</Trans>
      ) : (
        <Trans>People who do these come back less often.</Trans>
      )
    case 'usual':
      return goal ? <Trans>Most visitors do these anyway.</Trans> : <Trans>Most new visitors do these anyway.</Trans>
    case 'needed':
      return goal ? (
        <Trans>Keep these, they help with something else. They just don't lead to “{goal}”.</Trans>
      ) : (
        <Trans>Keep these, your goals need them. They just don't bring people back.</Trans>
      )
  }
}

const Names = ({
  things,
  large,
  onShow,
}: {
  things: Thing<Goal>[]
  large?: Thing<Goal>
  onShow: (id: string) => void
}) => (
  <ul className="mt-2 space-y-1.5 text-sm">
    {things.map(thing => (
      <li key={thing.idea.id} className="flex">
        <button
          type="button"
          aria-current={thing === large || undefined}
          onClick={() => onShow(thing.idea.id)}
          className={NAME}
        >
          <ThingName idea={thing.idea} goal={thing.goal} />
        </button>
      </li>
    ))}
  </ul>
)

const List = ({
  title,
  things,
  most,
  large,
  why,
  onShow,
}: {
  title: ReactNode
  things: Thing<Goal>[]
  most: number
  // What stands large on the page. It keeps its place in here.
  large?: Thing<Goal>
  why?: (reason: Reason) => ReactNode
  onShow: (id: string) => void
}) => {
  const titleId = useId()
  const [isOpen, setIsOpen] = useState(false)
  if (things.length === 0) return null

  const short = isOpen ? undefined : shortListOf(things, { most, large })
  const more = short?.more ?? 0
  const parts = REASONS.map(reason => ({ reason, those: things.filter(thing => thing.reason === reason) }))
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
        {title}
      </h3>
      {!short && why ? (
        <div className="space-y-6">
          {parts.map(
            ({ reason, those }) =>
              those.length > 0 && (
                <div key={reason} className="first:mt-2">
                  <p className={NOTE}>{why(reason)}</p>
                  <Names things={those} large={large} onShow={onShow} />
                </div>
              ),
          )}
        </div>
      ) : (
        <Names things={short?.names ?? things} large={large} onShow={onShow} />
      )}
      {(isOpen || more > 0) && (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(was => !was)}
          className={cn(LINK, 'mt-1.5 print:hidden')}
        >
          {isOpen ? t`Show fewer` : t`${more} more`}
        </button>
      )}
      {short && why && <p className={cn(NOTE, 'mt-2')}>{why('same')}</p>}
    </section>
  )
}

/** What else was tested for the same, as names beside the one that stands large. */
export const PileLists = ({
  piles: { worth, notWorth, open },
  aim,
  large,
  onShow,
  onWrite,
  writeButton,
}: {
  piles: ReturnType<typeof pilesOf<Goal>>
  aim: Aim<Goal>
  large?: Thing<Goal>
  onShow: (id: string) => void
  // Left out for who may not write one, and while somebody does.
  onWrite?: () => void
  writeButton: Ref<HTMLButtonElement>
}) => {
  const goal = aim.event && <AimName event={aim.event} goal={aim.goal} />
  const others = worth.filter(thing => thing !== large)
  const isAlso = others.length < worth.length
  if (others.length + notWorth.length + open.length === 0 && !onWrite) return null

  return (
    <div className="space-y-8 border-l border-border pl-8 max-md:border-t max-md:border-l-0 max-md:pt-8 max-md:pl-0">
      <List
        title={isAlso ? <Trans>Also worth trying</Trans> : <Trans>Worth trying</Trans>}
        things={others}
        most={isAlso ? MOST_TO_TRY - 1 : MOST_TO_TRY}
        onShow={onShow}
      />
      <List
        title={<Trans>Not worth pushing</Trans>}
        things={notWorth}
        most={MOST_NAMES}
        large={large}
        why={reason => <Why reason={reason} goal={goal} />}
        onShow={onShow}
      />
      <List title={<Trans>Can't say yet</Trans>} things={open} most={MOST_NAMES} large={large} onShow={onShow} />
      {onWrite && (
        <div className="text-sm print:hidden">
          <p className="text-muted-foreground">
            <Trans>Have an idea of your own?</Trans>
          </p>
          <button ref={writeButton} type="button" onClick={onWrite} className={LINK}>
            <Trans>Let Pug test it</Trans>
          </button>
        </div>
      )}
    </div>
  )
}
