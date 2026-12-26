import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ChevronRight, Flag } from 'lucide-react'
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { useCan } from '@/auth/can'
import ProjectLink from '@/components/project-link'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { getSeriesColor } from '@/lib/event-colors'
import { i18n } from '@/lib/language'
import { isSelectedIn } from '@/lib/selection'
import { cn } from '@/lib/utils'
import { goalsAtom, MAX_GOALS } from '../goals/goals.atoms'
import { WhatPeopleDo } from './event-name'
import { runOf, type TestRun, testIdeaAtom, testRunsAtom } from './ideas.atoms'
import { OpenedIdea } from './opened-idea'
import { ReplaceGoal, SetAsGoal } from './set-as-goal'
import { OBSTACLE_LABELS, sharesOf, VERDICT_LABELS, waitingLine } from './verdicts'

const FAINT = 'text-xs text-muted-foreground'

type Obstacle = keyof typeof OBSTACLE_LABELS

// What pug found, or how far it is. Each text is all that its element holds, or a page translator would keep the one
// before it.
const Standing = ({
  idea,
  obstacle,
  run,
  nightly,
  now,
}: {
  idea: Idea
  obstacle?: Obstacle
  run?: TestRun
  nightly: boolean
  now: Date
}) => {
  const { test } = idea
  if (!test) {
    if (run === 'running') {
      return (
        <>
          <span className="animate-pulse text-muted-foreground motion-reduce:animate-none">{t`Testing`}</span>
          <span className={cn('block text-pretty', FAINT)}>{t`This can take up to a minute.`}</span>
        </>
      )
    }
    return (
      <>
        <span className="text-muted-foreground">{run ? t`Couldn't be tested` : t`Not tested yet`}</span>
        {nightly && (
          <span className={cn('block text-pretty', FAINT)}>
            {run ? t`Pug tries again tonight.` : t`Pug does it tonight.`}
          </span>
        )}
      </>
    )
  }

  // It isn't for too few people. What keeps all ideas from an answer is said once above them.
  if (obstacle) return <span className="text-muted-foreground">{i18n._(OBSTACLE_LABELS[obstacle])}</span>

  const label = VERDICT_LABELS[test.verdict]
  return (
    <>
      {label && (
        <span className={test.verdict === Verdict.HOLDS_UP ? 'text-positive' : 'text-muted-foreground'}>
          {i18n._(label)}
        </span>
      )}
      {test.verdict === Verdict.NEEDS_MORE_PEOPLE && (
        <span className={cn('block text-pretty', FAINT)}>{waitingLine(idea, now)}</span>
      )}
    </>
  )
}

const IsGoal = ({ goalId, ref }: { goalId: string; ref: RefObject<HTMLAnchorElement | null> }) => (
  <ProjectLink
    ref={ref}
    href={`/goals?open=${goalId}`}
    className={cn(
      FAINT,
      'inline-flex h-7 items-center gap-1.5 rounded-sm whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
    )}
  >
    <Flag className="size-3.5" />
    <Trans>Is a goal</Trans>
  </ProjectLink>
)

// A body of its own for each idea, since it opens in place.
export const IdeaRow = ({
  idea,
  goalId,
  result,
  format,
  hasShares,
  obstacle,
  open,
  onToggle,
  nightly,
  now,
  onDeleted,
}: {
  idea: Idea
  // The goal with its event, if it is one already.
  goalId?: string
  // The name of what visits reach, or nothing where people come back.
  result?: ReactNode
  format: (share: number) => string
  // Whether any row of its section has shares, or the columns for them would only be empty.
  hasShares: boolean
  // Why its last test has no answer, where it isn't for too few people.
  obstacle?: Obstacle
  open: boolean
  onToggle: () => void
  nightly: boolean
  now: Date
  // Called with the row beside it, for the focus to go on from.
  onDeleted: (beside: Element | null) => void
}) => {
  const { displayName, event, test } = idea
  const can = useCan()
  const run = runOf(idea, useAtomValue(testRunsAtom))
  const testIdea = useSetAtom(testIdeaAtom)
  const goalCount = useAtomValue(goalsAtom)?.goals?.length ?? 0
  const row = useRef<HTMLTableSectionElement>(null)
  const name = useRef<HTMLButtonElement>(null)
  const goalLink = useRef<HTMLAnchorElement>(null)
  const [replacing, setReplacing] = useState(false)
  const [wasSet, setWasSet] = useState(false)

  // The button that was pressed is gone by then.
  useEffect(() => {
    if (!wasSet) return
    goalLink.current?.focus()
    setWasSet(false)
  }, [wasSet])

  if (!event) return null

  // A press anywhere in the row opens and closes it, as one on its name does, which ends up here. One on another button
  // or a link doesn't, nor one that selected some of the row's text.
  const toggle = ({ currentTarget, target }: MouseEvent<HTMLElement>) => {
    const control = (target as Element).closest('a,button')
    if (control ? control !== name.current : isSelectedIn(currentTarget)) return
    onToggle()
  }

  const { now: shares } = sharesOf(idea)
  const did = shares && format(shares.did)
  const others = shares && format(shares.others)
  const canSet = !goalId && test?.verdict === Verdict.HOLDS_UP && can('create', 'goal')
  const canTest = !test && run !== 'running' && can('update', 'idea')
  const asksWhich = canSet && replacing && goalCount >= MAX_GOALS
  const hasAction = !!goalId || canSet || canTest

  let action: ReactNode = null
  // An idea can be about a goal from the start, and has to be tested all the same.
  if (canTest) {
    action = (
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          // The button goes while the test runs, and would take the focus with it.
          name.current?.focus()
          void testIdea(idea)
        }}
        className="print:hidden"
      >
        {run ? <Trans context="where there is little room">Try again</Trans> : <Trans>Test now</Trans>}
      </Button>
    )
  } else if (goalId) action = <IsGoal ref={goalLink} goalId={goalId} />
  else if (canSet) {
    action = (
      <SetAsGoal
        idea={idea}
        replacing={asksWhich}
        onReplace={() => setReplacing(was => !was)}
        onSet={() => setWasSet(true)}
      />
    )
  }

  return (
    <tbody
      ref={row}
      data-idea={idea.id}
      className={cn(
        'border-b border-border/50 transition-colors hover:bg-muted/40 @max-2xl:block @max-2xl:py-3',
        open && 'bg-muted/40',
      )}
    >
      <tr
        onClick={toggle}
        className="cursor-pointer align-top @max-2xl:grid @max-2xl:grid-cols-[minmax(0,1fr)_auto] @max-2xl:gap-x-3"
      >
        <td className="py-2.5 pr-4 @max-2xl:p-0">
          <button
            ref={name}
            type="button"
            aria-expanded={open}
            className="flex max-w-full cursor-pointer items-start gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="flex h-5 shrink-0 items-center gap-2">
              <ChevronRight
                className={cn('size-3.5 text-faint transition-transform print:hidden', open && 'rotate-90')}
              />
              <span className="size-1.5 rounded-full" style={{ backgroundColor: getSeriesColor(event.kind).dot }} />
            </span>
            <span className="min-w-0 wrap-anywhere">
              {displayName && (
                <span translate="no">
                  <TwemojiText>{displayName}</TwemojiText>
                </span>
              )}
              <span className={cn(displayName && ['block', FAINT])}>
                <WhatPeopleDo event={event} />
              </span>
            </span>
          </button>
        </td>
        {hasShares && (
          <>
            <td className="py-2.5 text-right tabular-nums @max-2xl:hidden">{did}</td>
            <td className="py-2.5 text-right text-muted-foreground tabular-nums @max-2xl:hidden">{others}</td>
          </>
        )}
        <td
          colSpan={(hasShares ? 1 : 3) + (hasAction ? 0 : 1)}
          className={cn(
            'py-2.5 @max-2xl:order-last @max-2xl:col-span-2 @max-2xl:mt-1 @max-2xl:py-0 @max-2xl:pl-9',
            hasShares && 'pl-10',
          )}
        >
          <div role="status">
            <Standing idea={idea} obstacle={obstacle} run={run} nightly={nightly} now={now} />
          </div>
          {did && others && (
            <p className={cn('mt-0.5 @2xl:hidden', FAINT)}>{t`${did}, against ${others} of others like them`}</p>
          )}
        </td>
        {hasAction && (
          <td className="py-1.5 @max-2xl:-my-1 @max-2xl:py-0">
            <div className="flex justify-end">{action}</div>
          </td>
        )}
      </tr>
      {asksWhich && (
        <tr className="@max-2xl:block">
          <td colSpan={5} className="pb-2.5 @max-2xl:block @max-2xl:pt-2 @max-2xl:pl-9">
            <div className="flex @2xl:justify-end">
              <ReplaceGoal idea={idea} onSet={() => setWasSet(true)} />
            </div>
          </td>
        </tr>
      )}
      {open && (
        <tr className="@max-2xl:block">
          <td colSpan={5} className="pb-4 @max-2xl:block @max-2xl:pt-3 @max-2xl:pb-1 @max-2xl:pl-9">
            <OpenedIdea
              idea={idea}
              run={run}
              result={result}
              format={format}
              besideShares={hasShares}
              wasEarly={obstacle === 'early'}
              nightly={nightly}
              now={now}
              onDeleted={() =>
                onDeleted(row.current?.nextElementSibling ?? row.current?.previousElementSibling ?? null)
              }
            />
          </td>
        </tr>
      )}
    </tbody>
  )
}
