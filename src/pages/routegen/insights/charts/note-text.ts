import { timestampDate } from '@bufbuild/protobuf/wkt'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { floorToZoneBucket } from '@/lib/timezone'
import { fmtDay, fmtInZone } from './helpers'
import { DAY_MS, formatSpan, type NoteTime, rangeMs } from './note-ranges'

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

// An address with whatever the server doesn't take in one escaped: an address bar keeps the likes of ?filter[plan]=pro.
export const toUri = (address: string) =>
  encodeURI(address.trim())
    // What came escaped.
    .replace(/%25([\da-f]{2})/gi, '%$1')
    .replace(/(?<=#.*)#/g, '%23')

// The site a link goes to, or '' for an address without one.
export const siteOf = (uri: string) => {
  try {
    return new URL(uri).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// The longest link the server takes, in characters.
const MAX_LINK_LENGTH = 2048

// Why the server would refuse what a person wrote as a note's link, or '' when it wouldn't.
export const linkProblem = (link: string) => {
  const uri = toUri(link)
  if (!uri) return ''
  if (!uri.startsWith('https://')) return 'Links must start with https://'
  if (!siteOf(uri)) return 'Enter a full link, such as https://example.com'
  return uri.length > MAX_LINK_LENGTH ? 'Links can have at most 2,048 characters' : ''
}

// The first https address in a note's text, as the server takes it.
export const firstHttpsUrl = (text: string): string => {
  for (const { groups = {} } of text.matchAll(MARKUP)) {
    const { href, url, bold, strong, struck, italic } = groups
    const address = href ?? url ?? firstHttpsUrl(bold ?? strong ?? struck ?? italic ?? '')
    if (address.startsWith('https://')) return toUri(address)
  }
  return ''
}

// The first line of a note that says anything, without the mark of the list, quote or heading it is in.
const titleLine = (text: string) => {
  const first = text.split('\n').find(line => line.trim() && !line.startsWith('```')) ?? ''
  return first.trim().replace(/^(?:#{1,6}|[-*]|\d{1,2}\.|>) +/, '')
}

export const noteTitle = (text: string) => withoutMarks(titleLine(text))

// A note's title, still in Markdown, and the text to show under it. A list, a quote or code stays whole there: without
// its first line it would say something else.
export const splitNote = (text: string) => {
  const [, ...rest] = text.trim().split('\n')
  const [block] = text.trimStart().matchAll(BLOCKS)
  const whole = rest.length > 0 && block?.index === 0 && !block.groups?.heading
  return { title: titleLine(text), body: whole ? text : rest.join('\n') }
}

export const noteAuthor = (note: Annotation) =>
  note.origin === Origin.BURST ? 'pug' : note.authorDisplayName || 'Former member'

// A zone's short name at a time, as the person's own locale has it: en-IN says IST where en-US, which fmtInZone speaks,
// says GMT+5:30.
const zoneName = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' })
    .formatToParts(time)
    .find(({ type }) => type === 'timeZoneName')?.value

const startsDay = (time: Date, timeZone: string) =>
  floorToZoneBucket(time, Granularity.DAY, timeZone).getTime() === time.getTime()

// How long a range is. A line breaks before it, and never in it.
const lengthOf = (ms: number) => formatSpan(ms).replaceAll(' ', '\u00a0')

// When a note is, as the app tells it wherever no bucket's name does.
export const formatWhen = ({ start, end, ongoing }: NoteTime, timeZone: string, now = new Date()) => {
  const tell = (time: Date) => ({
    day: fmtDay(time, timeZone, now),
    clock: fmtInZone(time, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false }),
    zone: zoneName(time, timeZone),
  })
  const from = tell(start)
  const at = `${from.day}, ${from.clock} ${from.zone}`
  if (ongoing) return start < now ? `${at} to now, ${lengthOf(rangeMs(start, now, timeZone))}` : `from ${at}`
  if (!end) return at

  if (startsDay(start, timeZone) && startsDay(end, timeZone)) {
    const last = fmtDay(new Date(end.getTime() - 1), timeZone, now)
    const days = from.day === last ? last : `${from.day} to ${last}`
    return `${days}, ${lengthOf(Math.round((end.getTime() - start.getTime()) / DAY_MS) * DAY_MS)}`
  }

  const to = tell(end)
  const till = `${to.day}, ${to.clock} ${to.zone}`
  const length = lengthOf(rangeMs(start, end, timeZone))
  if (till === at) return `${at}, ${length}`
  // Each end leaves out what the other one says.
  const since = from.zone === to.zone ? `${from.day}, ${from.clock}` : at
  const until = from.day === to.day ? `${to.clock} ${to.zone}` : till
  return `${since} to ${until}, ${length}`
}

export const formatNoteWhen = ({ startTime, endTime, ongoing }: Annotation, timeZone: string, now?: Date) => {
  if (!startTime) return ''
  return formatWhen({ start: timestampDate(startTime), end: endTime && timestampDate(endTime), ongoing }, timeZone, now)
}

// How many visitors pug's burst usually has from its setup.
export const usualBurst = ({ burst }: Annotation) => {
  const peak = burst?.setupPeakVisitorCount
  return peak === undefined ? '' : `usually at most ${peak.toLocaleString('en-US')} from this setup in a half hour`
}
