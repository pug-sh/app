import { LinkIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { EmojiButton } from '@/components/emoji-picker/emoji-button'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { NoteDraft } from '@/data/annotations.atoms'
import { hasDefaultEmoji, NOTE_CATEGORIES, noteEmoji } from '@/lib/note-categories'
import { CategoryToggle } from './note-chip'
import { rangeCapped, rangeError } from './note-ranges'
import { firstHttpsUrl, formatWhen, linkProblem, toUri } from './note-text'
import { NoteTimeFields } from './note-time-fields'
import { ShortcodeTextarea } from './shortcode-suggest'

// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500

// Writes a note, new or not, in the notes drawer.
export function NoteForm({
  title,
  timeZone,
  draft,
  stored,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  title: string
  timeZone: string
  draft: NoteDraft
  // The note as the server has it, for an edit: what it lets a range keep.
  stored?: NoteDraft
  // Why the last save failed.
  error?: string
  onChange: (draft: NoteDraft) => void
  // With the draft as the server takes it.
  onSave: (draft: NoteDraft) => Promise<void>
  onCancel: () => void
}) {
  const { text, start, end, ongoing, emoji, category, uri } = draft
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const problemId = useId()
  // From the first save on: a link half typed isn't wrong yet.
  const [checked, setChecked] = useState(false)
  // Once someone writes the link, emptying it included, the text leaves it alone.
  const [linkWritten, setLinkWritten] = useState(false)
  const problem = checked ? linkProblem(uri) : ''
  const capped = rangeCapped(draft, stored)
  const endsWrong = end !== undefined && rangeError(start, end, capped) !== undefined
  // The drawer only puts the focus in as it opens.
  useEffect(() => {
    const textarea = box.current
    textarea?.focus({ preventScroll: true })
    textarea?.setSelectionRange(textarea.value.length, textarea.value.length)
  }, [])
  const trimmed = text.trim()

  const change = (changed: Partial<NoteDraft>) => {
    if (!busy) onChange({ ...draft, ...changed })
  }
  const save = async () => {
    if (!trimmed || busy) return
    if (endsWrong || linkProblem(uri)) {
      flushSync(() => setChecked(true))
      const wrong = [...(form.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])]
      if (!wrong.some(field => field === document.activeElement)) wrong.at(0)?.focus()
      return
    }
    setBusy(true)
    await onSave({ ...draft, text: trimmed, uri: toUri(uri) })
    setBusy(false)
  }

  return (
    <form
      ref={form}
      className="flex flex-col gap-4"
      // The browser would refuse a link in words of its own.
      noValidate
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        if (e.key !== 'Enter') return
        // Held down, it would go on to press what its first press opened or added.
        if (e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault()
        // React also sends up the keys pressed in the emoji picker, which is elsewhere on the page.
        if (!(e.metaKey || e.ctrlKey) || !e.currentTarget.contains(e.target as Node)) return
        e.preventDefault()
        void save()
      }}
    >
      <div className="pr-8">
        <SheetTitle className="font-normal">{title}</SheetTitle>
        <SheetDescription>{formatWhen({ start }, timeZone)}</SheetDescription>
      </div>
      <div className="flex items-start gap-2">
        <EmojiButton
          value={noteEmoji({ emoji, category, origin: Origin.PERSON })}
          category={category}
          onSelect={picked => change({ emoji: picked })}
        />
        <ShortcodeTextarea
          ref={box}
          aria-label="Note"
          placeholder="What happened? Link the tweet, launch or campaign. Supports Markdown."
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          readOnly={busy}
          value={text}
          onChange={written => {
            // The link is the text's, until someone writes it.
            const follows = !linkWritten && uri === firstHttpsUrl(text)
            change({ text: written, uri: follows ? firstHttpsUrl(written) : uri })
          }}
        />
      </div>
      <div role="group" aria-label="Category" className="flex flex-wrap gap-1.5">
        {NOTE_CATEGORIES.map(each => (
          <CategoryToggle
            key={each.category}
            category={each.category}
            picked={each.category === category}
            onClick={() => {
              change({
                category: each.category === category ? Category.UNSPECIFIED : each.category,
                // Another category's emoji goes with it, and one of the person's own stays.
                emoji: hasDefaultEmoji(draft) ? '' : emoji,
              })
            }}
          />
        ))}
      </div>
      <NoteTimeFields
        start={start}
        end={end}
        ongoing={ongoing}
        timeZone={timeZone}
        capped={capped}
        checked={checked}
        readOnly={busy}
        onChange={change}
      />
      <div className="flex flex-col gap-1.5">
        <InputGroup>
          <InputGroupInput
            type="url"
            aria-label="Link"
            aria-invalid={problem !== ''}
            aria-describedby={problem ? problemId : undefined}
            autoComplete="off"
            placeholder="https://"
            readOnly={busy}
            value={uri}
            onChange={e => {
              setLinkWritten(true)
              change({ uri: e.target.value })
            }}
          />
          <InputGroupAddon>
            <LinkIcon aria-hidden />
          </InputGroupAddon>
        </InputGroup>
        <FieldError id={problemId}>{problem}</FieldError>
      </div>
      <FieldError>{error}</FieldError>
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
