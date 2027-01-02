import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Flag } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Idea, MonthComparison, Try } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { Can, useCan } from '@/auth/can'
import BusyLabel from '@/components/busy-label'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useTakeBack } from '@/hooks/use-take-back'
import { isComposing } from '@/lib/composing'
import { capitalized, dateFormat, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { cleanName, cutName } from '../goals/goal-event'
import { goalsAtom, MAX_GOALS } from '../goals/goals.atoms'
import { type Aim, triedFor } from './aims'
import { IdeaLinks } from './idea-links'
import { deleteIdeaAtom, renameIdeaAtom, type TestRun, testIdeaAtom } from './ideas.atoms'
import { HowFew, MissedNights, missesNights } from './no-answer'
import { Sentences, SinceTried } from './sentences'
import { ReplaceGoal, SetAsGoal } from './set-as-goal'
import { shareFormat } from './shares'
import { RawEvent, ResultName } from './thing-name'
import { Counted, EarlierTries } from './trying'
import { useIsHere } from './use-is-here'
import { allSharesOf, DAY_MS, isEarly, monthsOf, sharesOf } from './verdicts'

const QUIET = 'font-normal text-muted-foreground'
const HEAD = cn('pb-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider')

const monthName = (month: string, now: Date) => {
  const first = new Date(`${month}-01T00:00:00Z`)
  const isThisYear = first.getUTCFullYear() === now.getUTCFullYear()
  const format = dateFormat({
    timeZone: 'UTC',
    // The long month of Chinese is in digits beside a year, and in words without one.
    month: i18n.locale === 'zh' ? 'short' : 'long',
    ...(!isThisYear && { year: 'numeric' }),
  })
  return capitalized(format.format(first))
}

const Months = ({
  months,
  format,
  now,
}: {
  months: MonthComparison[]
  format: (share: number) => string
  now: Date
}) => (
  <table aria-label={t`Month by month`} className="tabular-nums">
    <thead>
      <tr className="text-left">
        <th className={cn(HEAD, 'pr-8')}>
          <Trans context="over dates">Month</Trans>
        </th>
        <th className={cn(HEAD, 'pr-8 text-right')}>
          <Trans context="those who did it, over a column">Did it</Trans>
        </th>
        <th className={cn(HEAD, 'text-right')}>
          <Trans>Others like them</Trans>
        </th>
      </tr>
    </thead>
    <tbody>
      {months.map(({ month, reachedShare, othersReachedShare }) => (
        <tr key={month}>
          <th scope="row" className="py-0.5 pr-8 text-left font-normal text-muted-foreground">
            {monthName(month, now)}
          </th>
          <td className="py-0.5 pr-8 text-right">{format(reachedShare)}</td>
          <td className="py-0.5 text-right text-muted-foreground">{format(othersReachedShare)}</td>
        </tr>
      ))}
    </tbody>
  </table>
)

// How many get there whatever they do, or nobody could tell whether those shares are high.
const Everybody = ({
  idea: { test },
  share,
  result,
}: {
  idea: Idea
  // Of all who came. None before they are enough to speak of one.
  share?: string
  result?: ReactNode
}) => {
  if (test && isEarly(test)) return test.arrivalCount > 0n && <HowFew test={test} name={result} />
  if (!share) return null
  return result ? (
    <Trans>
      Of all visits, {share} reach {result}.
    </Trans>
  ) : (
    <Trans>Of all new people, {share} come back in their second week.</Trans>
  )
}

// Among so many things, one can look good by chance alone.
const triedWith = (others: number) =>
  others > 0
    ? plural(others, {
        one: 'Pug tried this by itself, along with # other thing.',
        other: 'Pug tried this by itself, along with # other things.',
      })
    : t`Pug tried this by itself.`

const Rename = ({ idea, onClose }: { idea: Idea; onClose: () => void }) => {
  const rename = useSetAtom(renameIdeaAtom)
  const [name, setName] = useState(idea.displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const save = async () => {
    if (saving) return
    const displayName = cleanName(name)
    if (displayName === idea.displayName) {
      onClose()
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      await rename(idea, displayName)
      onClose()
    } catch (err) {
      setSaving(false)
      const failed = t`Couldn't rename the idea`
      // An idea that is gone takes its place on the page away, and an error in it as well.
      if (errorReason(err) === 'IDEA_NOT_FOUND') toastRPCError(err, failed)
      else setError(rpcErrorMessage(err, failed))
    }
  }

  return (
    <form
      noValidate
      aria-label={t`Rename the idea`}
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        // An input method has an Escape of its own, which only drops what it was composing.
        if (e.key === 'Escape' && !saving && !isComposing(e)) onClose()
      }}
      className="space-y-2"
    >
      <div className="flex items-center gap-2">
        <Input
          aria-label={t`Name`}
          placeholder={t`Give it a name`}
          value={name}
          // Cutting what is still being composed would end the composing.
          onChange={e => setName((e.nativeEvent as InputEvent).isComposing ? e.target.value : cutName(e.target.value))}
          onCompositionEnd={e => setName(cutName(e.currentTarget.value))}
          autoFocus
          // Not disabled, which would take the focus away from a name that is refused.
          readOnly={saving}
          className="h-7 flex-1"
        />
        <Button type="submit" size="sm" disabled={saving} focusableWhenDisabled>
          <BusyLabel busy={saving}>
            <Trans>Save</Trans>
          </BusyLabel>
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
      <FieldError>{error}</FieldError>
    </form>
  )
}

const Delete = ({ idea, onDeleted }: { idea: Idea; onDeleted: () => void }) => {
  const remove = useSetAtom(deleteIdeaAtom)
  const [asked, setAsked] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const button = useTakeBack(asked, () => setAsked(false))
  const isHere = useIsHere()

  const press = async () => {
    if (!asked) {
      setAsked(true)
      return
    }
    setDeleting(true)
    try {
      await remove(idea)
      if (isHere()) onDeleted()
    } catch (err) {
      setDeleting(false)
      setAsked(false)
      toastRPCError(err, t`Couldn't delete the idea`)
    }
  }

  return (
    <Button
      ref={button}
      variant="ghost"
      size="sm"
      disabled={deleting}
      focusableWhenDisabled
      onClick={press}
      onBlur={() => setAsked(false)}
      onMouseLeave={() => setAsked(false)}
      className={asked ? 'text-negative hover:text-negative' : QUIET}
    >
      {/* Not a <Trans>, of which a page translator would keep the first one, and never show the question. */}
      <BusyLabel busy={deleting}>{asked ? t`Delete?` : t`Delete`}</BusyLabel>
    </Button>
  )
}

// How old a test gets where pug tests every night.
const FRESH_MS = 2 * DAY_MS

// A new test for an idea that has an answer: where pug doesn't test at night, and after one that failed.
const TestAgain = ({ idea, run, nightly, now }: { idea: Idea; run?: TestRun; nightly: boolean; now: Date }) => {
  const test = useSetAtom(testIdeaAtom)
  // It stays after a press, with the focus on it, though the test isn't old any more.
  const [pressed, setPressed] = useState(false)
  const tested = tsToDate(idea.test?.testTime)
  const isOld = !!tested && now.getTime() - tested.getTime() > FRESH_MS
  if (!tested || !(isOld || pressed || run)) return null
  const running = run === 'running'
  const failed = !!run && !running
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={running}
        focusableWhenDisabled
        onClick={() => {
          setPressed(true)
          void test(idea)
        }}
        className="print:hidden"
      >
        <BusyLabel busy={running}>{failed ? t`Try again` : t`Test again`}</BusyLabel>
      </Button>
      <p role="status" className="text-xs text-muted-foreground">
        {failed && (
          <span>
            <Trans>Couldn't be tested again.</Trans>
            {sentenceGap()}
            {nightly && <Trans>Pug tries again tonight.</Trans>}
          </span>
        )}
        {pressed && !run && (
          <span>
            <Trans>Tested just now.</Trans>
          </span>
        )}
      </p>
    </div>
  )
}

const IsGoal = ({ goalId, ref }: { goalId: string; ref: RefObject<HTMLAnchorElement | null> }) => (
  <ProjectLink
    ref={ref}
    href={`/goals?open=${goalId}`}
    className={cn(
      'mr-2.5 inline-flex h-7 items-center gap-1.5 rounded-sm text-xs whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
    )}
  >
    <Flag className="size-3.5" />
    <Trans>Is a goal</Trans>
  </ProjectLink>
)

const DETAILS = cn('mt-5 max-w-lg space-y-4 border-t border-border pt-5')
const LINE = cn('h-3 bg-muted-foreground/15')

/** Holds their place until everything is there, or the months would push down what stands below them. */
export const DetailsPlaceholder = () => (
  <div className={DETAILS}>
    <span className="sr-only">
      <Trans>Loading</Trans>
    </span>
    <Skeleton className={LINE} />
    <Skeleton className={cn(LINE, 'w-4/5')} />
    <Skeleton className={cn(LINE, 'w-2/3')} />
  </div>
)

/** Everything that pug knows about an idea, and what can be done with it. */
export const Details = ({
  idea,
  aim,
  goal,
  goalId,
  isFound,
  attempt,
  failure,
  canSet,
  run,
  isUntested,
  nightly,
  now,
  onDeleted,
}: {
  idea: Idea
  aim: Aim<Goal>
  // The goal that it is itself, and its id, which is known also where the goals couldn't be read.
  goal?: Goal
  goalId?: string
  // Whether pug tried it by itself. Nobody can rename, delete or test it then.
  isFound: boolean
  // The try that stands above with what came of it.
  attempt?: Try
  // Says that some of it couldn't be read.
  failure?: ReactNode
  // Whether it is worth having as a goal.
  canSet: boolean
  run?: TestRun
  // Whether its first test is still to come. That one is started above.
  isUntested: boolean
  nightly: boolean
  now: Date
  onDeleted: () => void
}) => {
  const { event, test } = idea
  const can = useCan()
  const goalCount = useAtomValue(goalsAtom)?.goals?.length ?? 0
  const [renaming, setRenaming] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [wasSet, setWasSet] = useState(false)
  const rename = useRef<HTMLButtonElement>(null)
  const goalLink = useRef<HTMLAnchorElement>(null)

  // The button that was pressed is gone by then.
  useEffect(() => {
    if (!wasSet) return
    goalLink.current?.focus()
    setWasSet(false)
  }, [wasSet])

  const closeRename = () => {
    flushSync(() => setRenaming(false))
    rename.current?.focus()
  }

  const months = monthsOf(idea)
  const result = aim.event && <ResultName event={aim.event} goal={aim.goal} />
  const isCounted = !!test && !!sharesOf(idea).now && !isEarly(test)
  const all = isCounted ? Number(test.reachedCount) / Number(test.arrivalCount) : undefined
  // One way of writing for every share, since they are there to be compared.
  const format = shareFormat(...allSharesOf(idea, attempt), ...(all === undefined ? [] : [all]))
  const offersGoal = !goalId && canSet && can('create', 'goal')
  // A new test moves nothing on that somebody is trying, and how old the last one is doesn't matter then.
  const offersTest = !isUntested && !isFound && (!attempt || !!attempt.endTime)

  return (
    <div className={cn(DETAILS, 'text-sm text-pretty')}>
      {failure}
      {/* Keyed by the test and by how shares are written, since a page translator keeps the numbers of before. */}
      <div key={`${test?.testTime?.seconds} ${format(0)}`} className="space-y-2.5 empty:hidden">
        {attempt && (
          <>
            <Counted attempt={attempt} isReturn={!aim.event} />
            <SinceTried idea={idea} attempt={attempt} format={format} result={result} />
          </>
        )}
        <Sentences idea={idea} attempt={attempt} result={result} format={format} now={now} />
        <p className="text-muted-foreground empty:hidden">
          <Everybody idea={idea} share={all === undefined ? undefined : format(all)} result={result} />
        </p>
        {isFound && <p className="text-muted-foreground">{triedWith(triedFor(aim) - 1)}</p>}
      </div>
      {months.length > 0 && <Months months={months} format={format} now={now} />}
      <EarlierTries tries={idea.tries.filter(({ id }) => id !== attempt?.id)} />
      {offersTest && (
        <Can action="update" resource="idea">
          <TestAgain idea={idea} run={run} nightly={nightly} now={now} />
        </Can>
      )}
      {offersTest && missesNights([idea], nightly, now) && (
        <p className="text-muted-foreground">
          <MissedNights />
        </p>
      )}
      {event && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="text-muted-foreground wrap-anywhere empty:hidden">
            <RawEvent idea={idea} goal={goal} />
          </span>
          <div className="contents print:hidden">
            <IdeaLinks event={event} idea={idea} />
          </div>
        </div>
      )}
      {renaming ? (
        <Rename idea={idea} onClose={closeRename} />
      ) : (
        <div className="space-y-2.5 empty:hidden print:hidden">
          <div className="flex flex-wrap items-center gap-1 empty:hidden">
            {goalId && <IsGoal ref={goalLink} goalId={goalId} />}
            {offersGoal && (
              <SetAsGoal
                idea={idea}
                replacing={replacing}
                onReplace={() => setReplacing(was => !was)}
                onSet={() => setWasSet(true)}
              />
            )}
            {!isFound && (
              <>
                <Can action="update" resource="idea">
                  <Button ref={rename} variant="ghost" size="sm" className={QUIET} onClick={() => setRenaming(true)}>
                    <Trans>Rename</Trans>
                  </Button>
                </Can>
                <Can action="delete" resource="idea">
                  <Delete idea={idea} onDeleted={onDeleted} />
                </Can>
              </>
            )}
          </div>
          {offersGoal && replacing && goalCount >= MAX_GOALS && (
            <ReplaceGoal idea={idea} onSet={() => setWasSet(true)} />
          )}
        </div>
      )}
    </div>
  )
}
