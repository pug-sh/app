import { create } from '@bufbuild/protobuf'
import { type Duration, durationMs, type Timestamp, timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type Annotation, AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Finding, Hypothesis } from '@/api/genproto/shared/findings/v1/findings_pb'
import { TwemojiImg, TwemojiText } from '@/components/twemoji-img'
import { type NotesPrefs, showsNote } from '@/data/notes-prefs.atoms'
import { formatCount } from '@/lib/intl'
import { noteEmoji } from '@/lib/note-categories'
import { TitleText } from '../charts/annotation-note'
import { formatSpan, HOUR_MS, MINUTE_MS } from '../charts/note-ranges'
import { formatNoteWhen, noteTitle } from '../charts/note-text'
import { pugTitleParts } from '../charts/pug-note'
import { CHIP_ICON } from '../charts/rail-layout'
import { labelOf } from './explain-rows'
import { groupVersions, versionNote, versionTimes } from './explain-versions'

// How many show at first.
const SHOWN = 3

interface Row {
  // A note's id, or what a row of new versions says.
  key: string
  note: Annotation
  when: string
  // How far it was from the start of the window, in ms. The server puts notes and versions in order by that too.
  away: number
  guess?: Hypothesis
  beforeWindow?: Duration
}

const msOf = (time?: Timestamp) => (time ? timestampMs(time) : 0)

// What was around part of a chart: notes, and new versions as the note that pug would write about them. Those that may
// explain its change are first and then the nearest, without any that prefs hide. onOpen opens a note that the chart has.
// Each has an emoji alone, never the icon of the site it links to: asking for that would tell the site that someone is
// reading.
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
  // The note whose days these are, if they are one's. It is listed only where it may explain them, and then whatever
  // prefs hide, as it is open. The versions it is about never are.
  askedOn?: string
  onOpen: (id: string) => void
}) {
  const { hypotheses, releases, timeRange } = finding
  const heldNote = (id: string) => notes.find(note => note.id === id)
  const isListed = (id: string) => finding.nearby.some(near => near.annotationId === id)
  const away = (time?: Timestamp) => Math.abs(msOf(time) - msOf(timeRange?.from))

  const noteRows = finding.nearby.flatMap((near): Row[] => {
    const { annotationId: id, title: text, emoji, category, startTime, endTime, ongoing, beforeWindow } = near
    const guess = hypotheses.find(each => each.annotationId === id)
    const held = heldNote(id)
    // One that the chart doesn't have, as from before its first day, comes without who wrote it. If it is about new
    // versions its title doesn't say of what, but they do.
    const itsOwn = releases.filter(({ annotationId }) => annotationId === id)
    const versions = held ? undefined : groupVersions(itsOwn, timeZone).at(0)
    const known = held ?? (versions && versionNote(versions))
    if (id === askedOn ? !guess : !showsNote(known ?? { category }, prefs)) return []

    const note = known ?? create(AnnotationSchema, { text, emoji, category, startTime, endTime, ongoing })
    const when = versions ? versionTimes(versions, timeZone) : formatNoteWhen(note, timeZone)
    return [{ key: id, note, when, away: away(startTime), guess, beforeWindow }]
  })

  // A note about new versions stands for them.
  const others = releases.filter(({ annotationId: id }) => id !== askedOn && !isListed(id))
  const versionRows = groupVersions(others, timeZone).flatMap((versions): Row[] => {
    const note = versionNote(versions)
    if (!showsNote(note, prefs)) return []
    const when = versionTimes(versions, timeZone)
    const nearest = Math.min(...versions.map(({ latestTime }) => away(latestTime)))
    const ids = versions.map(({ annotationId }) => annotationId).filter(Boolean)
    const guess = hypotheses.find(({ annotationId }) => ids.includes(annotationId))
    return [{ key: `${noteTitle(note)} ${when}`, note, when, away: nearest, guess }]
  })

  const rows = [...noteRows, ...versionRows].sort((a, b) => Number(!a.guess) - Number(!b.guess) || a.away - b.away)
  // A long window can have more notes around it than a finding lists, and of those it has only a sentence with the title.
  // One about new versions has their row.
  const unlisted = hypotheses.filter(hypothesis => {
    const { annotationId: id } = hypothesis
    if (isListed(id) || versionRows.some(({ guess }) => guess === hypothesis)) return false
    return id === askedOn || showsNote(heldNote(id) ?? {}, prefs)
  })
  if (rows.length === 0 && unlisted.length === 0) return null

  return (
    <div className="flex flex-col gap-1 text-xs">
      <h3 className="font-medium tracking-wider text-muted-foreground uppercase">
        <Trans>Around that time</Trans>
      </h3>
      <ul className="-mx-2 flex flex-col gap-1">
        {unlisted.map(({ annotationId, text }) => (
          <li key={annotationId} className="px-2 py-1.5">
            <TwemojiText>{text}</TwemojiText>
          </li>
        ))}
        {(all ? rows : rows.slice(0, SHOWN)).map(({ key, note, when, guess, beforeWindow }) => {
          const summary = (
            <span className="flex gap-2">
              <span className="flex h-5 shrink-0 items-center">
                <TwemojiImg emoji={noteEmoji(note)} size={CHIP_ICON} />
              </span>
              <span className="min-w-0">
                <span
                  // TitleText keeps the name in a title of ours.
                  translate={pugTitleParts(note) ? undefined : 'no'}
                  className="block text-[13px] leading-5 break-words"
                >
                  <TitleText note={note} />
                </span>
                <span className="block text-muted-foreground">{when}</span>
                {guess ? (
                  <span className="block">
                    <Guess finding={finding} beforeWindow={beforeWindow} guess={guess} note={note} />
                  </span>
                ) : null}
              </span>
            </span>
          )
          return (
            <li key={key}>
              {heldNote(key) ? (
                <button
                  type="button"
                  className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => onOpen(key)}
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

// What a guess says that goes by when its note started. New versions go out instead, and of several the first did then.
// Pug looks for those every 15 minutes, so it says about when.
const BY_TIME = {
  rise: {
    note: (ago: string) => t`May explain the rise: it started ${ago} before.`,
    version: (ago: string) => t`May explain the rise: it went out about ${ago} before.`,
    versions: (ago: string) => t`May explain the rise: the first went out about ${ago} before.`,
  },
  drop: {
    note: (ago: string) => t`May explain the drop: it started ${ago} before.`,
    version: (ago: string) => t`May explain the drop: it went out about ${ago} before.`,
    versions: (ago: string) => t`May explain the drop: the first went out about ${ago} before.`,
  },
}

const kindOf = ({ details }: Annotation) => {
  if (details.case !== 'release') return 'note'
  const { target } = details.value
  return target.case === 'website' && target.value.versionCount > 1n ? 'versions' : 'version'
}

// A length of time to 5 minutes, or to the hour from an hour and a half on. Never none. Its row has the time that it
// counts from, mostly a quarter hour: to 10 minutes, 13:45 would be "about 10 minutes" before 14:00.
const roughly = (ms: number) => {
  const unit = ms < 90 * MINUTE_MS ? 5 * MINUTE_MS : HOUR_MS
  return Math.max(Math.round(ms / unit), 1) * unit
}

const wholeNumber = (change: number) => formatCount(Math.round(Math.abs(change)))

// How a note may explain the change: by a value that accounts for most of it, or else by when the note started. It never
// says more than "may".
function Guess({
  finding,
  beforeWindow,
  guess,
  note,
}: {
  finding: Finding
  beforeWindow?: Duration
  guess: Hypothesis
  note: Annotation
}) {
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
    const kind = kindOf(note)
    const before = durationMs(beforeWindow)
    const ago = formatSpan(kind === 'note' ? before : roughly(before))
    return BY_TIME[change > 0 ? 'rise' : 'drop'][kind](ago)
  }
  // One that a later server goes by something else for.
  return <TwemojiText>{text}</TwemojiText>
}
