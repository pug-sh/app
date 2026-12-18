import { timestampDate } from '@bufbuild/protobuf/wkt'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { ArrowLeft, Plus } from 'lucide-react'
import { type ComponentType, lazy, memo, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import type { NoteDraft } from '@/data/annotations.atoms'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useIsMobile } from '@/hooks/use-mobile'
import { noteLinkHref } from '@/lib/note-link'
import { toastRPCError } from '@/lib/rpc-error'
import { markUp, NoteText } from './annotation-note'
import type { ChartAnnotations } from './annotations-context'
import { fmtDay } from './helpers'
import { NoteChip } from './note-chip'
import { NoteSummary } from './note-summary'
import { formatNoteWhen, formatWhen, noteAuthor, splitNote, usualBurst } from './note-text'
import { closeNotesAtom, type OpenNotes, openNotesAtom, openNotesOfAtom } from './notes-drawer-state'
import { stackOrder } from './rail-layout'

// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500
const SAVE_FAILED = "Couldn't save the note."

// Loaded with the first note opened: its artwork is larger than the rest of this. Without it a note has only its
// author's name, so a chunk that fails to load breaks nothing.
const IdentityAvatar = lazy<ComponentType<{ id: string; className: string }>>(() =>
  import('@/components/identity-avatar').catch(() => ({ default: () => null })),
)

const startOf = ({ startTime }: Annotation) => (startTime ? timestampDate(startTime) : new Date(0))
// What removing a note is called: pug's own is only dismissed.
const removal = ({ origin }: Annotation) => (origin === Origin.BURST ? 'Dismiss' : 'Delete')

// What a click on the rail opens, for the charts of one AnnotationsProvider: a note, a stack's notes, or a form to
// write one. Rendered while closed too, or it would open without its transition.
export const NotesDrawer = memo(function NotesDrawer({ annotations }: { annotations: ChartAnnotations }) {
  const { owner, notes, range, granularity, timeZone, canWrite } = annotations
  const store = useStore()
  const setOpen = useSetAtom(openNotesAtom)
  const close = useSetAtom(closeNotesAtom)
  const open = useAtomValue(useMemo(() => openNotesOfAtom(owner), [owner]))

  // Once closed it holds on to what it showed, until it has faded out.
  const [view, setView] = useState(open)
  if (open && open !== view) setView(open)
  const ids = view?.ids
  const found = useMemo(() => notes.filter(({ id }) => ids?.includes(id)).sort(stackOrder), [notes, ids])
  const [held, setHeld] = useState(found)
  if (found.length > 0 && found !== held) setHeld(found)
  const stack = found.length > 0 ? found : held
  const note = stack.length === 1 ? stack[0] : stack.find(({ id }) => id === view?.note?.id)
  const draft = view?.draft

  const gone = open?.mode === 'read' && found.length === 0
  useEffect(() => {
    if (gone) close()
  }, [gone, close])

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
  // What was pressed can go with what it did, and the keyboard's focus with it. Base UI gives that to the drawer, but
  // only where the browser says that it left: Chrome does, and Firefox doesn't.
  useEffect(() => {
    if (open && document.activeElement === document.body) popup.current?.focus()
  })
  const isMobile = useIsMobile()
  const returnFocus = useReturnFocus(open?.from)

  // None of these act while it fades out, when its buttons still take clicks and keys.
  const show = (next: Partial<OpenNotes>) => {
    if (open) setOpen({ ...open, error: undefined, ...next })
  }
  const leaveForm = () => {
    if (ids?.length) show({ mode: 'read', draft: undefined })
    else close()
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
      await annotations.create(written)
    } catch (err) {
      // It comes back with the text, unless another has opened since or its charts are gone.
      if (mounted.current && !movedOn) setOpen({ ...open, error: SAVE_FAILED })
      else handBack(err, written.text)
    } finally {
      unsubscribe()
    }
  }

  const saveEdit = async (edited: Annotation, written: NoteDraft) => {
    if (!open) return
    const editing = { ...open, error: undefined }
    setOpen(editing)
    try {
      await annotations.update(edited, written)
      if (store.get(openNotesAtom) === editing) setOpen({ ...editing, mode: 'read', draft: undefined })
    } catch (err) {
      if (store.get(openNotesAtom) === editing) setOpen({ ...editing, error: SAVE_FAILED })
      else handBack(err, written.text)
    }
  }

  const remove = async (removed: Annotation) => {
    if (!open) return
    const reading = { ...open, error: undefined }
    setOpen(reading)
    try {
      await annotations.remove(removed)
    } catch (err) {
      const error = `Couldn't ${removal(removed).toLowerCase()} the note.`
      if (store.get(openNotesAtom) === reading) setOpen({ ...reading, error })
      else toastRPCError(err, error)
    }
  }

  const original = view?.mode === 'edit' ? view.note : undefined
  const typed = draft && draft.text.trim() !== (original?.text ?? '').trim()

  const drawForm = ({ start, text }: NoteDraft) => (
    <NoteForm
      title={original ? 'Edit note' : 'Add note'}
      when={formatWhen(start, timeZone)}
      text={text}
      error={view?.error}
      onChange={changed => show({ draft: { start, text: changed } })}
      onSave={written => (original ? saveEdit(original, { start, text: written }) : saveNew({ start, text: written }))}
      onCancel={leaveForm}
    />
  )

  const drawNotes = () => {
    const add = canWrite ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          // At the time of the first, or it would get a chip of its own beside theirs.
          const start = new Date(Math.min(...stack.map(each => startOf(each).getTime())))
          show({ mode: 'compose', draft: { text: '', start } })
        }}
      >
        <Plus aria-hidden />
        Add note
      </Button>
    ) : null
    if (!note) {
      return (
        <NoteList notes={stack} timeZone={timeZone} onOpen={each => show({ note: each })}>
          {add}
        </NoteList>
      )
    }
    return (
      <NoteView
        note={note}
        chart={{ ...range, granularity }}
        timeZone={timeZone}
        error={view?.error}
        back={stack.length > 1 ? { to: `${stack.length} notes`, onClick: () => show({ note: undefined }) } : undefined}
        onEdit={() => show({ mode: 'edit', note, draft: { text: note.text, start: startOf(note) } })}
        onRemove={() => remove(note)}
        canWrite={canWrite}
      >
        {add}
      </NoteView>
    )
  }

  return (
    // React bubbles a press in the drawer up to the dashboard tile its chart is in, which would select the tile.
    <div className="contents" onMouseDown={e => e.stopPropagation()}>
      <Sheet
        open={open !== null}
        onOpenChange={(_open, { reason }) => {
          // Esc leaves a form for the notes it was opened on, and a press outside keeps what was typed.
          if (reason === 'escape-key' && draft && ids?.length) leaveForm()
          else if (reason !== 'outside-press' || !typed) close()
        }}
      >
        {view ? (
          <SheetContent
            ref={popup}
            side={isMobile ? 'bottom' : 'right'}
            className="outline-none data-[side=bottom]:max-h-[85dvh]"
            data-pug-no-capture
            // Never on an action: a chip's Enter, held down, would go on to press it.
            initialFocus={() => popup.current?.querySelector('textarea') ?? popup.current}
            finalFocus={() => !store.get(openNotesAtom) && returnFocus()}
          >
            <div key={draft ? view.mode : note?.id} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
              {draft ? drawForm(draft) : drawNotes()}
            </div>
          </SheetContent>
        ) : null}
      </Sheet>
    </div>
  )
})

// Finds what was pressed to open the drawer, or the rail's button nearest its place once it is gone, as a deleted note's
// chip is.
const useReturnFocus = (from: HTMLElement | undefined) => {
  const pressed = useRef<{ button: HTMLElement; rail: Element | null; left: number }>(undefined)
  useEffect(() => {
    if (from?.isConnected) {
      pressed.current = { button: from, rail: from.closest('[role="toolbar"]'), left: from.offsetLeft }
    }
  }, [from])
  return () => {
    if (!pressed.current) return false
    const { button, rail, left } = pressed.current
    if (button.isConnected) return button
    const distance = (other: HTMLElement) => Math.abs(other.offsetLeft - left)
    const others = [...(rail?.querySelectorAll('button') ?? [])]
    return others.sort((a, b) => distance(a) - distance(b)).at(0) ?? false
  }
}

// The text went with the form, so the toast hands it back, for long enough to copy.
const handBack = (err: unknown, text: string) => {
  const description = (
    <span className="whitespace-pre-wrap text-muted-foreground" data-pug-no-capture>
      {text}
    </span>
  )
  toastRPCError(err, SAVE_FAILED, { description, duration: 15_000 })
}

const Alert = ({ children }: { children?: string }) =>
  children ? (
    <p role="alert" className="text-destructive">
      {children}
    </p>
  ) : null

// The notes of a stack, each of which opens in place. children is what can be done with them all.
function NoteList({
  notes,
  timeZone,
  onOpen,
  children,
}: {
  notes: Annotation[]
  timeZone: string
  onOpen: (note: Annotation) => void
  children: ReactNode
}) {
  const starts = notes.map(startOf).sort((a, b) => a.getTime() - b.getTime())
  const days = new Set([starts[0], starts[starts.length - 1]].map(start => fmtDay(start, timeZone)))
  return (
    <>
      <div className="pr-8">
        <SheetTitle className="font-normal">{notes.length} notes</SheetTitle>
        <SheetDescription>{[...days].join(' to ')}</SheetDescription>
      </div>
      <ul className="-mx-2 flex flex-col gap-1">
        {notes.map(note => (
          <li key={note.id}>
            <button
              type="button"
              className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => onOpen(note)}
            >
              <NoteSummary note={note} timeZone={timeZone} titleClassName="line-clamp-2" />
            </button>
          </li>
        ))}
      </ul>
      {children ? <div className="flex">{children}</div> : null}
    </>
  )
}

function NoteView({
  note,
  chart,
  timeZone,
  error,
  back,
  onEdit,
  onRemove,
  canWrite,
  children,
}: {
  note: Annotation
  // What its chart draws, for a link to it.
  chart: { from: Date; to: Date; granularity: Granularity | undefined }
  timeZone: string
  error?: string
  // To the stack it was opened from.
  back?: { to: string; onClick: () => void }
  onEdit: () => void
  onRemove: () => Promise<void>
  canWrite: boolean
  children: ReactNode
}) {
  const { copied, copy } = useCopyToClipboard()
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const burst = note.origin === Origin.BURST
  const { title, body } = splitNote(note.text)
  const usual = usualBurst(note)
  const author = noteAuthor(note)
  return (
    <>
      <div className="flex flex-col gap-2 pr-8">
        {back ? (
          <Button variant="ghost" size="xs" className="-ml-2 self-start text-muted-foreground" onClick={back.onClick}>
            <ArrowLeft aria-hidden />
            Back to {back.to}
          </Button>
        ) : null}
        <div className="flex gap-2">
          <NoteChip note={note} />
          <SheetTitle className="min-w-0 font-normal break-words">{markUp(title)}</SheetTitle>
        </div>
        <div className="flex items-center gap-2 text-muted-foreground">
          {burst ? (
            <img src="/logo.svg" alt="" className="size-5" />
          ) : (
            <Suspense fallback={<span className="size-5 shrink-0" />}>
              <IdentityAvatar id={author} className="size-5 rounded-full" />
            </Suspense>
          )}
          <span className="min-w-0 truncate">{author}</span>
          <SheetDescription className="shrink-0">{formatNoteWhen(note, timeZone)}</SheetDescription>
        </div>
      </div>
      {body ? <NoteText text={body} className="space-y-2" /> : null}
      {usual ? <p className="text-muted-foreground">{usual}</p> : null}
      <Alert>{error}</Alert>
      <div className="flex flex-wrap gap-2">
        {canWrite && !burst ? (
          <Button variant="outline" size="sm" onClick={onEdit}>
            Edit
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => copy(noteLinkHref(window.location.href, note.id, chart))}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        {canWrite ? (
          <Button
            variant={armed ? 'destructive' : 'outline'}
            size="sm"
            disabled={busy}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
            onClick={async () => {
              if (!armed) return setArmed(true)
              setBusy(true)
              await onRemove()
              setBusy(false)
            }}
            onBlur={() => setArmed(false)}
            onMouseLeave={() => setArmed(false)}
          >
            {armed ? `${removal(note)}?` : removal(note)}
          </Button>
        ) : null}
        {children}
      </div>
    </>
  )
}

function NoteForm({
  title,
  when,
  text,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  title: string
  when: string
  text: string
  error?: string
  onChange: (text: string) => void
  onSave: (text: string) => Promise<void>
  onCancel: () => void
}) {
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // The drawer only puts the focus in as it opens.
  useEffect(() => {
    const textarea = box.current
    textarea?.focus({ preventScroll: true })
    textarea?.setSelectionRange(textarea.value.length, textarea.value.length)
  }, [])
  const trimmed = text.trim()

  const save = async () => {
    if (!trimmed || busy) return
    setBusy(true)
    await onSave(trimmed)
    setBusy(false)
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="pr-8">
        <SheetTitle className="font-normal">{title}</SheetTitle>
        <SheetDescription>{when}</SheetDescription>
      </div>
      <Textarea
        ref={box}
        aria-label="Note"
        placeholder="What happened? Link the tweet, launch or campaign. Supports Markdown."
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        readOnly={busy}
        value={text}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void save()
          }
        }}
      />
      <Alert>{error}</Alert>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={!trimmed || busy}
          focusableWhenDisabled
          className="aria-disabled:opacity-50"
        >
          Save
        </Button>
      </div>
    </form>
  )
}
