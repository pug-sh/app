import { t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { type ReactNode, type Ref, useEffect, useId, useState } from 'react'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import BusyLabel from '@/components/busy-label'
import LoadError from '@/components/load-error'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { type Aim, saidKey, triedFor } from './aims'
import { LARGE, NOTE, TEXT_BUTTON } from './look'
import { askForPeopleAtom, type People } from './people'
import { type NamedEvent, PersonPlaceholder, PersonRow } from './person-row'
import { AimName } from './thing-name'
import { lastResult } from './tries'
import { isTooEarly } from './verdicts'

// As many as the server sends at once.
const PLACES = [0, 1, 2, 3]

// Holds the room of a text that may not stand there in the end, with a grey block in its first line.
const Held = ({ block, children }: { block: string; children: ReactNode }) => (
  <span aria-hidden className="relative block">
    <span className="invisible">{children}</span>
    <Skeleton className={cn('absolute left-0 max-w-full bg-muted-foreground/15', block)} />
  </span>
)

// What nobody can say yet, which the large line goes on from.
const Lead = ({ aim, searching, name }: { aim: Aim<Goal>; searching: boolean; name?: ReactNode }) => {
  const { ideas, search } = aim
  if (ideas.length === 0 && !search) return <Trans>No ideas about this yet. To find one:</Trans>
  if (!isTooEarly(ideas)) {
    // What somebody tried before can have worked.
    const isElse = ideas.some(lastResult)
    if (!search || !searching) {
      return isElse ? (
        <Trans>Nothing else stands out yet. For a new idea:</Trans>
      ) : (
        <Trans>Nothing stands out yet. For a new idea:</Trans>
      )
    }
    const tried = triedFor(aim)
    return isElse ? (
      <Plural
        value={tried}
        one="Nothing else stands out yet. Pug tried # thing and keeps looking. For a new idea:"
        other="Nothing else stands out yet. Pug tried # things and keeps looking. For a new idea:"
      />
    ) : (
      <Plural
        value={tried}
        one="Nothing stands out yet. Pug tried # thing and keeps looking. For a new idea:"
        other="Nothing stands out yet. Pug tried # things and keeps looking. For a new idea:"
      />
    )
  }
  if (name) return <Trans>Too early to say what leads to “{name}”. Until then:</Trans>
  return <Trans>Too early to say what brings people back. Until then:</Trans>
}

/** Some who got there, with what they did before. It stands large where nobody can say yet what leads there. */
export const FewPeople = ({
  aim,
  searching,
  people,
  named,
  heading,
}: {
  aim: Aim<Goal>
  // Whether pug looks by itself.
  searching: boolean
  // Left out before anybody has asked for them.
  people?: People
  named: NamedEvent[]
  heading: Ref<HTMLHeadingElement>
}) => {
  const ask = useSetAtom(askForPeopleAtom)
  const titleId = useId()
  // The first of those that somebody asked for, or -1 before that. The button for them can be gone once they are there.
  const [focusAt, setFocusAt] = useState(-1)
  const isUnasked = !people
  useEffect(() => {
    if (isUnasked) void ask(aim)
  }, [isUnasked, ask, aim])

  const { journeys, next, isAsking = true, failed } = people ?? {}
  const isUnknown = !journeys && !failed
  const othersFailed = failed && !isAsking
  // It is gone too where nobody new came, and then the last one stands where it was.
  const focused = next ? focusAt : Math.min(focusAt, (journeys?.length ?? 0) - 1)
  const askAgain = () => {
    if (isAsking) return
    setFocusAt(journeys?.length ?? 0)
    void ask(aim, people)
  }

  const name = aim.event && <AimName event={aim.event} goal={aim.goal} />
  const lead = <Lead aim={aim} searching={searching} name={name} />
  const title = name ? (
    <Trans>Look at how people reached “{name}”</Trans>
  ) : (
    <Trans>Look at the first visit of people who came back</Trans>
  )

  return (
    <>
      <div key={saidKey(aim)} className="mb-1.5 text-sm text-muted-foreground">
        {isUnknown ? <Held block="top-1 h-3 w-64">{lead}</Held> : lead}
      </div>
      <h2 ref={heading} id={titleId} tabIndex={-1} className={LARGE}>
        {isUnknown ? (
          <>
            <span className="sr-only">
              <Trans>Loading</Trans>
            </span>
            <Held block="top-1 h-7 w-96">{title}</Held>
          </>
        ) : (
          title
        )}
      </h2>
      {isUnknown && (
        <div className="mt-6">
          {PLACES.map(place => (
            <PersonPlaceholder key={place} />
          ))}
        </div>
      )}
      {journeys && (
        <ul aria-labelledby={titleId} className="mt-6">
          {journeys.map((journey, index) => (
            <PersonRow key={journey.profile?.id} journey={journey} named={named} takesFocus={index === focused} />
          ))}
        </ul>
      )}
      {failed && !journeys && (
        <LoadError message={t`Couldn't load these people`} retry={askAgain} disabled={isAsking} className="mt-6" />
      )}
      {journeys && next && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 print:hidden">
          <button type="button" aria-disabled={isAsking} onClick={askAgain} className={TEXT_BUTTON}>
            <BusyLabel busy={isAsking}>{othersFailed ? t`Try again` : t`Show me others`}</BusyLabel>
          </button>
          <p role="status" className={NOTE}>
            {othersFailed && (
              <span>
                <Trans>Couldn't load more people.</Trans>
              </span>
            )}
          </p>
        </div>
      )}
    </>
  )
}
