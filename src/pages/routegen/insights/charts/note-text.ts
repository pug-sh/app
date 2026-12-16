import { timestampDate } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { fmtDay, fmtInZone } from './helpers'

const either = (parts: RegExp[], flags: string) => new RegExp(parts.map(part => part.source).join('|'), flags)

// Not lib/markdown: snarkdown reads Markdown into plain text too, and most notes are plain text. "[EU] Search" became a
// dead link, "#1 on Product Hunt" a heading, and a pasted x.com/some_handle lost its underscore.
export const BLOCKS = either(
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

export const MARKUP = either(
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

// An address as a note shows it.
export const withoutScheme = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/i, '')

const withoutMarks = (text: string): string =>
  text.replace(MARKUP, (...match) => {
    const { code, label, url, bold, strong, struck, italic } = match.at(-1)
    return code ?? label ?? (url && withoutScheme(url)) ?? withoutMarks(bold ?? strong ?? struck ?? italic)
  })

// The first line of a note that says anything, without its Markdown.
export const noteTitle = (text: string) => {
  const first = text.split('\n').find(line => line.trim() && !line.startsWith('```')) ?? ''
  return withoutMarks(first.trim().replace(/^(?:#{1,6}|[-*]|\d{1,2}\.|>) +/, ''))
}

export const noteAuthor = (note: Annotation) =>
  note.origin === Origin.BURST ? 'pug' : note.authorDisplayName || 'Former member'

// A zone's short name at a time, as the person's own locale has it: en-IN says IST where en-US, which fmtInZone speaks,
// says GMT+5:30.
const zoneName = (d: Date, timeZone: string) => {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' }).formatToParts(d)
    return parts.find(({ type }) => type === 'timeZoneName')?.value
  } catch {
    // What fmtInZone falls back to.
    return 'UTC'
  }
}

export const formatNoteWhen = (note: Annotation, timeZone: string, now = new Date()) => {
  if (!note.startTime) return ''
  const start = timestampDate(note.startTime)
  const clock = fmtInZone(start, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${fmtDay(start, timeZone, now)}, ${clock} ${zoneName(start, timeZone)}`
}
