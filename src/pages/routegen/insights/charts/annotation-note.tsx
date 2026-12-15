import { timestampDate } from '@bufbuild/protobuf/wkt'
import type { CSSProperties, ReactNode } from 'react'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { cn } from '@/lib/utils'

// Not lib/markdown: snarkdown reads Markdown into plain text too, and most notes are plain text. "[EU] Search" became a
// dead link, "#1 on Product Hunt" a heading, and a pasted x.com/some_handle lost its underscore.
const MARKUP = new RegExp(
  [
    /`(?<code>[^`\n]+)`/,
    /!?\[(?<label>[^[\]\n]+)\]\((?<href>https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/,
    // A bare address, without the punctuation that ends its sentence.
    /(?<url>https?:\/\/(?:[^\s<>"()]|\([^\s<>"()]*\))*(?:[^\s<>"().,;:!?'\]]|\([^\s<>"()]*\)))/,
    /\*\*(?<bold>[^\s*](?:.*?[^\s*])??)\*\*/,
    /(?<![\p{L}\p{N}])(?<mark>[*_])(?<italic>[^\s*_](?:.*?[^\s*_])??)\k<mark>(?![\p{L}\p{N}])/u,
  ]
    .map(part => part.source)
    .join('|'),
  'giu',
)

const LINK = 'text-link underline-offset-4 hover:underline'

const markUp = (text: string): ReactNode[] => {
  const nodes: ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(MARKUP)) {
    const { code, label, href, url, bold, italic } = match.groups ?? {}
    const key = match.index
    nodes.push(text.slice(end, key))
    end = key + match[0].length

    if (code) {
      nodes.push(
        <code key={key} className="rounded bg-muted px-1 font-mono">
          {code}
        </code>,
      )
    } else if (href) {
      nodes.push(
        <a key={key} href={href} target="_blank" rel="noreferrer" className={LINK}>
          {label}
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
          {url.replace(/^https?:\/\/(?:www\.)?/i, '')}
        </a>,
      )
    } else if (bold) {
      nodes.push(<strong key={key}>{markUp(bold)}</strong>)
    } else {
      nodes.push(<em key={key}>{markUp(italic)}</em>)
    }
  }
  nodes.push(text.slice(end))
  return nodes
}

// A note's text, with the Markdown a line of text can hold: links, bold, italics and code.
export const NoteText = ({ text }: { text: string }) => (
  <p className="break-words whitespace-pre-wrap">{markUp(text)}</p>
)

// The site of a text's first link, as favicons are named.
export const linkedSite = (text: string) =>
  /https?:\/\/(?:www\.)?((?:[\w-]+\.)+[a-z]{2,})/i.exec(text)?.[1].toLowerCase()

// A note's text, who wrote it, and its time where formatTime gives one.
export function NoteBody({ note, formatTime }: { note: Annotation; formatTime: (date: Date) => string }) {
  const burst = note.origin === Origin.BURST
  const author = burst ? 'pug' : note.authorDisplayName || 'Former member'
  const time = note.startTime && formatTime(timestampDate(note.startTime))
  const peak = note.burst?.setupPeakVisitorCount
  return (
    <>
      <NoteText text={note.text} />
      <p className="text-muted-foreground">
        {author}
        {time ? ` · ${time}` : null}
      </p>
      {burst && peak !== undefined ? (
        <p className="text-muted-foreground">{`usually at most ${peak.toLocaleString('en-US')} from this setup in a half hour`}</p>
      ) : null}
    </>
  )
}

// How many lines of notes fit under the values in the chart's hover box, which can't scroll and which a dashboard tile
// cuts off below the chart. In px, everything else in it takes 98, and 28 a value.
export const hoverNoteLines = (chartHeight: number, values: number) =>
  Math.max(0, Math.min(6, Math.floor((chartHeight - 98 - 28 * values) / 16)))

// The box opens beside the crosshair, so it has to fit in half the chart.
export const HoverNotes = ({
  notes,
  formatTime,
  lines,
  chartWidth,
}: {
  notes: Annotation[]
  formatTime: (date: Date) => string
  lines: number
  chartWidth: number
}) => (
  <div
    className="line-clamp-(--lines) min-w-full border-t pt-2 text-xs"
    style={{ '--lines': lines, width: Math.min(240, chartWidth / 2 - 46) } as CSSProperties}
  >
    {notes.map(note => (
      <div key={note.id} className="not-first:mt-1.5">
        <NoteBody note={note} formatTime={formatTime} />
      </div>
    ))}
  </div>
)
