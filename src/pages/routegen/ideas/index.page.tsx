import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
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
import { ensureFilterSchemaAtom, projectEventsAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { startType } from '../goals/choice-pickers'
import { goalsAtom, loadGoalNamesAtom } from '../goals/goals.atoms'
import { readShown, showInAddress } from './address'
import { aimOf, aimsOf, startAim } from './aims'
import { IdeaForm } from './idea-form'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { isRecent, NoAnswer } from './no-answer'
import { OneThing } from './one-thing'
import { ideasPrefsAtom } from './picked.atoms'
import { PileLists } from './pile-lists'
import { pilesOf } from './piles'
import { EventName } from './thing-name'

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
  ideas,
  goals: read,
  given,
  isApp,
  canWrite,
  nightly,
  now,
}: {
  ideas: Idea[]
  // Left out where they couldn't be read.
  goals?: Goal[]
  // The event that a chart or a listed event led here with.
  given?: EventFilter
  isApp: boolean
  canWrite: boolean
  nightly: boolean
  now: Date
}) => {
  const goals = read ?? []
  const questionId = useId()
  const [prefs, setPrefs] = useAtom(ideasPrefsAtom)
  const { ids, isOpen } = readShown(useSearch())
  // A new idea that somebody asked for, or that a link filled in.
  const [started, setStarted] = useState<{ event?: EventFilter } | null>(given ? { event: given } : null)
  const [picked, setPicked] = useState<{ event?: EventFilter }>()
  const heading = useRef<HTMLHeadingElement>(null)
  const writeButton = useRef<HTMLButtonElement>(null)

  const known = aimsOf(ideas, goals)
  // By what there is as the page opens, or what comes in later would change it under someone's hands.
  const [start] = useState(() => startAim(known, { last: prefs.aim, isApp, except: given })?.key)
  // An event that is no goal and has no idea is a choice as long as the form asks for it.
  const extra = picked && aimOf(picked.event, goals)
  const aims = extra && !known.some(({ key }) => key === extra.key) ? [...known, extra] : known
  // An address can name ideas that are gone.
  const linked = ids
    .flatMap(id => aims.filter(each => each.ideas.some(idea => idea.id === id)).map(aim => ({ id, aim })))
    .at(0)
  const startedWith = known.find(({ key }) => key === start) ?? known[0]
  const aim = linked?.aim ?? aims.find(({ key }) => key === extra?.key) ?? startedWith

  const piles = pilesOf(aim, aims)
  const things = [...piles.worth, ...piles.notWorth, ...piles.open]
  const large = things.find(({ idea }) => idea.id === linked?.id) ?? piles.worth.at(0)
  const isShownOpen = isOpen && !!linked
  const isWriting = canWrite && (!!started || things.length === 0)
  // What closing the form leads to. Where that has no ideas it would only open again.
  const behind = known.includes(aim) ? aim : startedWith

  // Names can stand below what is large, and a button that was pressed can be gone with it.
  const goToLarge = (change: () => void) => {
    flushSync(change)
    heading.current?.focus()
  }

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

  let place: ReactNode = <NoIdeas />
  if (isWriting) {
    place = (
      <IdeaForm
        start={started?.event}
        autoFocus={!!started}
        aim={aim}
        goals={goals}
        heading={heading}
        onChoose={event => {
          // Or the form would go for another one that has ideas.
          setStarted(was => was ?? {})
          choose(event)
        }}
        onClose={started && behind.ideas.length > 0 ? closeForm : undefined}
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
          {aims.map(each => (
            <Choice
              key={each.key}
              label={
                <span className="block max-w-60 truncate">
                  {each.event ? <EventName event={each.event} goal={each.goal} /> : <Trans>People coming back</Trans>}
                </span>
              }
              selected={each === aim}
              onSelect={() => choose(each.event)}
            />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_15rem] gap-x-16 gap-y-12 max-md:grid-cols-1">
        <div className="min-w-0">{place}</div>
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
  const canWrite = useCan()('create', 'idea')
  const [givenEvent] = useState(readGivenEvent)
  const given = canWrite ? givenEvent : undefined
  // Whether both have answered or failed. The goals name what the ideas are about, so the ideas wait for them.
  const [settled, setSettled] = useState(false)
  const [retrying, setRetrying] = useState(false)
  // Stays true while a picker asks for them again after a failure, or the form would close under someone's hands.
  const [knewEvents, setKnewEvents] = useState(false)

  useEffect(() => {
    void Promise.all([load(), loadGoals()]).then(() => setSettled(true))
  }, [load, loadGoals])
  useEffect(dropGivenEvent, [])
  // What the project sends decides how the form opens, so that is read before anyone asks for it.
  useEffect(() => {
    if (canWrite) void readEvents()
  }, [canWrite, readEvents])
  useEffect(() => {
    if (events) setKnewEvents(true)
  }, [events])

  const retry = async () => {
    setRetrying(true)
    // First the goals, if those failed too, since they name what the ideas are about.
    if (!goals) await loadGoals()
    await load()
    setRetrying(false)
  }

  const now = new Date()
  const isMissing = !!found && !found.available
  // Only for a form that opens by itself. The ideas need none of it.
  const waitsForEvents = canWrite && !events && !knewEvents && (!!given || found?.ideas?.length === 0)
  const ideas = (goals || settled) && !waitsForEvents ? found?.ideas : null
  const isEmpty = ideas?.length === 0 && !canWrite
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
        {!isMissing && !ideas && !found?.failed && <Loading />}
        {isEmpty && <NoIdeas />}
        {ideas && !isEmpty && (
          <Ideas
            ideas={ideas}
            goals={goals ?? undefined}
            given={given}
            isApp={startType(events ?? undefined) === 'event'}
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
