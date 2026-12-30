import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Lightbulb, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSearch } from 'wouter'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { useCan } from '@/auth/can'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { dropGivenEvent, readGivenEvent } from '@/lib/goal-link'
import { i18n } from '@/lib/language'
import { readOpenRows, toggleRow } from '@/lib/open-rows'
import { ensureFilterSchemaAtom, projectEventsAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { goalsAtom, loadGoalNamesAtom } from '../goals/goals.atoms'
import { IdeaForm } from './idea-form'
import { Columns, Section } from './idea-section'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { sectionsOf } from './outcomes'
import { isRecent, TopNotes } from './top-notes'

const SKELETON_BLOCKS = ['ml-9 h-3 w-full max-w-32', 'ml-auto h-3 w-8', 'ml-auto h-3 w-8', 'ml-10 h-3 w-24', []]

// The rows stand where a section's first ones will: below its heading, the count under that on a phone, and the table's
// head.
const Loading = () => (
  <div className="@container">
    <div className="max-sm:pb-5.5">
      <Skeleton className="mb-11 h-3 w-56 bg-muted-foreground/15 @max-2xl:mb-14.25" />
    </div>
    <table className="w-full table-fixed @max-2xl:[&_td+td]:hidden">
      <Columns />
      <SkeletonRows className="h-10.25 @max-2xl:h-15.5" blocks={SKELETON_BLOCKS} rows={3} />
    </table>
  </div>
)

const NoIdeas = ({ canWrite }: { canWrite: boolean }) => (
  <div className="flex flex-col items-center py-4 text-center text-sm text-muted-foreground">
    <Lightbulb className="mb-3 size-8 opacity-20" />
    <p>
      <Trans>No ideas yet.</Trans>
    </p>
    {canWrite && (
      <p className="mt-1 max-w-sm text-pretty">
        <Trans>Write down what you think brings people back, and Pug tests it on people who were here already.</Trans>
      </p>
    )}
  </div>
)

// The sentence of a new idea, with the event that a chart or a listed event led here with.
interface NewIdea {
  event?: EventFilter
}

const givenIdea = (): NewIdea | null => {
  const event = readGivenEvent()
  return event ? { event } : null
}

const rowIn = (list: HTMLElement | null, id: string) =>
  [...(list?.querySelectorAll('tbody') ?? [])].find(({ dataset }) => dataset.idea === id)

const ProjectIdeas = () => {
  const found = useAtomValue(ideasAtom)
  const goals = useAtomValue(goalsAtom)?.goals
  const load = useSetAtom(loadIdeasAtom)
  const loadGoals = useSetAtom(loadGoalNamesAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const events = useAtomValue(projectEventsAtom)
  const canWrite = useCan()('create', 'idea')
  const openRows = readOpenRows(useSearch())
  // Whether both have answered or failed. The goals name what the ideas are about, so the ideas wait for them.
  const [settled, setSettled] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [started, setStarted] = useState(givenIdea)
  const writing = canWrite ? started : null
  // Stays true while a picker asks for them again after a failure, or the form would close under someone's hands.
  const [knewEvents, setKnewEvents] = useState(false)
  // The ones written since the page was opened, which stay on top until it is opened again.
  const [fresh, setFresh] = useState<string[]>([])
  const newIdea = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void Promise.all([load(), loadGoals()]).then(() => setSettled(true))
  }, [load, loadGoals])
  useEffect(dropGivenEvent, [])
  // What the project sends decides how New idea opens, so that is read before anyone presses it.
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

  const closeForm = () => {
    flushSync(() => setStarted(null))
    newIdea.current?.focus()
  }

  // On to its row, which can also be one the project had already.
  const goToRow = ({ id }: Idea) => {
    flushSync(() => {
      setStarted(null)
      setFresh(ids => [...ids.filter(each => each !== id), id])
    })
    rowIn(list.current, id)?.querySelector('button')?.focus()
  }

  const now = new Date()
  // A form that the address opens would push the ideas down if it came after them.
  const waitsForEvents = !!writing?.event && !events && !knewEvents
  const ideas = (goals || settled) && !waitsForEvents ? (found?.ideas ?? null) : null
  const nightly = isRecent(found?.nightlyTest, now)
  const isMissing = !!found && !found.available
  const showEmpty = ideas?.length === 0 && !writing
  const centerEmpty = showEmpty && !found?.failed && !isMissing

  // A link to an idea, as a goal has one, can lead further down than the screen shows.
  const isDrawn = !!ideas
  useEffect(() => {
    const [linked, ...others] = readOpenRows(window.location.search)
    if (isDrawn && linked && others.length === 0) rowIn(list.current, linked)?.scrollIntoView({ block: 'nearest' })
  }, [isDrawn])

  return (
    <Page
      title={i18n._(SECTION_LABELS.ideas)}
      description={sectionDescription('ideas')}
      className={centerEmpty ? 'grid grid-rows-[minmax(min-content,1fr)_auto_1fr]' : undefined}
      actions={
        canWrite &&
        !isMissing && (
          <Button
            ref={newIdea}
            variant="outline"
            size="sm"
            onClick={() => setStarted({})}
            disabled={!ideas || !!writing}
            className="print:hidden"
          >
            <Plus />
            <Trans>New idea</Trans>
          </Button>
        )
      }
    >
      {isMissing && (
        <p className="text-sm text-muted-foreground">
          <Trans>This Pug server doesn't have ideas yet.</Trans>
        </p>
      )}
      <div ref={list} className={centerEmpty ? undefined : 'max-w-4xl'}>
        {found?.failed && (
          <LoadError message={t`Couldn't load the ideas`} retry={retry} disabled={retrying} className="mb-6" />
        )}
        {!isMissing && !ideas && !found?.failed && <Loading />}
        {ideas && (
          <>
            <TopNotes ideas={ideas} nightly={nightly} now={now} />
            {writing && <IdeaForm start={writing.event} goals={goals ?? []} onClose={closeForm} onWritten={goToRow} />}
            {showEmpty && <NoIdeas canWrite={canWrite} />}
            <div className="space-y-10">
              {sectionsOf(ideas, goals ?? []).map(section => (
                <Section
                  key={section.key}
                  section={section}
                  goals={goals ?? null}
                  fresh={fresh}
                  open={openRows}
                  onToggle={toggleRow}
                  nightly={nightly}
                  now={now}
                  onDeleted={beside => (beside?.querySelector('button') ?? newIdea.current)?.focus()}
                />
              ))}
            </div>
          </>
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
