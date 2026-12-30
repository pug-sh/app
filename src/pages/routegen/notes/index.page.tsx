import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Loader2, Plus, StickyNote } from 'lucide-react'
import { use, useEffect, useMemo, useState } from 'react'
import { useSearch } from 'wouter'
import { isDemoSessionAtom } from '@/auth/demo'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { emptyNote, rereadNotesAtom } from '@/data/annotations.atoms'
import { filterNotes } from '@/data/notes-prefs.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { AnnotationsProvider, ChartAnnotationsContext } from '../insights/charts/annotations-context'
import { floorToMinute } from '../insights/charts/note-ranges'
import { useCountShownNotes } from '../insights/charts/use-note-usage'
import { launchesOf } from './launches'
import { isPicked, NONE_PICKED, NoteListFilter } from './list-filter'
import { byMonth, inListOrder } from './months'
import { NoteRow } from './note-row'
import { noteWindow, periodKey, readPeriod, writePeriod } from './period'
import { nextLine, setbacksOf, tellSetback } from './setbacks'
import { firstRows, ShowMore, showMore } from './show-more'
import { readSortGoal, writeSortGoal } from './sort-goal'
import { surgesOf } from './surges'
import { WeeklyEmailLink } from './weekly-email-link'
import { WhatWorked } from './what-worked'
import { sharedGoal } from './worked'

// How many notes the list starts with, and adds at a time.
const BATCH = 100
// Past this many, the list can be filtered.
const FILTER_OVER = 20

const NotesPage = () => {
  const project = useAtomValue(activeProjectAtom)
  // Read again once the address has another, as after Back, or a press on Notes in the sidebar, whose link has none.
  const search = useSearch()
  const key = periodKey(search)
  const [{ period, readAt }, setPeriod] = useState(() => ({ period: readPeriod(), readAt: key }))
  if (readAt !== key) setPeriod({ period: readPeriod(), readAt: key })
  const range = useMemo(() => noteWindow(period), [period])
  // It keeps the name it was picked by, which the address doesn't have.
  const pick = (next: TimeRange | undefined) => {
    writePeriod(next)
    setPeriod({ period: next, readAt: periodKey(window.location.search) })
  }
  // One read from the address by its name has moved on with the clock, and a link copied from there has to as well.
  useEffect(() => {
    if (period?.label) pick(period)
  }, [period])

  if (!project) return <NoProject title={i18n._(SECTION_LABELS.notes)} icon={StickyNote} />

  // The charts' own provider: it reads the notes, saves them and opens them in the same panel.
  return (
    <AnnotationsProvider range={range} granularity={undefined} all>
      <Notes period={period} onPick={pick} />
    </AnnotationsProvider>
  )
}

function Notes({ period, onPick }: { period: TimeRange | undefined; onPick: (period: TimeRange | undefined) => void }) {
  const annotations = use(ChartAnnotationsContext)
  const reread = useSetAtom(rereadNotesAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const [shown, setShown] = useState(BATCH)
  const [allSources, setAllSources] = useState(false)
  const [allContent, setAllContent] = useState(false)
  const sortGoal = readSortGoal(useSearch())
  const [allSetbacks, setAllSetbacks] = useState(false)
  const [picked, setPicked] = useState(NONE_PICKED)

  const notes = annotations?.notes ?? []
  // Each table goes by the goal that was picked, or else by one that both have.
  const shared = sharedGoal(surgesOf(notes).surges, launchesOf(notes).launches)
  const sources = surgesOf(notes, sortGoal, shared)
  const content = launchesOf(notes, sortGoal, shared)
  const worked = [...firstRows(sources.surges, allSources), ...firstRows(content.launches, allContent)]
  const setbacks = setbacksOf(notes)
  const shownSetbacks = firstRows(setbacks, allSetbacks)
  const listed = filterNotes(notes, { on: true, ...picked })
  const rows = inListOrder(listed).slice(0, shown)
  // Each once: a note above the list is mostly in it too.
  useCountShownNotes([...new Set([...worked.map(({ note }) => note), ...shownSetbacks, ...rows])])
  if (!annotations) return null

  const { loading, failed, canWrite, timeZone } = annotations
  const listedCount = formatCount(listed.length)
  const allCount = formatCount(notes.length)
  // While another period is read, the last one's notes stay up, with a sign by the picker. If it had none, that says
  // nothing about this one.
  const unread = notes.length === 0 && loading
  return (
    <Page
      title={i18n._(SECTION_LABELS.notes)}
      description={sectionDescription('notes')}
      actions={
        canWrite ? (
          // Marked as the lists are, so that the focus has somewhere to go from the last note of all.
          <div data-note-buttons className="print:hidden">
            <Button
              variant="outline"
              size="sm"
              onClick={event => annotations.compose(emptyNote(floorToMinute(new Date())), event.currentTarget)}
            >
              <Plus aria-hidden />
              <Trans>Add note</Trans>
            </Button>
          </div>
        ) : null
      }
    >
      {/* Marked here, since the filter itself is gone in a period without notes. */}
      <div data-lost-on-reload={isPicked(picked) || undefined} className="-mt-4 mb-6 flex flex-wrap items-center gap-2">
        <DateRangePicker value={period} onChange={onPick} allowUnset />
        {loading && !unread ? <Rereading /> : null}
        {/* The demo has no settings to lead to. On a phone the link has a row of its own, kept free until it comes, or
            the page would jump. */}
        {isDemo ? null : (
          <div className="min-h-5 w-full text-sm sm:ml-auto sm:w-auto print:hidden">
            <WeeklyEmailLink />
          </div>
        )}
      </div>
      {failed ? (
        <LoadError
          className="mb-6"
          message={t`Couldn't load the notes.`}
          retry={() => void reread()}
          disabled={loading}
        />
      ) : null}
      {unread && !failed ? <LoadingRows /> : null}
      {notes.length === 0 && !loading && !failed ? (
        <NoNotes allTime={!period} onShowAll={() => onPick(undefined)} />
      ) : null}
      {notes.length > 0 ? (
        <div className="max-w-4xl space-y-10">
          {worked.length > 0 ? (
            <WhatWorked
              annotations={annotations}
              sources={{ ...sources, whole: allSources, onShowAll: () => setAllSources(true) }}
              content={{ ...content, whole: allContent, onShowAll: () => setAllContent(true) }}
              onSort={writeSortGoal}
            />
          ) : null}
          {setbacks.length > 0 ? (
            <section aria-label={t`What went wrong`}>
              <SectionHeader title={t`What went wrong`} />
              <ul data-note-buttons>
                {shownSetbacks.map(note => (
                  <NoteRow
                    key={annotations.keyOf(note)}
                    annotations={annotations}
                    note={note}
                    line={tellSetback(note)}
                  />
                ))}
              </ul>
              <ShowMore hidden={setbacks.length - shownSetbacks.length} onShow={() => setAllSetbacks(true)} />
            </section>
          ) : null}
          <section aria-label={t`All notes`}>
            <SectionHeader
              title={t`All notes`}
              count={listed.length < notes.length ? t`${listedCount} of ${allCount}` : allCount}
            />
            {notes.length > FILTER_OVER || isPicked(picked) ? (
              <div className="mt-3 mb-4 flex">
                <NoteListFilter picked={picked} onChange={setPicked} />
              </div>
            ) : null}
            {listed.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                <Trans>No notes match these filters.</Trans>
              </p>
            ) : null}
            {/* Marked as every list here is: once a note is deleted, the panel gives the focus to the next one. */}
            <div data-note-buttons className="space-y-5 pt-1">
              {byMonth(rows, timeZone).map(month => (
                <div key={month.label}>
                  <h2 className="mb-1 text-sm text-muted-foreground">{month.label}</h2>
                  <ul>
                    {month.notes.map(note => (
                      <NoteRow
                        key={annotations.keyOf(note)}
                        annotations={annotations}
                        note={note}
                        line={nextLine(note)}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {shown < listed.length ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full print:hidden"
                  onClick={event => showMore(event.currentTarget, () => setShown(count => count + BATCH))}
                >
                  <Trans>Show older notes</Trans>
                </Button>
                <p className="mt-4 hidden text-xs text-muted-foreground print:block">
                  <Trans>Older notes aren't shown</Trans>
                </p>
              </>
            ) : null}
          </section>
        </div>
      ) : null}
    </Page>
  )
}

// Shown once it has taken half a second, so that saving a note, which reads them all again, doesn't flash it.
const Rereading = () => (
  <span
    role="status"
    aria-label={t`Loading notes`}
    className="animate-in delay-500 fade-in fill-mode-backwards print:hidden"
  >
    <Loader2 aria-hidden className="size-3 animate-spin text-muted-foreground" />
  </span>
)

// The list's room until the first answer.
const LoadingRows = () => (
  <div role="status" aria-label={t`Loading notes`} className="max-w-4xl">
    {['w-48', 'w-64', 'w-40', 'w-56', 'w-44', 'w-60'].map(width => (
      <div key={width} className="flex gap-2 border-b border-border/50 py-2.5">
        <Skeleton className="mt-0.5 size-4 shrink-0 rounded-sm bg-muted-foreground/15" />
        <div className="space-y-2 py-1">
          <Skeleton className={cn('h-3 max-w-full bg-muted-foreground/15', width)} />
          <Skeleton className="h-2.5 w-36 bg-muted-foreground/15" />
        </div>
      </div>
    ))}
  </div>
)

const NoNotes = ({ allTime, onShowAll }: { allTime: boolean; onShowAll: () => void }) => (
  <div className="flex max-w-4xl flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">
    <StickyNote aria-hidden className="size-8 opacity-30" />
    <div className="max-w-sm text-pretty">
      <p>{allTime ? t`No notes yet.` : t`No notes in this period.`}</p>
      <p>
        <Trans>
          Pug adds one when a site sends far more visitors than usual, when many of an app's visitors open something
          new, or when visitors stop coming.
        </Trans>
      </p>
    </div>
    {allTime ? null : (
      <button type="button" className="text-link underline-offset-4 hover:underline print:hidden" onClick={onShowAll}>
        <Trans>Show all time</Trans>
      </button>
    )}
  </div>
)

export default NotesPage
