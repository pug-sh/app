import { create } from '@bufbuild/protobuf'
import { durationMs } from '@bufbuild/protobuf/wkt'
import { Trans } from '@lingui/react/macro'
import { type Annotation, AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Finding, Hypothesis, NearbyNote } from '@/api/genproto/shared/findings/v1/findings_pb'
import { TwemojiImg, TwemojiText } from '@/components/twemoji-img'
import { type NotesPrefs, showsNote } from '@/data/notes-prefs.atoms'
import { formatCount } from '@/lib/intl'
import { noteEmoji } from '@/lib/note-categories'
import { formatSpan } from '../charts/note-ranges'
import { formatNoteWhen, noteTitle } from '../charts/note-text'
import { CHIP_ICON } from '../charts/rail-layout'
import { labelOf } from './explain-rows'

// How many notes show at first.
const SHOWN = 3

// The notes around part of a chart, those that may explain its change first, without any that prefs hide. onOpen opens one
// that the chart has. Each has an emoji alone, never the icon of the site it links to: asking for that would tell the site
// that someone is reading.
export function NearbyNotes({
  finding,
  notes,
  prefs,
  all,
  timeZone,
  askedOn,
  onOpen,
}: {
  finding: Finding
  notes: Annotation[]
  prefs: NotesPrefs
  all: boolean
  timeZone: string
  // The note whose days these are, if they are one's. It is a note nearby only where it may explain them, and then
  // whatever prefs hide, as it is open.
  askedOn?: string
  onOpen: (id: string) => void
}) {
  const { hypotheses } = finding
  const heldNote = (id: string) => notes.find(note => note.id === id)
  const guessOf = ({ annotationId }: NearbyNote) => hypotheses.find(each => each.annotationId === annotationId)
  // One that the chart doesn't have, as from before its first day, comes without who wrote it.
  const nearby = finding.nearby.filter(near => {
    const { annotationId, category } = near
    return annotationId === askedOn ? guessOf(near) : showsNote(heldNote(annotationId) ?? { category }, prefs)
  })
  const sorted = [...nearby].sort((a, b) => Number(!guessOf(a)) - Number(!guessOf(b)))
  // A long window can have more notes around it than a finding lists, and of those it has only a sentence with the title.
  const unlisted = hypotheses.filter(
    ({ annotationId }) =>
      !finding.nearby.some(near => near.annotationId === annotationId) &&
      (annotationId === askedOn || showsNote(heldNote(annotationId) ?? {}, prefs)),
  )
  if (nearby.length === 0 && unlisted.length === 0) return null

  return (
    <div className="flex flex-col gap-1 text-xs">
      <h3 className="font-medium tracking-wider text-muted-foreground uppercase">
        <Trans>Notes nearby</Trans>
      </h3>
      <ul className="-mx-2 flex flex-col gap-1">
        {unlisted.map(({ annotationId, text }) => (
          <li key={annotationId} className="px-2 py-1.5">
            <TwemojiText>{text}</TwemojiText>
          </li>
        ))}
        {(all ? sorted : sorted.slice(0, SHOWN)).map(near => {
          const { annotationId: id, title: text, emoji, category, startTime, endTime, ongoing } = near
          const held = heldNote(id)
          const note = held ?? create(AnnotationSchema, { text, emoji, category, startTime, endTime, ongoing })
          const guess = guessOf(near)
          const summary = (
            <span className="flex gap-2">
              <span className="flex h-5 shrink-0 items-center">
                <TwemojiImg emoji={noteEmoji(note)} size={CHIP_ICON} />
              </span>
              <span className="min-w-0">
                <span translate="no" className="block text-[13px] leading-5 break-words">
                  <TwemojiText>{noteTitle(note)}</TwemojiText>
                </span>
                <span className="block text-muted-foreground">{formatNoteWhen(note, timeZone)}</span>
                {guess ? (
                  <span className="block">
                    <Guess finding={finding} near={near} guess={guess} />
                  </span>
                ) : null}
              </span>
            </span>
          )
          return (
            <li key={id}>
              {held ? (
                <button
                  type="button"
                  className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => onOpen(id)}
                >
                  {summary}
                </button>
              ) : (
                <div className="px-2 py-1.5">{summary}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// How much the value moved that a guess goes by: the finding's lead, or else one of the values it lists.
const movedBy = ({ observed }: Finding, { property, value }: Hypothesis) => {
  const listed = observed?.dimensions.find(each => each.property === property)?.values ?? []
  const lead = observed?.lead?.property === property ? [observed.lead.value] : []
  return [...lead, ...listed].find(each => each?.value === value)?.change
}

const wholeNumber = (change: number) => formatCount(Math.round(Math.abs(change)))

// How a note may explain the change: by a value that accounts for most of it, or else by when the note started. It never
// says more than "may".
function Guess({ finding, near: { beforeWindow }, guess }: { finding: Finding; near: NearbyNote; guess: Hypothesis }) {
  const { property, value, text } = guess
  const change = finding.observed?.change ?? 0
  const part = property ? movedBy(finding, guess) : undefined
  if (part !== undefined) {
    const label = labelOf(property, value)
    const keep = value ? 'no' : undefined
    const moved = wholeNumber(part)
    const whole = wholeNumber(change)
    return change > 0 ? (
      <Trans>
        May explain the rise: <span translate={keep}>{label}</span> accounts for {moved} of the {whole} more.
      </Trans>
    ) : (
      <Trans>
        May explain the drop: <span translate={keep}>{label}</span> accounts for {moved} of the {whole} fewer.
      </Trans>
    )
  }
  if (!property && beforeWindow) {
    const ago = formatSpan(durationMs(beforeWindow))
    return change > 0 ? (
      <Trans>May explain the rise: it started {ago} before.</Trans>
    ) : (
      <Trans>May explain the drop: it started {ago} before.</Trans>
    )
  }
  // One that a later server goes by something else for.
  return <TwemojiText>{text}</TwemojiText>
}
