import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { LinkIcon, X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { useFavicon } from '@/components/domain-favicon'
import { EmojiButton } from '@/components/emoji-picker/emoji-button'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import type { NoteDraft } from '@/data/annotations.atoms'
import { useChartNamer } from '@/hooks/use-saved-events'
import { chartQueryLabel } from '@/lib/chart-query-label'
import { hasDefaultEmoji, NOTE_CATEGORIES, noteEmoji } from '@/lib/note-categories'
import { CategoryToggle } from './note-chip'
import { NoteDescription, NoteTitle } from './note-heading'
import { rangeCapped, rangeError } from './note-ranges'
import { firstHttpsUrl, formatWhen, iconSite, linkProblem, toUri } from './note-text'
import { NoteTimeFields } from './note-time-fields'
import { ShortcodeTextarea } from './shortcode-suggest'

// The longest note the server takes, in characters.
const MAX_NOTE_LENGTH = 500
// How long a link stays as it is before its site's icon is asked for, rather than each site typed on the way to it.
const LINK_SETTLES_MS = 400

// The site whose icon a note with this link draws. A link an app chose stays the app's until another takes its place,
// as on the server.
const siteToDraw = (link: string, clientUri = '') => {
  const uri = toUri(link)
  return iconSite({ uri, uriSetByClient: uri === toUri(clientUri) })
}

// Writes a note, new or not, in the notes drawer.
export function NoteForm({
  title,
  sheet,
  notice,
  timeZone,
  draft,
  stored,
  clientUri,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  title: string
  sheet: boolean
  // What to know before one goes on, above the fields.
  notice?: ReactNode
  timeZone: string
  draft: NoteDraft
  // The note as the server has it, for an edit: what it lets a range keep.
  stored?: NoteDraft
  // The link it has there, when an app chose it.
  clientUri?: string
  // Why the last save failed.
  error?: string
  onChange: (draft: NoteDraft) => void
  // With the draft as the server takes it.
  onSave: (draft: NoteDraft) => Promise<void>
  onCancel: () => void
}) {
  const { text, start, end, ongoing, emoji, category, uri, chartQuery } = draft
  const nameOf = useChartNamer(chartQuery)
  const chart = chartQuery && chartQueryLabel(chartQuery, nameOf)
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const problemId = useId()
  // One made from an answer begins with an empty line, for what only a person can know.
  const [asksWhy] = useState(!stored && text.startsWith('\n'))
  const whyId = useId()
  // From the first save on: a link half typed isn't wrong yet.
  const [checked, setChecked] = useState(false)
  // Once someone writes the link, emptying it included, the text leaves it alone.
  const [linkWritten, setLinkWritten] = useState(false)
  const problem = checked ? linkProblem(uri) : ''
  const [site, setSite] = useState(() => siteToDraw(uri, clientUri))
  useEffect(() => {
    const timer = setTimeout(() => setSite(siteToDraw(uri, clientUri)), LINK_SETTLES_MS)
    return () => clearTimeout(timer)
  }, [uri, clientUri])
  const icon = useFavicon(site) ?? undefined
  const capped = rangeCapped(draft, stored)
  const endsWrong = end !== undefined && rangeError(start, end, capped) !== undefined
  // The drawer only puts the focus in as it opens.
  useEffect(() => {
    const textarea = box.current
    const caret = asksWhy ? 0 : (textarea?.value.length ?? 0)
    textarea?.focus({ preventScroll: true })
    textarea?.setSelectionRange(caret, caret)
  }, [asksWhy])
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
        <NoteTitle sheet={sheet} className="font-normal">
          {title}
        </NoteTitle>
        <NoteDescription sheet={sheet}>{formatWhen({ start }, timeZone)}</NoteDescription>
      </div>
      {notice}
      {asksWhy ? (
        <p id={whyId} className="text-[13px] leading-5 text-muted-foreground">
          <Trans>If you know why, write it in the first line. It becomes the title.</Trans>
        </p>
      ) : null}
      <div className="flex items-start gap-2">
        <EmojiButton
          value={emoji || !icon ? noteEmoji({ emoji, category, origin: Origin.PERSON }) : ''}
          icon={icon}
          category={category}
          onSelect={picked => change({ emoji: picked })}
        />
        <ShortcodeTextarea
          ref={box}
          aria-label={t`Note`}
          aria-describedby={asksWhy ? whyId : undefined}
          placeholder={t`What happened? Link the tweet, launch or campaign. Supports Markdown.`}
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          readOnly={busy}
          value={text}
          onChange={written => {
            // The link is the text's, until someone writes it. One an app chose stays: the other addresses in the text
            // can be the app's too.
            const follows = !linkWritten && !clientUri && uri === firstHttpsUrl(text)
            change({ text: written, uri: follows ? firstHttpsUrl(written) : uri })
          }}
        />
      </div>
      <div role="group" aria-label={t`Category`} className="flex flex-wrap gap-1.5">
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
            aria-label={t`Link`}
            aria-invalid={problem !== ''}
            aria-describedby={problem ? problemId : undefined}
            autoComplete="off"
            // oxlint-disable-next-line pug/no-bare-text -- how every link starts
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
      {chart ? (
        <button
          type="button"
          aria-label={t`On: ${chart}, remove`}
          title={chart}
          className="group inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 self-start rounded-full border pr-2 pl-2.5 text-xs transition-colors outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={e => {
            change({ chartQuery: undefined })
            // Its focus goes with it. After a tap, a move to the text would open the phone's keyboard over the form.
            if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') box.current?.focus({ preventScroll: true })
          }}
        >
          <span className="truncate">
            <Trans>
              On: <span translate="no">{chart}</span>
            </Trans>
          </span>
          <X aria-hidden className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </button>
      ) : null}
      <FieldError>{error}</FieldError>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="dark:hover:bg-foreground/5"
          disabled={busy}
          onClick={onCancel}
        >
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={!trimmed || busy}
          focusableWhenDisabled
          className="aria-disabled:opacity-50"
        >
          <Trans>Save</Trans>
        </Button>
      </div>
    </form>
  )
}
