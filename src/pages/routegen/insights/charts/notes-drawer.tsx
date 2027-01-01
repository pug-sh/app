import { Popover } from '@base-ui/react/popover'
import { timestampDate, timestampMs } from '@bufbuild/protobuf/wkt'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { ArrowLeft, Plus, X } from 'lucide-react'
import {
  type ComponentProps,
  type ComponentType,
  Fragment,
  lazy,
  memo,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Granularity, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListLink } from '@/components/list-link'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Sheet, SheetClose, SheetContent } from '@/components/ui/sheet'
import { emptyNote, type NoteDraft, type NoteField, type ReadNote } from '@/data/annotations.atoms'
import type { NotesPrefs } from '@/data/notes-prefs.atoms'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useIsMobile } from '@/hooks/use-mobile'
import { useEventNamer, useSavedEvents } from '@/hooks/use-saved-events'
import { useTakeBack } from '@/hooks/use-take-back'
import { chartQueryLabel } from '@/lib/chart-query-label'
import { chartEntry, noteChartHref, noteLinks } from '@/lib/insights-link'
import { i18n } from '@/lib/language'
import { noteLinkHref } from '@/lib/note-link'
import { isPugOrigin, noteKind } from '@/lib/note-origin'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { hasSavedEvent } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import { PickGoals } from '../../goals/pick-goals'
import { NoteAnswer } from '../explain/note-answer'
import { LINK, markUp, NoteText, TitleText } from './annotation-note'
import type { ChartAnnotations, Unseen } from './annotations-context'
import type { GivenFigure } from './chart-figure'
import { fmtDay } from './helpers'
import { CategoryName, NoteChip } from './note-chip'
import { NoteComparisonRows } from './note-comparison-rows'
import { NoteForm } from './note-form'
import { NoteDescription, NoteTitle } from './note-heading'
import { floorToMinute, MINUTE_MS, rangeError, STILL_RUNNING_AFTER_MS } from './note-ranges'
import { NoteSite, NoteSummary } from './note-summary'
import {
  countNotes,
  firstHttpsUrl,
  formatNoteWhen,
  formatWhen,
  noteAuthor,
  noteByline,
  noteUri,
  splitNote,
  translateOf,
} from './note-text'
import {
  type Compared,
  closeNotesAtom,
  formOf,
  keepNoteAtom,
  keptNotesAtom,
  nearestNoteButton,
  nextListButton,
  noteButtons,
  type OpenNotes,
  openNotesAtom,
  openNotesOfAtom,
} from './notes-drawer-state'
import { countsNextSteps, pugTitle } from './pug-note'
import { PugNoteRows } from './pug-note-rows'
import { stackOrder } from './rail-layout'
import { useKeptFocus } from './use-kept-focus'

const saveFailed = () => t`Couldn't save the note.`
const SAVED_UNSEEN: Record<Unseen, MessageDescriptor> = {
  unread: msg`Note saved, but the notes couldn't be loaded.`,
  elsewhere: msg`Note saved, at a time that isn't shown here.`,
  hidden: msg`Note saved, but your notes settings hide it.`,
}

// Loaded with the first note opened: its artwork is larger than the rest of this. Without it a note has only its
// author's name, so a chunk that fails to load breaks nothing.
const IdentityAvatar = lazy<ComponentType<{ id: string; className: string }>>(() =>
  import('@/components/identity-avatar').catch(() => ({ default: () => null })),
)

const startOf = ({ startTime }: Annotation) => (startTime ? timestampDate(startTime) : new Date(0))
const draftOf = (note: Annotation): NoteDraft => ({
  text: note.text,
  start: startOf(note),
  end: note.endTime && timestampDate(note.endTime),
  ongoing: note.ongoing,
  emoji: note.emoji,
  category: note.category,
  uri: note.uri,
})
// What the form shows of a note, all of which an edit replaces.
const FORM_FIELDS: NoteField[] = ['text', 'start_time', 'end_time', 'ongoing', 'emoji', 'category', 'uri']
// Whether a person has written anything that isn't in what they started from.
const differs = (draft: NoteDraft, from: NoteDraft) =>
  draft.text.trim() !== from.text.trim() ||
  draft.start.getTime() !== from.start.getTime() ||
  draft.end?.getTime() !== from.end?.getTime() ||
  draft.ongoing !== from.ongoing ||
  draft.emoji !== from.emoji ||
  draft.category !== from.category ||
  draft.uri !== from.uri
// Where a popup is from what it is about.
type Side = ComponentProps<typeof Popover.Positioner>['side']
// What the drawer shows, which scrolls under its close button.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const PAGE = 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4'
// Not ghost's own hover, which is the popover's tone in dark.
const QUIET = 'text-muted-foreground hover:bg-foreground/5 dark:hover:bg-foreground/5'
// What removing a note is called: pug's own is only dismissed.
const removal = ({ origin }: Annotation) =>
  isPugOrigin(origin)
    ? { name: t`Dismiss`, sure: t`Dismiss?`, failed: t`Couldn't dismiss the note.` }
    : { name: t`Delete`, sure: t`Delete?`, failed: t`Couldn't delete the note.` }

const CloseIcon = () => (
  <>
    <X aria-hidden />
    <span className="sr-only">
      <Trans>Close</Trans>
    </span>
  </>
)

// What a click on the rail opens, for the charts of one AnnotationsProvider: a note, a stack's notes, or a form to
// write one. Rendered while closed too, or it would open without its transition.
export const NotesDrawer = memo(function NotesDrawer({ annotations }: { annotations: ChartAnnotations }) {
  const { owner, notes, failed, muted, range, firstBucket, granularity, timeZone, canWrite } = annotations
  const { chartQuery, figure, prefs } = annotations
  const store = useStore()
  const setOpen = useSetAtom(openNotesAtom)
  const close = useSetAtom(closeNotesAtom)
  const kept = useAtomValue(keptNotesAtom)
  const keep = useSetAtom(keepNoteAtom)
  const open = useAtomValue(useMemo(() => openNotesOfAtom(owner), [owner]))

  // Once closed it holds on to what it showed, until it has faded out.
  const [view, setView] = useState(open)
  if (open && open !== view) setView(open)
  const ids = view?.ids
  const found = useMemo(() => notes.filter(({ id }) => ids?.includes(id)).sort(stackOrder(muted)), [notes, ids, muted])
  const [held, setHeld] = useState(found)
  if (found.length > 0 && found !== held) setHeld(found)
  const stack = found.length > 0 ? found : held
  const note = stack.length === 1 ? stack[0] : stack.find(({ id }) => id === view?.note?.id)
  const draft = view?.draft
  const asked = view?.explained
  const explained = asked && note?.id === asked.id && note.etag === asked.etag ? asked : undefined

  const gone = open?.mode === 'read' && found.length === 0
  const error = open?.error
  useEffect(() => {
    if (!gone) return
    if (error) toast.error(error)
    close()
  }, [gone, error, close])

  // It closes with its charts, as on a move to another page.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      setOpen(shown => (shown?.owner === owner ? null : shown))
    }
  }, [owner, setOpen])

  const popup = useRef<HTMLDivElement>(null)
  const onFocus = useKeptFocus(popup, open !== null)
  // It keeps the shape it opened in: another would remount a form or note mid-save, and free its buttons.
  const isMobile = useIsMobile()
  const [mobile, setMobile] = useState(isMobile)
  if (open === null && mobile !== isMobile) setMobile(isMobile)
  const returnFocus = useReturnFocus(open?.from)

  // A new object for each marker pressed: Base UI places the popover again only when the anchor changes.
  const from = view?.from
  const anchor = useMemo(() => pinned(from) ?? CENTRE, [from])

  // None of these act while it fades out, when its buttons still take clicks and keys.
  const show = (next: Partial<OpenNotes>) => {
    if (open) setOpen({ ...open, error: undefined, ...next })
  }
  // Where the note is from its marker, which its answer keeps to.
  const [side, setSide] = useState<Side>()
  const explain = ({ id, etag }: Annotation, compared: Compared) => {
    trackFeature({ featureId: 'chart.explain', featureName: 'Why did this move?' }, { openedFrom: 'note' })
    // Before the note with its button is hidden, which leaves the keyboard nowhere.
    popup.current?.focus()
    setSide(popup.current?.dataset.side as Side | undefined)
    show({ explained: { id, etag, ...compared } })
  }
  const openNearby = (id: string) => {
    if (!open || id === explained?.id) return show({ explained: undefined })
    // Done with the first one, which the page's URL can link to.
    close()
    setOpen({ owner, ids: [id], mode: 'read', from: open.from })
  }
  const leaveForm = () => {
    if (ids?.length) show({ mode: 'read', draft: undefined })
    else close()
  }

  // On screen its chip says that a note was saved. A screen reader has to be told, and everyone of one without a chip,
  // whose toast it reads out as well.
  const [saves, setSaves] = useState(0)
  const tellSaved = (unseen?: Unseen) => {
    if (!mounted.current) return
    if (unseen) toast.success(i18n._(SAVED_UNSEEN[unseen]))
    else setSaves(count => count + 1)
  }

  const saveNew = async (written: NoteDraft) => {
    if (!open) return
    close()
    // Whether the reader opened another while it saved, even one closed since.
    let movedOn = false
    const unsubscribe = store.sub(openNotesAtom, () => {
      if (store.get(openNotesAtom)) movedOn = true
    })
    try {
      tellSaved(await annotations.create(written))
    } catch (err) {
      // It comes back as written, unless another has opened since or its charts are gone.
      if (mounted.current && !movedOn) setOpen({ ...open, error: rpcErrorMessage(err, saveFailed()) })
      else handBack(err, written, timeZone)
    } finally {
      unsubscribe()
    }
  }

  const saveEdit = async (edited: ReadNote, written: NoteDraft) => {
    if (!open) return
    const editing = { ...open, error: undefined }
    setOpen(editing)
    try {
      tellSaved(await annotations.update(edited, written, FORM_FIELDS))
      if (store.get(openNotesAtom) === editing) setOpen({ ...editing, mode: 'read', draft: undefined })
    } catch (err) {
      if (store.get(openNotesAtom) !== editing) handBack(err, written, timeZone)
      else if (errorReason(err) === 'ANNOTATION_CHANGED') setOpen({ ...editing, changed: true })
      else setOpen({ ...editing, error: rpcErrorMessage(err, saveFailed()) })
    }
  }

  // A write to the note that is shown, which goes on showing meanwhile and then says why it failed.
  const write = async (run: () => Promise<void>, failed: string) => {
    if (!open) return
    const reading = { ...open, error: undefined }
    setOpen(reading)
    try {
      await run()
    } catch (err) {
      if (store.get(openNotesAtom) === reading) setOpen({ ...reading, error: rpcErrorMessage(err, failed) })
      else toastRPCError(err, failed)
    }
  }

  const original = view?.mode === 'edit' ? view.note : undefined
  // As someone else left it, once that has refused this edit. The charts may not have it any more.
  const theirs = original && view?.changed ? notes.find(({ id }) => id === original.id) : undefined
  const typed = draft && view.initial && differs(draft, view.initial)

  const drawForm = (written: NoteDraft) => (
    <NoteForm
      title={original ? t`Edit note` : t`Add note`}
      sheet={mobile}
      // Anew for each change, or a screen reader would say the first alone.
      notice={
        view?.changed ? <ChangedNote key={theirs?.etag} note={theirs} failed={failed} timeZone={timeZone} /> : null
      }
      timeZone={timeZone}
      draft={written}
      stored={original && draftOf(original)}
      clientUri={original?.uriSetByClient ? original.uri : undefined}
      error={view?.error}
      onChange={changed => show({ draft: changed })}
      onSave={ready => {
        if (!original) return saveNew(ready)
        // The note the edit began from, or the one that has since been shown above it. While that one fails to load, it
        // is still the first, which the server refuses again: nobody has seen what this would replace.
        return saveEdit(view?.changed && !failed ? { id: original.id, etag: theirs?.etag ?? '' } : original, ready)
      }}
      onCancel={leaveForm}
    />
  )

  const drawNotes = () => {
    const add = canWrite ? (
      <Button
        variant={note ? 'ghost' : 'outline'}
        size="sm"
        className={note && QUIET}
        onClick={() => {
          // At the time of the first, or it would get a chip of its own beside theirs. A range from before the charts
          // has its chip where they start.
          const first = Math.min(...stack.map(each => startOf(each).getTime()))
          const start = new Date(Math.max(first, firstBucket.getTime()))
          show(formOf('compose', { ...emptyNote(start), chartQuery }))
        }}
      >
        <Plus aria-hidden />
        <Trans>Add note</Trans>
      </Button>
    ) : null
    if (!note) {
      return (
        <NoteList sheet={mobile} notes={stack} timeZone={timeZone} onOpen={each => show({ note: each })}>
          {add}
        </NoteList>
      )
    }
    return (
      <NoteView
        sheet={mobile}
        note={note}
        chart={{ ...range, granularity }}
        chartQuery={chartQuery}
        figure={figure}
        prefs={prefs}
        timeZone={timeZone}
        kept={kept.get(note.id)}
        error={view?.error}
        back={stack.length > 1 ? { count: stack.length, onClick: () => show({ note: undefined }) } : undefined}
        onExplain={compared => explain(note, compared)}
        onEdit={() => show({ note, ...formOf('edit', draftOf(note)) })}
        onKeep={() => keep(note)}
        onEnd={at =>
          write(async () => {
            await annotations.end(note, at)
            tellSaved()
          }, t`Couldn't end the note.`)
        }
        onRemove={() => write(() => annotations.remove(note), removal(note).failed)}
        canWrite={canWrite}
      >
        {add}
      </NoteView>
    )
  }

  // Esc leaves a form for the notes it was opened on, and a press outside keeps what was typed.
  const onOpenChange = (reason: Popover.Root.ChangeEventReason) => {
    if (reason === 'escape-key' && draft && ids?.length) leaveForm()
    else if (reason !== 'outside-press' || !typed) close()
  }
  const popupProps = {
    'data-pug-no-capture': true,
    // Never on an action: a chip's Enter, held down, would go on to press it.
    initialFocus: () => popup.current?.querySelector('textarea') ?? popup.current,
    finalFocus: () => !store.get(openNotesAtom) && returnFocus(),
    onFocus,
  }
  // The note stays as it is under its answer, hidden, so that the way back asks for nothing again.
  const body = view ? (
    <Fragment key={draft ? view.mode : note?.id}>
      <div hidden={explained !== undefined} className={PAGE}>
        {draft ? drawForm(draft) : drawNotes()}
      </div>
      {explained ? (
        <div className={PAGE}>
          <NoteAnswer
            annotationId={explained.id}
            chart={explained.chart}
            span={explained.span}
            annotations={annotations}
            onBack={() => show({ explained: undefined })}
            onOpenNote={openNearby}
          />
        </div>
      ) : null}
    </Fragment>
  ) : null

  return (
    // React bubbles a press in the drawer up to the dashboard tile its chart is in, which would select the tile.
    <div className="contents" onMouseDown={e => e.stopPropagation()}>
      <p aria-live="polite" className="sr-only print:hidden">
        {/* Anew for each, since the same words put back would not be read again. */}
        {saves > 0 ? (
          <span key={saves}>
            <Trans>Note saved</Trans>
          </span>
        ) : null}
      </p>
      {mobile ? (
        <Sheet open={open !== null} onOpenChange={(_open, { reason }) => onOpenChange(reason)}>
          {view ? (
            <SheetContent
              ref={popup}
              side="bottom"
              // Two tokens are for a page: on a sheet, --foreground is fainter than the text, which titles would be too,
              // and in dark --input is the sheet's own color, which leaves fields and buttons without an edge.
              className={cn(
                'max-h-[85dvh] outline-none [--foreground:var(--popover-foreground)] [--input:var(--border)]',
                explained && 'data-[side=bottom]:h-[85dvh]',
              )}
              // Its own says "Close" in every language.
              showCloseButton={false}
              {...popupProps}
            >
              {body}
              <SheetClose render={<Button variant="ghost" className="absolute top-3 right-3" size="icon-sm" />}>
                <CloseIcon />
              </SheetClose>
            </SheetContent>
          ) : null}
        </Sheet>
      ) : (
        <Popover.Root modal open={open !== null} onOpenChange={(_open, { reason }) => onOpenChange(reason)}>
          {view ? (
            <Popover.Portal>
              <Popover.Positioner
                anchor={anchor}
                side={(explained && side) ?? 'bottom'}
                // An answer is taller than most notes. Where its side has too little room for it, it grows over the marker:
                // on another side it would no longer be where the button was pressed, and a double click would close it.
                collisionAvoidance={explained && { side: 'shift', align: 'shift' }}
                sideOffset={8}
                collisionPadding={12}
                className="isolate z-50"
              >
                <Popover.Popup
                  ref={popup}
                  className={cn(
                    'relative flex max-h-(--available-height) w-96 origin-(--transform-origin) flex-col rounded-lg bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/14 outline-none duration-100 [--foreground:var(--popover-foreground)] [--input:var(--border)] data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95',
                    // As tall as an answer gets from the start: over its marker it would move as one lands.
                    explained && 'h-[min(48rem,var(--available-height))]',
                  )}
                  {...popupProps}
                >
                  {body}
                  <Popover.Close
                    render={
                      <Button
                        variant="ghost"
                        className="absolute top-3 right-3 dark:hover:bg-foreground/5"
                        size="icon-sm"
                      />
                    }
                  >
                    <CloseIcon />
                  </Popover.Close>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          ) : null}
        </Popover.Root>
      )}
    </div>
  )
})

interface Pressed {
  button: HTMLElement
  // The chart's rail or the page's list it is in, and all of the page's lists: one goes with its last note.
  notes: Element | null
  lists: Element[]
  left: number
  index: number
}

// Finds what was pressed to open the drawer, or its chart's note button nearest its place once it is gone, as a deleted
// note's chip is. The Notes page goes on to another of its lists from one without any left.
const useReturnFocus = (from: HTMLElement | undefined) => {
  const pressed = useRef<Pressed>(undefined)
  useEffect(() => {
    if (!from?.isConnected) return
    const notes = from.closest('[data-chart-notes], [data-note-buttons]')
    const lists = [...document.querySelectorAll('[data-note-buttons]')]
    const index = noteButtons(notes).findIndex(button => button === from)
    pressed.current = { button: from, notes, lists, left: from.offsetLeft, index: Math.max(index, 0) }
  }, [from])
  return () => {
    if (!pressed.current) return false
    const { button, notes, lists, left, index } = pressed.current
    if (button.isConnected) return button
    return nearestNoteButton(notes, left, index) ?? nextListButton(lists, notes) ?? false
  }
}

// The text went with the form, so the toast hands it back, for long enough to copy: with the link, unless the text has
// it, and with when it was to be.
const handBack = (err: unknown, draft: NoteDraft, timeZone: string) => {
  const { text, uri } = draft
  const link = uri && uri !== firstHttpsUrl(text) ? [uri] : []
  const description = (
    <span className="whitespace-pre-wrap text-muted-foreground" data-pug-no-capture>
      {[text, ...link, formatWhen(draft, timeZone)].join('\n')}
    </span>
  )
  toastRPCError(err, saveFailed(), { description, duration: 15_000 })
}

// Where what was pressed is now, which stays put in its chart, scrolled with it, once it's gone. A note a link opened
// has nothing pressed, and opens a quarter of the way down the middle of the window.
const pinned = (from: HTMLElement | undefined) => {
  if (!from?.isConnected) return undefined
  const base = from.offsetParent ?? document.documentElement
  let at = from.getBoundingClientRect()
  let was = base.getBoundingClientRect()
  return {
    contextElement: base,
    getBoundingClientRect: () => {
      const now = base.getBoundingClientRect()
      if (from.isConnected) {
        at = from.getBoundingClientRect()
        was = now
      }
      return DOMRect.fromRect({ x: at.x - was.x + now.x, y: at.y - was.y + now.y, width: at.width, height: at.height })
    },
  }
}
const CENTRE = {
  getBoundingClientRect: () =>
    DOMRect.fromRect({ x: window.innerWidth / 2, y: window.innerHeight / 4, width: 0, height: 0 }),
}

const intoView = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' })

// Why an edit was refused: the note as it is now, or no more than that it changed where the charts don't have it, or
// failed to load it.
function ChangedNote({ note, failed, timeZone }: { note?: Annotation; failed: boolean; timeZone: string }) {
  const body = note && splitNote(note.text).body
  return (
    // The margin is the form's title, which keeps it clear of the drawer's close button.
    <div ref={intoView} className="flex scroll-mt-20 flex-col gap-2 rounded-lg border p-2.5">
      <FieldError>
        {failed
          ? t`This note changed since you opened it, but the change couldn't be loaded. Your edit is below: save again to retry.`
          : t`This note changed since you opened it. Your edit is below: save again to replace it.`}
      </FieldError>
      {note ? <NoteSummary note={note} timeZone={timeZone} /> : null}
      {body ? <NoteText text={body} /> : null}
      {note ? <NoteSite uri={note.uri} uriSetByClient={note.uriSetByClient} /> : null}
    </div>
  )
}

// The notes of a stack, each of which opens in place. children is what can be done with them all.
function NoteList({
  sheet,
  notes,
  timeZone,
  onOpen,
  children,
}: {
  sheet: boolean
  notes: Annotation[]
  timeZone: string
  onOpen: (note: Annotation) => void
  children: ReactNode
}) {
  const starts = notes.map(startOf).sort((a, b) => a.getTime() - b.getTime())
  const first = fmtDay(starts[0], timeZone)
  const last = fmtDay(starts[starts.length - 1], timeZone)
  return (
    <>
      <div className="pr-8">
        <NoteTitle sheet={sheet} className="font-normal">
          {countNotes(notes.length)}
        </NoteTitle>
        <NoteDescription sheet={sheet}>{first === last ? first : t`${first} to ${last}`}</NoteDescription>
      </div>
      <ul className="-mx-2 flex flex-col gap-1">
        {notes.map(note => (
          <li key={note.id}>
            <button
              type="button"
              className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => onOpen(note)}
            >
              <NoteSummary note={note} timeZone={timeZone} titleClassName="line-clamp-2 text-[13px]" />
            </button>
          </li>
        ))}
      </ul>
      {children ? <div className="flex">{children}</div> : null}
    </>
  )
}

// The time, and again at each whole minute while on.
const useNow = (on: boolean) => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setNow(new Date()), MINUTE_MS - (Date.now() % MINUTE_MS))
    return () => clearTimeout(timer)
  }, [on, now])
  return now
}

const PUG_LINK = cn(LINK, 'flex h-6 items-center')

// What pug counted for a note it wrote, on the pages that can show it.
function PugNoteLinks({ note, timeZone }: { note: Annotation; timeZone: string }) {
  const { events, insights } = noteLinks(note, timeZone)
  if (!events && !insights) return null

  const from = { noteKind: noteKind(note.origin) }
  return (
    <div className="flex flex-wrap gap-x-4 text-xs">
      {events ? (
        <ListLink
          to={events}
          className={PUG_LINK}
          onClick={() => trackFeature({ featureId: 'notes.see_events', featureName: 'See note events' }, from)}
        >
          <Trans>See events</Trans>
        </ListLink>
      ) : null}
      {insights ? (
        <ProjectLink
          href={insights}
          state={chartEntry()}
          className={PUG_LINK}
          onClick={() => trackFeature({ featureId: 'notes.open_insights', featureName: 'Open note in Insights' }, from)}
        >
          <Trans>Open in Insights</Trans>
        </ProjectLink>
      ) : null}
      {countsNextSteps(note) ? <PickGoals className="flex h-6 items-center" /> : null}
    </div>
  )
}

function NoteView({
  sheet,
  note,
  chart,
  chartQuery,
  figure,
  prefs,
  timeZone,
  kept = 0,
  error,
  back,
  onExplain,
  onEdit,
  onKeep,
  onEnd,
  onRemove,
  canWrite,
  children,
}: {
  sheet: boolean
  note: Annotation
  // What its chart draws, for a link to it.
  chart: { from: Date; to: Date; granularity: Granularity | undefined }
  // What that chart was drawn from, and what its page calls the figure. A page of notes has neither.
  chartQuery?: InsightQuerySpec
  figure?: GivenFigure
  // Which notes its page shows.
  prefs: NotesPrefs
  timeZone: string
  // When someone last said here that it still runs, in ms.
  kept?: number
  error?: string
  // To the stack it was opened from.
  back?: { count: number; onClick: () => void }
  onExplain: (compared: Compared) => void
  onEdit: () => void
  onKeep: () => void
  onEnd: (at: Date) => Promise<void>
  onRemove: () => Promise<void>
  canWrite: boolean
  children: ReactNode
}) {
  const { copied, copy } = useCopyToClipboard()
  const [armed, setArmed] = useState(false)
  const removeButton = useTakeBack(armed, () => setArmed(false))
  // One write at a time: an edit begun while the note ends would put back what it was.
  const [busy, setBusy] = useState(false)
  const waits = { disabled: busy, focusableWhenDisabled: true, className: 'aria-disabled:opacity-50' }
  const run = async (write: () => Promise<void>) => {
    setBusy(true)
    await write()
    setBusy(false)
  }

  const now = useNow(note.ongoing)
  const start = startOf(note)
  const mayEnd = canWrite && note.ongoing
  // From where it started, an ongoing note ends however long it ran: the server holds no 400 days to that (rangeCapped).
  const problem = rangeError(start, floorToMinute(now), false)
  // Whether to say why it can't end: a finger and the keyboard don't get the button's title.
  const [explained, setExplained] = useState(false)
  // Whoever wrote or changed it last knew that it runs.
  const lastKnown = Math.max(start.getTime(), note.updateTime ? timestampMs(note.updateTime) : 0, kept)
  const asks = mayEnd && now.getTime() - lastKnown >= STILL_RUNNING_AFTER_MS

  const pugWrote = isPugOrigin(note.origin)
  const counted = pugTitle(note)
  // A note of pug's that this build can't word is one line of text, whose first sentence says what happened: all of it
  // for a new page, whose path may hold ". ".
  const first = note.origin === Origin.PAGE_LAUNCH ? /^(.+)\.$/ : /^(.+?)\.(?: |$)/
  const { title, body } = splitNote(pugWrote ? note.text.replace(first, '$1\n') : note.text)
  const { events: saved } = useSavedEvents(hasSavedEvent(note.chartQuery))
  const chartHref = noteChartHref(note, timeZone, saved)
  const nameOf = useEventNamer()
  const writtenOn = note.chartQuery && chartQueryLabel(note.chartQuery, nameOf)
  const { name: remove, sure } = removal(note)
  return (
    <>
      {back ? (
        <Button variant="ghost" size="xs" className={cn(QUIET, '-ml-2 self-start')} onClick={back.onClick}>
          <ArrowLeft aria-hidden />
          <span>{plural(back.count, { other: 'Back to # notes' })}</span>
        </Button>
      ) : null}
      <div className="flex gap-2">
        <NoteChip note={note} />
        <div className="flex min-w-0 flex-1 flex-col gap-3 pt-0.5 text-[13px]">
          <div>
            <NoteTitle sheet={sheet} translate={translateOf(note)} className="pr-8 font-normal break-words">
              {counted ? <TitleText note={note} /> : markUp(title)}
            </NoteTitle>
            <NoteDescription sheet={sheet}>{formatNoteWhen(note, timeZone, now)}</NoteDescription>
          </div>
          <PugNoteRows note={note} timeZone={timeZone} />
          {body && !counted ? <NoteText text={body} className="space-y-2 text-pretty" /> : null}
          <PugNoteLinks note={note} timeZone={timeZone} />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              {pugWrote ? (
                <img src="/logo.svg" alt="" className="size-4" />
              ) : (
                <Suspense fallback={<span className="size-4 shrink-0" />}>
                  <IdentityAvatar id={noteAuthor(note)} className="size-4 rounded-full" />
                </Suspense>
              )}
              <span translate="no" className="truncate">
                {noteByline(note)}
              </span>
            </span>
            <CategoryName category={note.category} />
            <NoteSite uri={noteUri(note)} uriSetByClient={note.uriSetByClient} />
          </div>
          {writtenOn ? (
            <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
              <p className="min-w-0 break-words">
                <Trans>
                  Written on: <span translate="no">{writtenOn}</span>
                </Trans>
              </p>
              {chartHref ? (
                <ProjectLink href={chartHref} state={chartEntry()} className={cn(LINK, 'flex h-6 items-center')}>
                  <Trans>Open chart</Trans>
                </ProjectLink>
              ) : null}
            </div>
          ) : null}
          {/* The last of what is read, since an answer can take more lines than were held for it. */}
          <NoteComparisonRows
            note={note}
            chart={chartQuery}
            figure={figure}
            prefs={prefs}
            timeZone={timeZone}
            now={now}
            onExplain={onExplain}
          />
          {mayEnd ? (
            <div className="flex flex-wrap items-center gap-2">
              {asks ? (
                <p className="mr-auto">
                  <Trans>Still running?</Trans>
                </p>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                {...waits}
                aria-disabled={busy || problem !== undefined}
                title={problem}
                onClick={() => {
                  const at = floorToMinute(new Date())
                  if (rangeError(start, at, false)) setExplained(true)
                  else void run(() => onEnd(at))
                }}
              >
                <Trans>End now</Trans>
              </Button>
              {asks ? (
                <Button variant="ghost" size="sm" className="dark:hover:bg-foreground/5" onClick={onKeep}>
                  <Trans>Keep going</Trans>
                </Button>
              ) : null}
            </div>
          ) : null}
          <FieldError>{(explained && problem) || error}</FieldError>
        </div>
      </div>
      <div className="-mx-4 -mb-4 flex flex-wrap items-center gap-1 border-t px-2 py-2">
        {canWrite && !pugWrote ? (
          <Button variant="ghost" size="sm" {...waits} className={cn(QUIET, waits.className)} onClick={onEdit}>
            <Trans>Edit</Trans>
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className={QUIET}
          onClick={() => copy(noteLinkHref(window.location.href, note.id, chart))}
        >
          {copied ? t`Copied` : t`Copy link`}
        </Button>
        {canWrite ? (
          <Button
            ref={removeButton}
            variant={armed ? 'destructive' : 'ghost'}
            size="sm"
            {...waits}
            className={cn(!armed && QUIET, waits.className)}
            onClick={() => {
              if (armed) void run(onRemove)
              else setArmed(true)
            }}
            onBlur={() => setArmed(false)}
            onMouseLeave={() => setArmed(false)}
          >
            {armed ? sure : remove}
          </Button>
        ) : null}
        {children ? <div className="ml-auto">{children}</div> : null}
      </div>
    </>
  )
}
