import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Lightbulb } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSearch } from 'wouter'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { useCan } from '@/auth/can'
import { Choice } from '@/components/choice'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { dropGivenEvent, readGivenEvent } from '@/lib/goal-link'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { ensureFilterSchemaAtom, projectEventsAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { startType } from '../goals/choice-pickers'
import { goalsAtom, loadGoalNamesAtom } from '../goals/goals.atoms'
import { sameEvent } from '../goals/same-event'
import { readShown, showInAddress } from './address'
import { type Aim, aimOf, aimsOf, choicesOf, linkedIn, startAim } from './aims'
import { AskForGoal } from './ask-for-goal'
import { IdeaForm } from './idea-form'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { isRecent, NoAnswer } from './no-answer'
import { OneThing } from './one-thing'
import { ideasPrefsAtom } from './picked.atoms'
import { PileLists } from './pile-lists'
import { pilesOf } from './piles'
import { useRecognized } from './recognized'
import { EventName } from './thing-name'
import { useIsHere } from './use-is-here'
import { isReturn } from './verdicts'

const BLOCK = 'max-w-full bg-muted-foreground/15'

// The choices, and a name in large between its two lines.
const Loading = () => (
  <div>
    <span className="sr-only">
      <Trans>Loading</Trans>
    </span>
    <Skeleton className={`mt-2 mb-11 h-3 w-80 ${BLOCK}`} />
    <Skeleton className={`h-3 w-64 ${BLOCK}`} />
    <Skeleton className={`mt-4 h-7 w-96 ${BLOCK}`} />
    <Skeleton className={`mt-5 h-3 w-40 ${BLOCK}`} />
  </div>
)

const NoIdeas = () => (
  <div className="flex flex-col items-center py-4 text-center text-sm text-muted-foreground">
    <Lightbulb className="mb-3 size-8 opacity-20" />
    <p>
      <Trans>No ideas yet.</Trans>
    </p>
  </div>
)

// What somebody wants more of, and what the ideas about it come to: one of them in large, and the others as names.
const Ideas = ({
  known,
  opening,
  recognizes,
  goals: read,
  given,
  canWrite,
  nightly,
  now,
}: {
  // What somebody can want more of, and which of it the page opens with.
  known: Aim<Goal>[]
  opening?: Aim<Goal>
  // Whether pug can tell who comes back, or null before that is known.
  recognizes: boolean | null
  // Left out where they couldn't be read.
  goals?: Goal[]
  // The event that a chart or a listed event led here with.
  given?: EventFilter
  canWrite: boolean
  nightly: boolean
  now: Date
}) => {
  const goals = read ?? []
  const questionId = useId()
  const setPrefs = useSetAtom(ideasPrefsAtom)
  const { ids, isOpen } = readShown(useSearch())
  // A new idea that somebody asked for, or that a link filled in.
  const [started, setStarted] = useState<{ event?: EventFilter } | null>(given ? { event: given } : null)
  const [picked, setPicked] = useState<{ event?: EventFilter }>()
  const heading = useRef<HTMLHeadingElement>(null)
  const writeButton = useRef<HTMLButtonElement>(null)
  const isHere = useIsHere()

  // By what there is as the page opens, or what comes in later would change it under someone's hands.
  const [start] = useState(opening?.key)

  // Names can stand below what is large, and a button that was pressed can be gone with it.
  const goToLarge = (change: () => void) => {
    flushSync(change)
    heading.current?.focus()
  }

  // What an idea is about can't be its own result.
  const isItself = ({ event, ideas }: Aim<Goal>) => !!event && sameEvent(event, given) && ideas.length === 0
  if (canWrite && !picked && known.every(isItself)) {
    return (
      <AskForGoal
        goals={goals}
        except={given}
        heading={heading}
        onAdded={event => {
          if (!isHere()) return
          setPrefs({ aim: aimOf(event, goals).key })
          goToLarge(() => setPicked({ event }))
        }}
      />
    )
  }

  // What is none of them is a choice as long as the form asks for it: an event that is no goal and has no idea.
  const extra = picked && aimOf(picked.event, goals)
  const aims = extra && !known.some(({ key }) => key === extra.key) ? [...known, extra] : known
  const linked = linkedIn(aims, ids)
  const choices = choicesOf(aims, canWrite)
  const aim = linked?.aim ?? choices.find(({ key }) => key === (extra?.key ?? start)) ?? choices[0]

  const piles = pilesOf(aim, aims)
  const things = [...piles.worth, ...piles.notWorth, ...piles.open]
  const large = things.find(({ idea }) => idea.id === linked?.id) ?? piles.worth.at(0)
  const isShownOpen = isOpen && !!linked
  const isWriting = canWrite && (!!started || things.length === 0)
  // What closing the form leads to. Where that has no ideas it would only open again.
  const behind = known.includes(aim) ? aim : (known.find(({ key }) => key === start) ?? known.at(0))

  const choose = (event?: EventFilter) => {
    trackFeature({ featureId: 'ideas.choose', featureName: 'Choose what to get more of' })
    const { key } = aimOf(event, goals)
    if (known.some(each => each.key === key)) setPrefs({ aim: key })
    setPicked({ event })
    showInAddress()
  }

  const show = (id: string) => {
    trackFeature({ featureId: 'ideas.show', featureName: 'Show an idea' })
    goToLarge(() => {
      setStarted(null)
      showInAddress(id, isShownOpen)
    })
  }

  const closeForm = () => {
    flushSync(() => {
      setStarted(null)
      if (behind !== aim) setPicked(undefined)
    })
    writeButton.current?.focus()
  }

  // It can also be one that the project had already.
  const goToWritten = (idea?: Idea) => {
    setPrefs({ aim: aim.key })
    goToLarge(() => {
      setStarted(null)
      setPicked({ event: aim.event })
      showInAddress(idea?.id)
    })
  }

  let place: ReactNode
  if (isWriting) {
    place = (
      <IdeaForm
        start={started?.event}
        autoFocus={!!started}
        aim={aim}
        goals={goals}
        canComeBack={aims.some(({ event }) => !event)}
        heading={heading}
        onChoose={event => {
          // Or the form would go for another one that has ideas.
          setStarted(was => was ?? {})
          choose(event)
        }}
        onClose={started && behind?.ideas.length ? closeForm : undefined}
        onWritten={goToWritten}
      />
    )
  } else if (large) {
    place = (
      <OneThing
        key={large.idea.id}
        thing={large}
        aim={aim}
        isFirst={large === piles.worth[0]}
        // By its event, since a goal keeps its id when another event takes its place.
        goalId={read ? large.goal?.id : large.idea.goalId}
        isOpen={isShownOpen}
        onToggle={() => {
          if (!isShownOpen) trackFeature({ featureId: 'ideas.how', featureName: 'See how Pug knows' })
          showInAddress(large.idea.id, !isShownOpen)
        }}
        nightly={nightly}
        now={now}
        heading={heading}
        onDeleted={() =>
          goToLarge(() => {
            setPicked({ event: aim.event })
            showInAddress()
          })
        }
      />
    )
  } else if (things.length > 0) {
    place = <NoAnswer aim={aim} nightly={nightly} now={now} heading={heading} />
  }

  return (
    <>
      <div className="mb-9 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id={questionId} className="text-sm text-muted-foreground">
          <Trans>What do you want more of?</Trans>
        </span>
        <div role="group" aria-labelledby={questionId} className="flex flex-wrap gap-1.5">
          {choices.map(each => {
            const name = each.event ? (
              <EventName event={each.event} goal={each.goal} />
            ) : (
              <Trans>People coming back</Trans>
            )
            // Its room is held until it is known whether that is a choice, or the others would move for it.
            if (recognizes === null && !each.event && each !== aim) {
              return (
                <Skeleton key={each.key} className={cn('h-7 border border-transparent px-2 text-xs', BLOCK)}>
                  <span className="invisible">{name}</span>
                </Skeleton>
              )
            }
            return (
              <Choice
                key={each.key}
                label={<span className="block max-w-60 truncate">{name}</span>}
                selected={each === aim}
                onSelect={() => choose(each.event)}
              />
            )
          })}
        </div>
      </div>
      {/* By the page's own room and not the window's, of which the sidebar takes a third on a tablet. */}
      <div className="@container">
        <div className="grid grid-cols-[minmax(0,1fr)_15rem] gap-x-16 gap-y-12 @max-[43rem]:grid-cols-1">
          <div className="@container min-w-0">{place}</div>
          <PileLists
            key={aim.key}
            piles={piles}
            aim={aim}
            large={isWriting ? undefined : large}
            onShow={show}
            onWrite={canWrite && !isWriting ? () => setStarted({}) : undefined}
            writeButton={writeButton}
          />
        </div>
      </div>
    </>
  )
}

const ProjectIdeas = () => {
  const found = useAtomValue(ideasAtom)
  const goals = useAtomValue(goalsAtom)?.goals
  const load = useSetAtom(loadIdeasAtom)
  const loadGoals = useSetAtom(loadGoalNamesAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const events = useAtomValue(projectEventsAtom)
  const { aim: last } = useAtomValue(ideasPrefsAtom)
  const canWrite = useCan()('create', 'idea')
  const [givenEvent] = useState(readGivenEvent)
  const given = canWrite ? givenEvent : undefined
  // Whether both have answered or failed. The goals name what the ideas are about, so the ideas wait for them.
  const [settled, setSettled] = useState(false)
  const [retrying, setRetrying] = useState(false)
  // Once the page is up it stays, or it would be gone under someone's hands while something is asked for again.
  const [wasReady, setWasReady] = useState(false)
  const { ids } = readShown(useSearch())

  const ideas = goals || settled ? found?.ideas : null
  const recognizes = useRecognized(events, canWrite && !!ideas && !ideas.some(isReturn))
  const aims = ideas && aimsOf(ideas, goals ?? [], recognizes !== false)
  const isApp = startType(events ?? undefined) === 'event'
  // What a link leads to is there already, whatever the page was left with.
  const opening =
    linkedIn(aims ?? [], ids)?.aim ?? startAim(choicesOf(aims ?? [], canWrite), { last, isApp, except: given })
  // A form that opens by itself goes by what the project sends, and one about coming back by whether pug can tell. The
  // ideas need none of it.
  const opensForm = canWrite && (!!given || !opening?.ideas.length)
  const canOpen = !opensForm || (!!events && (recognizes !== null || !!opening?.event))
  const shown = wasReady || canOpen ? aims : null
  const isReady = !!shown

  useEffect(() => {
    void Promise.all([load(), loadGoals()]).then(() => setSettled(true))
  }, [load, loadGoals])
  useEffect(dropGivenEvent, [])
  // What the project sends decides how the form opens, so that is read before anyone asks for it.
  useEffect(() => {
    if (canWrite) void readEvents()
  }, [canWrite, readEvents])
  useEffect(() => {
    if (isReady) setWasReady(true)
  }, [isReady])

  const retry = async () => {
    setRetrying(true)
    // First the goals, if those failed too, since they name what the ideas are about.
    if (!goals) await loadGoals()
    await load()
    setRetrying(false)
  }

  const now = new Date()
  const isMissing = !!found && !found.available
  const isEmpty = isReady && !opening && !canWrite
  const centerEmpty = isEmpty && !found?.failed && !isMissing

  return (
    <Page
      title={i18n._(SECTION_LABELS.ideas)}
      description={sectionDescription('ideas')}
      className={centerEmpty ? 'grid grid-rows-[minmax(min-content,1fr)_auto_1fr]' : undefined}
    >
      {isMissing && (
        <p className="text-sm text-muted-foreground">
          <Trans>This Pug server doesn't have ideas yet.</Trans>
        </p>
      )}
      <div className={centerEmpty ? undefined : 'max-w-4xl'}>
        {found?.failed && (
          <LoadError message={t`Couldn't load the ideas`} retry={retry} disabled={retrying} className="mb-6" />
        )}
        {!isMissing && !isReady && !found?.failed && <Loading />}
        {isEmpty && <NoIdeas />}
        {shown && !isEmpty && (
          <Ideas
            known={shown}
            opening={opening}
            recognizes={recognizes}
            goals={goals ?? undefined}
            given={given}
            canWrite={canWrite}
            nightly={isRecent(found?.nightlyTest, now)}
            now={now}
          />
        )}
      </div>
    </Page>
  )
}

const IdeasPage = () => {
  const projectId = useAtomValue(activeProjectAtom)?.id
  if (!projectId) return <NoProject title={i18n._(SECTION_LABELS.ideas)} icon={Lightbulb} />
  // Keyed, so an idea half written isn't there in the next project.
  return <ProjectIdeas key={projectId} />
}

export default IdeasPage
