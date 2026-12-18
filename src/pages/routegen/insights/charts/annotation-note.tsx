import { timestampDate } from '@bufbuild/protobuf/wkt'
import type { CSSProperties, ReactNode } from 'react'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { cn } from '@/lib/utils'

const either = (parts: RegExp[], flags: string) => new RegExp(parts.map(part => part.source).join('|'), flags)

// Not lib/markdown: snarkdown reads Markdown into plain text too, and most notes are plain text. "[EU] Search" became a
// dead link, "#1 on Product Hunt" a heading, and a pasted x.com/some_handle lost its underscore.
const BLOCKS = either(
  [
    /^```.*\n(?<fence>[^]*?)\n```$/,
    /^#{1,6} +(?<heading>.+)$/,
    // With the indented lines under each item.
    /^(?<bullets> *[-*] +\S.*(?:\n[-*]? +\S.*)*)/,
    /^(?<numbers> *\d{1,2}\. +\S.*(?:\n(?:\d{1,2}\.)? +\S.*)*)/,
    /^(?<quote>>(?: .*)?(?:\n>(?: .*)?)*)$/,
  ],
  'gm',
)

const MARKUP = either(
  [
    /`(?<code>[^`\n]+)`/,
    /!?\[(?<label>[^[\]\n]+)\]\((?<href>https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/,
    // A bare address, without the punctuation that ends its sentence.
    /(?<url>https?:\/\/(?:[^\s<>"()]|\([^\s<>"()]*\))*(?:[^\s<>"().,;:!?'\]]|\([^\s<>"()]*\)))/,
    /\*\*(?<bold>\*?[^\s*](?:.*?[^\s*])??\*?)\*\*/,
    /(?<![\p{L}\p{N}])__(?<strong>[^\s_](?:.*?[^\s_])??)__(?![\p{L}\p{N}])/u,
    /~~(?<struck>[^\s~](?:.*?[^\s~])??)~~/,
    /(?<![\p{L}\p{N}])(?<mark>[*_])(?<italic>[^\s*_](?:.*?[^\s*_])??)\k<mark>(?!\k<mark>|[\p{L}\p{N}])/u,
  ],
  'giu',
)

// Not bg-muted, which is the popover's own tone in dark.
const CODE = 'rounded bg-accent px-1 font-mono'
const LINK = 'text-link underline-offset-4 hover:underline'

const markUp = (text: string): ReactNode[] => {
  const nodes: ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(MARKUP)) {
    const { code, label, href, url, bold, strong, struck, italic } = match.groups ?? {}
    const key = match.index
    nodes.push(text.slice(end, key))
    end = key + match[0].length

    if (code) {
      nodes.push(
        <code key={key} className={CODE}>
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
    } else if (bold || strong) {
      nodes.push(<strong key={key}>{markUp(bold || strong)}</strong>)
    } else if (struck) {
      nodes.push(<s key={key}>{markUp(struck)}</s>)
    } else {
      nodes.push(<em key={key}>{markUp(italic)}</em>)
    }
  }
  nodes.push(text.slice(end))
  return nodes
}

const drawItems = (list: string) =>
  // A line indented further than the first belongs to the item above it.
  list
    .split(new RegExp(`\\n(?! {${list.search(/\S/) + 1}})`))
    .map((item, i) => <li key={i}>{drawBlocks(item.replace(/^ *(?:[-*]|\d{1,2}\.) +/, ''))}</li>)

// Every line of text is 16 px tall, as hoverNoteLines counts them.
const drawBlocks = (text: string) => {
  const nodes: ReactNode[] = []
  let end = 0
  const addText = (until?: number) => {
    const between = text.slice(end, until).replace(/^\n+|\n+$/g, '')
    if (!between.trim()) return
    nodes.push(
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
        <h4 key={key} className="text-sm/4">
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
          {fence}
        </pre>,
      )
    }
  }
  addText()
  return nodes
}

// A note's text, with its Markdown drawn. An image is only linked to, never loaded.
export const NoteText = ({ text }: { text: string }) => (
  <div className="space-y-1 break-words">{drawBlocks(text.replaceAll('\t', '    '))}</div>
)

// The site of a text's first link, as favicons are named.
export const linkedSite = (text: string) =>
  /https?:\/\/(?:www\.)?((?:[\w-]+\.)+[a-z]{2,})/i.exec(text)?.[1].toLowerCase()

// A note's text, who wrote it, and its time where formatTime gives one.
export function NoteBody({ note, formatTime }: { note: Annotation; formatTime: (date: Date) => string }) {
  const burst = note.origin === Origin.BURST
  const author = burst ? 'pug' : note.authorDisplayName || 'Former member'
  const time = note.startTime && formatTime(timestampDate(note.startTime))
  const peak = note.details.case === 'burst' ? note.details.value.setupPeakVisitorCount : undefined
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
