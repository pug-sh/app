import { t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { type ReactNode, type Ref, useId, useState } from 'react'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { cn } from '@/lib/utils'
import type { Aim } from './aims'
import { TEXT_BUTTON } from './look'
import { type pilesOf, type Reason, shortListOf, type Thing } from './piles'
import { AimName, ThingName } from './thing-name'

const NAME = cn(
  'min-w-0 cursor-pointer rounded-sm text-left wrap-anywhere underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 aria-[current=true]:font-medium',
)
const NOTE = cn('text-xs text-muted-foreground text-pretty')

// Three things at most are worth trying at once, whatever else there is.
const MOST_TO_TRY = 3
const MOST_NAMES = 5

const REASONS: Reason[] = ['same', 'less', 'usual', 'step', 'needed']

// Why so many things aren't worth pushing, beside their names. What a goal needs says so, or somebody would take the
// cart away.
const Why = ({ reason, count, goal }: { reason: Reason; count: number; goal?: ReactNode }) => {
  switch (reason) {
    case 'same':
      return goal ? (
        <Trans>
          Visitors who do <Plural value={count} one="this" other="these" /> don't reach “{goal}” more often than similar
          visitors.
        </Trans>
      ) : (
        <Trans>
          People who do <Plural value={count} one="this" other="these" /> don't come back more often than similar
          people.
        </Trans>
      )
    case 'less':
      return goal ? (
        <Trans>
          Visitors who do <Plural value={count} one="this" other="these" /> reach “{goal}” less often.
        </Trans>
      ) : (
        <Trans>
          People who do <Plural value={count} one="this" other="these" /> come back less often.
        </Trans>
      )
    case 'usual':
      return goal ? (
        <Trans>
          Most visitors do <Plural value={count} one="this" other="these" /> anyway.
        </Trans>
      ) : (
        <Trans>
          Most new visitors do <Plural value={count} one="this" other="these" /> anyway.
        </Trans>
      )
    // Never for people who come back.
    case 'step':
      return (
        <Plural
          value={count}
          one={<Trans>Keep this, it's a step on the way to “{goal}”. It just doesn't make the difference.</Trans>}
          other={<Trans>Keep these, they're steps on the way to “{goal}”. They just don't make the difference.</Trans>}
        />
      )
    case 'needed':
      return goal ? (
        <Plural
          value={count}
          one={<Trans>Keep this, it helps with something else. It just doesn't lead to “{goal}”.</Trans>}
          other={<Trans>Keep these, they help with something else. They just don't lead to “{goal}”.</Trans>}
        />
      ) : (
        <Plural
          value={count}
          one="Keep this, your goals need it. It just doesn't bring people back."
          other="Keep these, your goals need them. They just don't bring people back."
        />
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
  title: string
  things: Thing<Goal>[]
  most: number
  // What stands large on the page. It keeps its place in here.
  large?: Thing<Goal>
  why?: (reason: Reason, count: number) => ReactNode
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
                  {/* Keyed, since a page translator would keep "these" once only one is left. */}
                  <p key={those.length} className={NOTE}>
                    {why(reason, those.length)}
                  </p>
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
          className={cn(TEXT_BUTTON, 'mt-1.5 print:hidden')}
        >
          {isOpen ? t`Show fewer` : t`${more} more`}
        </button>
      )}
      {short && why && (
        <p key={short.names.length} className={cn(NOTE, 'mt-2')}>
          {why('same', short.names.length)}
        </p>
      )}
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
    <div className="space-y-8 border-l border-border pl-8 @max-[43rem]:border-t @max-[43rem]:border-l-0 @max-[43rem]:pt-8 @max-[43rem]:pl-0">
      <List
        title={isAlso ? t`Also worth trying` : t`Worth trying`}
        things={others}
        most={isAlso ? MOST_TO_TRY - 1 : MOST_TO_TRY}
        onShow={onShow}
      />
      <List
        title={t`Not worth pushing`}
        things={notWorth}
        most={MOST_NAMES}
        large={large}
        why={(reason, count) => <Why reason={reason} count={count} goal={goal} />}
        onShow={onShow}
      />
      <List title={t`Can't say yet`} things={open} most={MOST_NAMES} large={large} onShow={onShow} />
      {onWrite && (
        <div className="text-sm print:hidden">
          <p className="text-muted-foreground">
            <Trans>Have an idea of your own?</Trans>
          </p>
          <button ref={writeButton} type="button" onClick={onWrite} className={TEXT_BUTTON}>
            <Trans>Let Pug test it</Trans>
          </button>
        </div>
      )}
    </div>
  )
}
