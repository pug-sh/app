import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Lightbulb, Plus } from 'lucide-react'
import { type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from 'react'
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
import { Button } from '@/components/ui/button'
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
import { type Aim, aimOf, aimsOf, choicesOf, digestOf, isToBeSearched, linkedIn, startAim, writtenIn } from './aims'
import { AskForGoal } from './ask-for-goal'
import { FewPeople } from './few-people'
import { IdeaForm } from './idea-form'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { isRecent, NoAnswer } from './no-answer'
import { OneThing } from './one-thing'
import { askForPeopleAtom, usePeople } from './people'
import { ideasPrefsAtom } from './picked.atoms'
import { PileLists } from './pile-lists'
import { pilesOf } from './piles'
import { sendsScreens, useRecognized } from './recognized'
import { loadSearchesAtom, searchesAtom } from './searches.atoms'
import { EventName } from './thing-name'
import { useIsHere } from './use-is-here'
import { areMostlyCookieless, isReturn, isTooEarly, obstacleHere } from './verdicts'
import { WhenMore } from './when-more'

const BLOCK = 'max-w-full bg-muted-foreground/15'

// How long a page without ideas waits for who got there once it knows all the rest. Often there is nobody to show, and
// the form would come in the place that is held for them.
const WAIT_MS = 1000

// The page's title, and the way to an idea of one's own in the same place as what other pages add. Below the lists it
// would be easy to miss, on a phone most of all.
const Frame = ({
  canWrite,
  onWrite,
  isWriting = false,
  writeButton,
  className,
  children,
}: {
  canWrite: boolean
  // Left out while the page isn't ready for one.
  onWrite?: () => void
  isWriting?: boolean
  writeButton?: Ref<HTMLButtonElement>
  className?: string
  children: ReactNode
}) => (
  <Page
    title={i18n._(SECTION_LABELS.ideas)}
    description={sectionDescription('ideas')}
    className={className}
    actions={
      canWrite && (
        <Button
          ref={writeButton}
          variant="outline"
          size="sm"
          disabled={!onWrite}
          onClick={onWrite}
          // Its room stays, or what is below would move on a phone, where the description wraps beside it. And only its
          // colours fade: while a button fades in, it can't take the focus back.
          className={cn('transition-colors print:hidden', isWriting && 'invisible')}
        >
          <Plus aria-hidden />
          <Trans>Test your own idea</Trans>
        </Button>
      )
    }
  >
    {children}
  </Page>
)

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

// The line that stands large, which is another element once something else does. That can come by itself, as the form
// does where nobody got there. Whoever was on the line then, or on a button below it, goes on to the next one.
const useLargeLine = () => {
  const line = useRef<HTMLHeadingElement>(null)
  const wasThere = useRef(false)
  const ref = useCallback((element: HTMLHeadingElement) => {
    line.current = element
    if (wasThere.current) element.focus()
    return () => {
      wasThere.current = !!element.parentElement?.contains(document.activeElement)
      line.current = null
    }
  }, [])
  return { line, ref }
}

// What somebody wants more of, and what the ideas about it come to: one of them in large, and the others as names.
// Until there is one to try, some who got there stand in its place.
const Ideas = ({
  known,
  opening,
  recognizes,
  peopleOf,
  goals: read,
  given,
  canWrite,
  canTry,
  nightly,
  searching,
  now,
  above,
}: {
  // What somebody can want more of, and which of it the page opens with.
  known: Aim<Goal>[]
  opening?: Aim<Goal>
  // Whether pug can tell who comes back, or null before that is known.
  recognizes: boolean | null
  // Who got to what somebody wants more of, as far as anybody has asked.
  peopleOf: ReturnType<typeof usePeople>
  // Left out where they couldn't be read.
  goals?: Goal[]
  // The event that a chart or a listed event led here with.
  given?: EventFilter
  canWrite: boolean
  // Whether pug can say what comes of it when somebody tries one.
  canTry: boolean
  nightly: boolean
  // Whether pug looks for some by itself.
  searching: boolean
  now: Date
  // What the page has to say first, such as that something couldn't be loaded.
  above: ReactNode
}) => {
  const goals = read ?? []
  const questionId = useId()
  const setPrefs = useSetAtom(ideasPrefsAtom)
  const askForPeople = useSetAtom(askForPeopleAtom)
  const { ids, isOpen } = readShown(useSearch())
  // A new idea that somebody asked for or has begun with, or that a link filled in.
  const [started, setStarted] = useState<{ event?: EventFilter } | null>(given ? { event: given } : null)
  const begin = () => setStarted(was => was ?? {})
  const [picked, setPicked] = useState<{ event?: EventFilter }>()
  // Whether the form stood there when somebody picked that. Where nobody got to the one before, mostly nobody got to
  // this one either, so the form stays until somebody is known who did.
  const [hadForm, setHadForm] = useState(false)
  const { line, ref: heading } = useLargeLine()
  const writeButton = useRef<HTMLButtonElement>(null)
  const isHere = useIsHere()

  // By what there is as the page opens, or what comes in later would change it under someone's hands.
  const [start] = useState(opening?.key)

  // Names can stand below what is large, and a button that was pressed can be gone with it.
  const focusLarge = () => line.current?.focus()
  const goToLarge = (change: () => void) => {
    flushSync(change)
    focusLarge()
  }

  // What an idea is about can't be its own result.
  const isItself = (aim: Aim<Goal>) => !!aim.event && sameEvent(aim.event, given) && writtenIn(aim).length === 0
  if (canWrite && !picked && known.every(isItself)) {
    return (
      <Frame canWrite={canWrite} isWriting>
        <div className="max-w-4xl">
          {above}
          <AskForGoal
            goals={goals}
            except={given}
            heading={heading}
            onAdded={event => {
              if (!isHere()) return
              setPrefs({ aim: digestOf(aimOf(event, goals).key) })
              goToLarge(() => setPicked({ event }))
            }}
          />
        </div>
      </Frame>
    )
  }

  // What is none of them is a choice as long as the form asks for it: an event that is no goal and has no idea.
  const extra = picked && aimOf(picked.event, goals)
  const aims = extra && !known.some(({ key }) => key === extra.key) ? [...known, extra] : known
  const linked = linkedIn(aims, ids)
  const choices = choicesOf(aims, canWrite)
  const aim = linked?.aim ?? choices.find(({ key }) => key === (extra?.key ?? start)) ?? choices[0]

  const piles = pilesOf(aim, aims)
  const { trying, worth, notWorth, open, tried } = piles
  const things = [...(trying ? [trying] : []), ...worth, ...notWorth, ...open, ...tried]
  const large = things.find(({ idea }) => idea.id === linked?.id) ?? trying ?? worth.at(0)
  const isShownOpen = isOpen && !!linked
  const people = peopleOf(aim)
  // Pug shows nobody who came without cookies.
  const isCookieless = obstacleHere(aim)?.is === 'cookieless'
  const hasNobody = isCookieless || people?.journeys?.length === 0
  const isUnknown = !people?.journeys && !people?.failed
  const isWriting = canWrite && (!!started || (things.length === 0 && (hasNobody || (isUnknown && hadForm))))
  const showsPeople = !isWriting && !large && !hasNobody
  // When pug can say more stands beside everything where it looks by itself, or the lists would move up once somebody
  // opens one of them.
  const isEarly = isTooEarly(aim.ideas) && (!!aim.search || (showsPeople && things.length > 0))
  const saysWhen = !trying && worth.length === 0 && !isCookieless && (isEarly || isToBeSearched(aim, searching))
  // What closing the form leads to. Where that has nothing to show it would only open again.
  const behind = known.includes(aim) ? aim : (known.find(({ key }) => key === start) ?? known.at(0))
  const isBehind = !!behind && (behind.ideas.length > 0 || !!peopleOf(behind)?.journeys?.length)

  const choose = (event?: EventFilter) => {
    trackFeature({ featureId: 'ideas.choose', featureName: 'Choose what to get more of' })
    const { key } = aimOf(event, goals)
    const next = known.find(each => each.key === key)
    if (next) setPrefs({ aim: digestOf(key) })
    // Nobody asks for them where the form stands.
    if (isWriting && next?.ideas.length === 0 && !peopleOf(next)) void askForPeople(next)
    setHadForm(isWriting)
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
    setPrefs({ aim: digestOf(aim.key) })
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
        // Or it would go, with what was filled in, where another choice has something to show.
        onBegun={begin}
        onChoose={event => {
          begin()
          choose(event)
        }}
        onClose={started && isBehind ? closeForm : undefined}
        onWritten={goToWritten}
      />
    )
  } else if (large) {
    place = (
      <OneThing
        key={large.idea.id}
        thing={large}
        aim={aim}
        isFirst={!trying && large === worth[0]}
        // By its event, since a goal keeps its id when another event takes its place.
        goalId={read ? large.goal?.id : large.idea.goalId}
        isOpen={isShownOpen}
        onToggle={() => {
          if (!isShownOpen) trackFeature({ featureId: 'ideas.how', featureName: 'See how Pug knows' })
          showInAddress(large.idea.id, !isShownOpen)
        }}
        isToldBeside={saysWhen}
        rival={trying === large ? undefined : trying}
        canTry={canTry}
        nightly={nightly}
        now={now}
        heading={heading}
        goToLarge={goToLarge}
        focusLarge={focusLarge}
        goOn={() =>
          goToLarge(() => {
            setPicked({ event: aim.event })
            showInAddress()
          })
        }
      />
    )
  } else if (showsPeople) {
    place = (
      <FewPeople
        key={aim.key}
        aim={aim}
        searching={searching}
        people={people}
        named={[...aims.flatMap(({ ideas }) => ideas.filter(({ displayName }) => displayName)), ...goals]}
        heading={heading}
      />
    )
  } else {
    place = (
      <NoAnswer aim={aim} nightly={nightly} searching={searching} isToldBeside={saysWhen} now={now} heading={heading} />
    )
  }

  return (
    <Frame
      canWrite={canWrite}
      onWrite={isWriting ? undefined : () => setStarted({})}
      isWriting={isWriting}
      writeButton={writeButton}
    >
      <div className="max-w-4xl">
        {above}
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
              first={saysWhen && <WhenMore aim={aim} nightly={nightly} searching={searching} now={now} />}
              onShow={show}
            />
          </div>
        </div>
      </div>
    </Frame>
  )
}

const ProjectIdeas = () => {
  const found = useAtomValue(ideasAtom)
  const tried = useAtomValue(searchesAtom)
  const goals = useAtomValue(goalsAtom)?.goals
  const load = useSetAtom(loadIdeasAtom)
  const loadSearches = useSetAtom(loadSearchesAtom)
  const askForPeople = useSetAtom(askForPeopleAtom)
  const loadGoals = useSetAtom(loadGoalNamesAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const events = useAtomValue(projectEventsAtom)
  const { aim: last } = useAtomValue(ideasPrefsAtom)
  const canWrite = useCan()('create', 'idea')
  const [givenEvent] = useState(readGivenEvent)
  const given = canWrite ? givenEvent : undefined
  // Whether all have answered or failed. The goals name what the ideas are about, and what pug tried by itself stands
  // among them, so the ideas wait for both.
  const [settled, setSettled] = useState(false)
  const [retrying, setRetrying] = useState(false)
  // Once the page is up it stays, or it would be gone under someone's hands while something is asked for again.
  const [wasReady, setWasReady] = useState(false)
  const { ids } = readShown(useSearch())

  const ideas = (goals && tried) || settled ? found?.ideas : null
  const { searches = [], searching = false } = tried ?? {}
  const peopleOf = usePeople()
  const [peopleThen] = useState(() => peopleOf)
  // A search counts who can be recognized, except in a project's first weeks. An app keeps the choice whatever that
  // says, and so does an idea about it.
  const forReturn = { ideas: [], search: searches.find(isReturn) }
  const isCounted = !!forReturn.search && obstacleHere(forReturn)?.is !== 'new'
  const isInDoubt = !!ideas && !ideas.some(isReturn)
  const lately = useRecognized(events, canWrite && isInDoubt && !isCounted)
  const recognizes = isInDoubt && areMostlyCookieless(forReturn) ? sendsScreens(events) : lately
  const known = ideas && aimsOf(ideas, goals, recognizes !== false, searches)
  // Not knowing the goals isn't the same as having none, and the page would ask for a first one.
  const lacksGoals = canWrite && !goals && known?.length === 0
  const aims = lacksGoals ? null : known
  const choices = choicesOf(aims ?? [], canWrite)
  // What a link leads to is there already, whatever the page was left with.
  const openingIn = (isApp: boolean) =>
    linkedIn(aims ?? [], ids)?.aim ?? startAim(choices, { last, isApp, except: given })
  const opening = openingIn(startType(events ?? undefined) === 'event')
  // Only what the project sends can tell them apart then, or whether that is a choice.
  const isUndecided = !events && (openingIn(true) !== openingIn(false) || (recognizes === null && !opening?.event))
  // Without ideas the page goes by what the project sends, and one about coming back by whether pug can tell. That was
  // counted before where the page showed some already, as on the way back from somebody's visit.
  const isBare = canWrite && (!!given || !opening?.ideas.length)
  const hadSome = !!opening && !!peopleThen(opening)?.journeys?.length
  const canOpen = !isUndecided && (!isBare || (!!events && (recognizes !== null || !!opening?.event || hadSome)))
  const people = opening && peopleOf(opening)
  const waitsForPeople = isBare && !given && !!opening && !people?.journeys && !people?.failed
  const shown = wasReady || (canOpen && !waitsForPeople) ? aims : null
  const isReady = !!shown
  const isHeldUp = !!aims && !isReady && canOpen
  // Asked for while that is counted, or who has no idea yet would wait for one answer after the other.
  const asksAhead = canWrite && !wasReady && !!events && opening?.ideas.length === 0 && !people

  useEffect(() => {
    void Promise.all([load(), loadSearches(), loadGoals()]).then(() => setSettled(true))
  }, [load, loadSearches, loadGoals])
  useEffect(dropGivenEvent, [])
  // What the project sends decides how the form opens, so that is read before anyone asks for it.
  const needsEvents = canWrite || isUndecided || recognizes === null
  useEffect(() => {
    if (needsEvents) void readEvents()
  }, [needsEvents, readEvents])
  useEffect(() => {
    if (isReady) setWasReady(true)
  }, [isReady])
  useEffect(() => {
    if (asksAhead && opening) void askForPeople(opening)
  }, [asksAhead, opening, askForPeople])
  useEffect(() => {
    if (!isHeldUp) return
    const timer = setTimeout(() => setWasReady(true), WAIT_MS)
    return () => clearTimeout(timer)
  }, [isHeldUp])

  const retry = async () => {
    setRetrying(true)
    // First the goals, if those failed too, since they name what the ideas are about.
    if (!goals) await loadGoals()
    await Promise.all([found?.failed && load(), tried?.failed && loadSearches()])
    setRetrying(false)
  }

  const now = new Date()
  // Nobody but that job ever says what came of trying something.
  const nightly = isRecent(found?.nightlyTest, now)
  const isMissing = !!found && !found.available
  const isEmpty = isReady && !opening && !canWrite
  const centerEmpty = isEmpty && !found?.failed && !tried?.failed && !isMissing
  let failure: string | undefined
  if (found?.failed) failure = t`Couldn't load the ideas`
  else if (lacksGoals) failure = t`Couldn't load the goals`
  else if (tried?.failed && !isMissing) failure = t`Couldn't load what Pug found`

  const above = (
    <>
      {isMissing && (
        <p className="text-sm text-muted-foreground">
          <Trans>This Pug server doesn't have ideas yet.</Trans>
        </p>
      )}
      {failure && <LoadError message={failure} retry={retry} disabled={retrying} className="mb-6" />}
    </>
  )

  if (shown && !isEmpty) {
    return (
      <Ideas
        known={shown}
        opening={opening}
        recognizes={recognizes}
        peopleOf={peopleOf}
        goals={goals ?? undefined}
        given={given}
        canWrite={canWrite}
        canTry={nightly && !!found?.canTry}
        nightly={nightly}
        searching={searching}
        now={now}
        above={above}
      />
    )
  }
  return (
    <Frame
      canWrite={canWrite && !isMissing}
      className={centerEmpty ? 'grid grid-rows-[minmax(min-content,1fr)_auto_1fr]' : undefined}
    >
      <div className={centerEmpty ? undefined : 'max-w-4xl'}>
        {above}
        {!isMissing && !isReady && !found?.failed && !lacksGoals && <Loading />}
        {isEmpty && !tried?.failed && <NoIdeas />}
      </div>
    </Frame>
  )
}

const IdeasPage = () => {
  const projectId = useAtomValue(activeProjectAtom)?.id
  if (!projectId) return <NoProject title={i18n._(SECTION_LABELS.ideas)} icon={Lightbulb} />
  // Keyed, so an idea half written isn't there in the next project.
  return <ProjectIdeas key={projectId} />
}

export default IdeasPage
