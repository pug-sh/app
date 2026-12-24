import { timestampDate } from '@bufbuild/protobuf/wkt'
import type { Annotation, BurstDetails } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { isPugOrigin } from '@/lib/note-origin'
import { fmtDay, fmtInZone } from './helpers'
import { formatSpan, type NoteTime, offsetAt, rangeMs, startsDay } from './note-ranges'

const either = (parts: RegExp[], flags: string) => new RegExp(parts.map(part => part.source).join('|'), flags)

// A block of code, between its fences.
const FENCE = /^```.*\n(?<fence>[^]*?)\n```$/
const FENCES = new RegExp(FENCE.source, 'gm')

// Not lib/markdown: snarkdown reads Markdown into plain text too, and most notes are plain text. "[EU] Search" became a
// dead link, "#1 on Product Hunt" a heading, and a pasted x.com/some_handle lost its underscore.
export const BLOCKS = either(
  [
    FENCE,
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
    // An IPv6 host's brackets, which belong to the address.
    .replace(/^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i, authority => authority.replace(/%5B/gi, '[').replace(/%5D/gi, ']'))

// The site a link goes to, or '' for an address without one.
export const siteOf = (uri: string) => {
  try {
    return new URL(uri).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Names that only a private network resolves: those RFC 6762 lists as used privately, its own local, and home.arpa.
const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|internal|intranet|private|corp|home|lan|home\.arpa)$/i

// Whether a site has a name anyone can look up. The icon service is outside the reader's network, so it is asked about
// no other: not an address, a name without a dot, or a name only a private network knows.
export const publicSite = (site: string) => /^(?:[\w-]+\.)+[a-z]{2,}$/i.test(site) && !PRIVATE_NAME.test(site)

// The site a note's icon can come from: the one its link goes to, when anyone can look it up. None for a link an app
// chose. An app can put what it read of the project in a site's name, and asking for the icon would send that out.
export const iconSite = ({ uri = '', uriSetByClient }: Partial<Pick<Annotation, 'uri' | 'uriSetByClient'>>) => {
  const site = uriSetByClient ? '' : siteOf(uri)
  return publicSite(site) ? site : undefined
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

// The lines of a note that say anything, each without the mark of the list, quote or heading it is in. A fence says
// nothing, but one that never closes is text, as the drawer shows it.
const linesOf = (text: string) =>
  text
    .replace(FENCES, '$<fence>')
    .split('\n')
    .map(line => line.trim().replace(/^(?:#{1,6}|[-*]|\d{1,2}\.|>) +/, ''))
    .filter(Boolean)

const titleLine = (text: string) => linesOf(text)[0] ?? ''

export const noteTitle = (note: Annotation) => withoutMarks(titleLine(noteText(note)))

// The line after the title, as plain text too.
export const noteNextLine = (note: Annotation) => withoutMarks(linesOf(noteText(note))[1] ?? '')

// A note's title, still in Markdown, and the text to show under it. A list, a quote or code stays whole there: without
// its first line it would say something else.
export const splitNote = (text: string) => {
  const [, ...rest] = text.trim().split('\n')
  const [block] = text.trimStart().matchAll(BLOCKS)
  const whole = rest.length > 0 && block?.index === 0 && !block.groups?.heading
  return { title: titleLine(text), body: whole ? text : rest.join('\n') }
}

export const noteAuthor = (note: Annotation) =>
  isPugOrigin(note.origin) ? 'pug' : note.authorDisplayName || 'Former member'

// A note's author as its label has them, with the app that added it for them, if one did.
export const noteByline = (note: Annotation) =>
  note.clientHost ? `${noteAuthor(note)} via ${note.clientHost}` : noteAuthor(note)

// A zone's short name at a time, as the person's own locale has it: en-IN says IST where en-US, which fmtInZone speaks,
// says GMT+5:30.
const zoneName = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' })
    .formatToParts(time)
    .find(({ type }) => type === 'timeZoneName')?.value

// How long a range is. A line breaks before it, and never in it.
const lengthOf = (ms: number) => formatSpan(ms).replaceAll(' ', '\u00a0')

// When a note is, as the app tells it wherever no bucket's name does. Without zone the zone's name is left out, for a
// list that would repeat it on every row, unless the clocks change in between: the two ends could read the same.
export const formatWhen = (
  { start, end, ongoing }: NoteTime,
  timeZone: string,
  now = new Date(),
  { zone = true } = {},
) => {
  const zoned = zone || (end && offsetAt(start, timeZone) !== offsetAt(end, timeZone))
  const tell = (time: Date) => ({
    day: fmtDay(time, timeZone, now),
    clock: fmtInZone(time, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false }),
    zone: zoned ? ` ${zoneName(time, timeZone)}` : '',
  })
  const from = tell(start)
  const at = `${from.day}, ${from.clock}${from.zone}`
  if (ongoing) return start < now ? `${at} to now, ${lengthOf(rangeMs(start, now, timeZone))}` : `from ${at}`
  if (!end) return at

  const length = lengthOf(rangeMs(start, end, timeZone))
  if (startsDay(start, timeZone) && startsDay(end, timeZone)) {
    const last = fmtDay(new Date(end.getTime() - 1), timeZone, now)
    return `${from.day === last ? last : `${from.day} to ${last}`}, ${length}`
  }

  const to = tell(end)
  const till = `${to.day}, ${to.clock}${to.zone}`
  if (till === at) return `${at}, ${length}`
  // Each end leaves out what the other one says.
  const since = from.zone === to.zone ? `${from.day}, ${from.clock}` : at
  const until = from.day === to.day ? `${to.clock}${to.zone}` : till
  return `${since} to ${until}, ${length}`
}

export const formatNoteWhen = (
  { startTime, endTime, ongoing }: Annotation,
  timeZone: string,
  now?: Date,
  options?: { zone: boolean },
) => {
  if (!startTime) return ''
  const time = { start: timestampDate(startTime), end: endTime && timestampDate(endTime), ongoing }
  return formatWhen(time, timeZone, now, options)
}

const counted = (n: bigint, unit: string) => `${n.toLocaleString('en-US')} ${unit}${n === 1n ? '' : 's'}`

const burstText = (burst: BurstDetails) => {
  const { newVisitorCount: visitors, referredVisitorCount: referred, setupPeakVisitorCount: peak } = burst
  const usual = peak > 0n ? `at most ${peak.toLocaleString('en-US')} in half an hour` : 'no one'
  const browser = [burst.browser, burst.browserVersion.split('.')[0]].filter(Boolean).join(' ')
  const setup = [burst.os, burst.browser && browser, burst.screenSize].filter(Boolean).join(', ')
  let referrers = `${referred.toLocaleString('en-US')} of them`
  if (referred === 0n) referrers = 'None'
  else if (referred === visitors) referrers = 'All'
  const pages = Math.max(1, Math.round(Number(burst.pageViewCount) / Number(visitors)))
  // Not "usually": the peak leaves out the setup's other bursts, which may come daily.
  const came = `All${burst.hostname && ` to ${burst.hostname},`} from one setup that otherwise brings ${usual}`
  return `${counted(visitors, 'new visitor')}, likely automated
${came}${setup && `: ${setup}`}. ${referrers} with a referrer, about ${counted(BigInt(pages), 'page')} each.`
}

// What a note says. A burst is told from its counts: the text it comes with is one sentence, too long for a title.
export const noteText = ({ text, details }: Pick<Annotation, 'text' | 'details'>) =>
  details.case === 'burst' && details.value.newVisitorCount > 0n ? burstText(details.value) : text

// What a burst says under its title. No other note has it.
export const burstSentence = (note: Annotation) => (note.details.case === 'burst' ? splitNote(noteText(note)).body : '')
