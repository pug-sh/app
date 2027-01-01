import { timestampDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { plural } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type CSSProperties, Fragment, type ReactNode } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TwemojiText } from '@/components/twemoji-img'
import { nameComma, sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { NoteIcon } from './note-chip'
import { formatSpan } from './note-ranges'
import { BLOCKS, MARKUP, noteByline, noteTitle, translateOf, withoutScheme } from './note-text'
import { pugTitle, pugTitleParts } from './pug-note'
import { PugNoteRows } from './pug-note-rows'

// Not bg-muted, which is the popover's own tone in dark.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const CODE = 'rounded bg-accent px-1 font-mono'
export const LINK = 'text-link underline-offset-4 hover:underline'

// One line of a note, with its Markdown and its emoji drawn.
export const markUp = (text: string): ReactNode[] => {
  const nodes: ReactNode[] = []
  let end = 0
  const addText = (until?: number) =>
    // oxlint-disable-next-line pug/no-bare-text -- a key
    nodes.push(<TwemojiText key={`text ${end}`}>{text.slice(end, until)}</TwemojiText>)
  for (const match of text.matchAll(MARKUP)) {
    const { code, label, href, url, bold, strong, struck, italic } = match.groups ?? {}
    const key = match.index
    addText(key)
    end = key + match[0].length

    if (code) {
      nodes.push(
        <code key={key} className={CODE}>
          <TwemojiText>{code}</TwemojiText>
        </code>,
      )
    } else if (href) {
      nodes.push(
        <a key={key} href={href} target="_blank" rel="noreferrer" className={LINK}>
          <TwemojiText>{label}</TwemojiText>
        </a>,
      )
    } else if (url) {
      nodes.push(
        <a
          key={key}
          href={url}
          title={url}
          target="_blank"
          rel="noreferrer"
          className={cn(LINK, 'inline-block max-w-full truncate align-bottom')}
        >
          {withoutScheme(url)}
        </a>,
      )
    } else if (bold || strong) {
      nodes.push(<strong key={key}>{markUp(bold || strong)}</strong>)
    } else if (struck) {
      nodes.push(<s key={key}>{markUp(struck)}</s>)
    } else {
      nodes.push(<em key={key}>{markUp(italic)}</em>)
    }
  }
  addText()
  return nodes
}

const drawItems = (list: string) =>
  // A line indented further than the first belongs to the item above it.
  list
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- a pattern
    .split(new RegExp(`\\n(?! {${list.search(/\S/) + 1}})`))
    .map((item, i) => <li key={i}>{drawBlocks(item.replace(/^ *(?:[-*]|\d{1,2}\.) +/, ''))}</li>)

const drawBlocks = (text: string) => {
  const nodes: ReactNode[] = []
  let end = 0
  const addText = (until?: number) => {
    const between = text.slice(end, until).replace(/^\n+|\n+$/g, '')
    if (!between.trim()) return
    nodes.push(
      // oxlint-disable-next-line pug/no-bare-text -- a key
      <p key={`text ${end}`} className="whitespace-pre-wrap">
        {markUp(between)}
      </p>,
    )
  }
  for (const match of text.matchAll(BLOCKS)) {
    const { fence, heading, bullets, numbers, quote } = match.groups ?? {}
    const key = match.index
    addText(key)
    end = key + match[0].length

    if (heading) {
      nodes.push(
        <h4 key={key} className="text-[1.17em]">
          {markUp(heading)}
        </h4>,
      )
    } else if (bullets) {
      nodes.push(
        <ul key={key} className="list-disc pl-4">
          {drawItems(bullets)}
        </ul>,
      )
    } else if (numbers) {
      nodes.push(
        <ol key={key} start={Number.parseInt(numbers, 10)} className="list-decimal pl-5">
          {drawItems(numbers)}
        </ol>,
      )
    } else if (quote) {
      nodes.push(
        <blockquote key={key} className="border-l-2 pl-2 text-muted-foreground">
          {drawBlocks(quote.replace(/^> ?/gm, ''))}
        </blockquote>,
      )
    } else {
      nodes.push(
        <pre key={key} className={cn(CODE, 'whitespace-pre-wrap')}>
          <TwemojiText>{fence}</TwemojiText>
        </pre>,
      )
    }
  }
  addText()
  return nodes
}

// A note's text, with its Markdown drawn. An image is only linked to, never loaded.
export const NoteText = ({ text, className }: { text: string; className?: string }) => (
  <div translate="no" className={cn('space-y-1 break-words', className)}>
    {drawBlocks(text.replaceAll('\t', '    '))}
  </div>
)

// A note's title as plain text, with a page translator kept off the name of a customer's in one of pug's.
export const TitleText = ({ note }: { note: Annotation }) => {
  const parts = pugTitleParts(note)
  if (!parts) return <TwemojiText>{noteTitle(note)}</TwemojiText>
  const [before, name, after] = parts
  return (
    <>
      {before}
      <span translate="no">
        <TwemojiText>{name}</TwemojiText>
      </span>
      {after}
    </>
  )
}

// A note's text, its time where formatTime gives one, and who wrote it. The hover box cuts what doesn't fit, so the
// time is before the name, which can be long, and what pug counted is last.
export function NoteBody({
  note,
  formatTime,
  timeZone,
}: {
  note: Annotation
  formatTime: (date: Date) => string
  timeZone: string
}) {
  const { startTime, endTime, details } = note
  const time = startTime && formatTime(timestampDate(startTime))
  const title = pugTitle(note)
  // No row says how long a burst took.
  const lasted = title && details.case === 'burst' && startTime && endTime
  const length = lasted && formatSpan(timestampMs(endTime) - timestampMs(startTime))
  return (
    <>
      {title ? (
        <p className="break-words">
          <TitleText note={note} />
        </p>
      ) : (
        <NoteText text={note.text} />
      )}
      <p className="break-words text-muted-foreground">
        {time ? (
          <>
            <span>{time}</span> ·{' '}
          </>
        ) : null}
        {length ? (
          <>
            <span>{length}</span> ·{' '}
          </>
        ) : null}
        <span translate="no">{noteByline(note)}</span>
      </p>
      <PugNoteRows note={note} timeZone={timeZone} lines />
    </>
  )
}

// How many lines of notes fit under the values in the chart's hover box, which can't scroll and which a dashboard tile
// cuts off below the chart. In px, everything else in it takes 98, and 28 a value. A line takes 16, a heading's too.
export const hoverNoteLines = (chartHeight: number, values: number) =>
  Math.max(0, Math.min(6, Math.floor((chartHeight - 98 - 28 * values) / 16)))

// How many ranges the hover box names, where it has the room.
const DURING_SHOWN = 3

// How wide a text in the hover box can be for the box to take half the chart, in px.
export const hoverTextRoom = (chartWidth: number) => chartWidth / 2 - 46

// The ranges a bucket is in the course of, by name: the box of the bucket each starts in has the rest. A name takes a
// line at most, and so does the count of those left out.
const During = ({ ranges, muted, lines }: { ranges: Annotation[]; muted: ReadonlySet<string>; lines: number }) => {
  const named = ranges.slice(0, Math.min(DURING_SHOWN, ranges.length > lines ? Math.max(1, lines - 1) : lines))
  const more = ranges.length - named.length
  return (
    <p className="not-first:mt-1.5">
      <span className="text-muted-foreground">
        <Trans>During:</Trans>
        {sentenceGap()}
      </span>
      {named.map((note, i) => (
        <Fragment key={note.id}>
          {i > 0 ? sentenceGap() : null}
          {/* The first has "During:" beside it. A comma is cut with its name, or would stand apart from it. */}
          <span
            translate={translateOf(note)}
            className={cn('inline-block truncate align-bottom', i > 0 ? 'max-w-full' : 'max-w-[calc(100%-3.5rem)]')}
          >
            <NoteIcon note={note} size={14} className={cn('mr-1 align-[-2px]', muted.has(note.id) && 'opacity-60')} />
            <TitleText note={note} />
            {i < named.length - 1 ? nameComma().trimEnd() : null}
          </span>
        </Fragment>
      ))}
      {more > 0 ? (
        <>
          {' '}
          <span className="text-muted-foreground">{plural(more, { other: 'and # more' })}</span>
        </>
      ) : null}
    </p>
  )
}

// What a chart's hover box says under the values: the notes in its bucket, then the ranges it is in the course of. Of
// either, those from other charts come last, since there may be no room for them all. The box opens beside the
// crosshair, so it has to fit in half the chart.
export const HoverNotes = ({
  during,
  notes,
  muted,
  formatTime,
  timeZone,
  lines,
  chartWidth,
}: {
  during: Annotation[]
  notes: Annotation[]
  muted: ReadonlySet<string>
  formatTime: (date: Date) => string
  timeZone: string
  lines: number
  chartWidth: number
}) => {
  const ownFirst = (list: Annotation[]) => list.toSorted((a, b) => Number(muted.has(a.id)) - Number(muted.has(b.id)))
  // A note takes two lines at least.
  const left = lines - 2 * notes.length
  return (
    <div
      className="line-clamp-(--lines) min-w-full border-t pt-2 text-xs/4"
      style={{ '--lines': lines, width: Math.min(240, hoverTextRoom(chartWidth)) } as CSSProperties}
    >
      {ownFirst(notes).map(note => (
        <div key={note.id} className="relative pl-5 not-first:mt-1.5">
          <NoteIcon
            note={note}
            size={14}
            className={cn('absolute top-px left-0', muted.has(note.id) && 'opacity-60')}
          />
          <NoteBody note={note} formatTime={formatTime} timeZone={timeZone} />
        </div>
      ))}
      {during.length > 0 && left > 0 ? <During ranges={ownFirst(during)} muted={muted} lines={left} /> : null}
    </div>
  )
}
