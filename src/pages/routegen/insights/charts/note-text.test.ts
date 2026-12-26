import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { AnnotationSchema, CreateRequestSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { appReleaseNote, siteReleaseNote } from '@/test/pug-notes'
import {
  firstHttpsUrl,
  formatNoteWhen,
  linkProblem,
  noteAuthor,
  noteByline,
  noteTitle,
  noteUri,
  publicSite,
  siteOf,
  splitNote,
  toUri,
  verbatim,
} from './note-text'

describe('noteTitle', () => {
  it.each([
    ['**Launch** v2\nmore', 'Launch v2'],
    ['  \n# Heading\nbody', 'Heading'],
    ['[docs](https://x.dev) moved', 'docs moved'],
    ['**[Show HN](https://example.com/a)** is _up_', 'Show HN is up'],
    ['Live: https://www.example.com/a.', 'Live: example.com/a.'],
    ['- first\n- second', 'first'],
    ['2. second', 'second'],
    ['> quoted', 'quoted'],
    ['```\nv2.1\n```', 'v2.1'],
  ])('titles %j as %j', (text, title) => expect(noteTitle(create(AnnotationSchema, { text }))).toBe(title))

  // Most notes are plain text, which a title must not read marks into any more than the note itself does.
  it.each([
    '[EU] Search paused',
    '#1 on Product Hunt',
    '-5% signups',
    '3.5 is out',
    '>50% from ads',
    '*****',
    '2 * 3 * 4',
    'user_id_ is gone',
    // A fence that never closes, which the drawer shows as text too.
    '```example',
  ])('leaves %j as typed', text => expect(noteTitle(create(AnnotationSchema, { text }))).toBe(text))

  it.each([
    ['its counts', { path: '/**a**/b', visitorCount: 24n }, 'New page /**a**/b'],
    ['its text, without them', {}, 'As written'],
  ])("titles pug's note from %s", (_, value, title) =>
    expect(noteTitle(create(AnnotationSchema, { text: 'As written', details: { case: 'pageLaunch', value } }))).toBe(
      title,
    ),
  )
})

describe('splitNote', () => {
  it.each([
    ['**Launch** v2', '**Launch** v2', ''],
    ['Launch\n\non *every* plan', 'Launch', '\non *every* plan'],
    ['  \n# Launch\n- a\n- b', 'Launch', '- a\n- b'],
    ['- Launch', 'Launch', ''],
    ['```example', '```example', ''],
    ['```js\nconst x', '```js', 'const x'],
  ])('splits %j into %j and %j', (text, title, body) => expect(splitNote(text)).toEqual({ title, body }))

  it.each(['- a\n- b', '  1. a\n  2. b', '> a\n> b', '```\na\n```'])('keeps %j whole under its title', text =>
    expect(splitNote(text)).toEqual({ title: 'a', body: text }),
  )
})

describe('firstHttpsUrl', () => {
  it.each([
    ['Launch http://x.dev, https://x.dev/a and https://x.dev/b', 'https://x.dev/a'],
    ['See [the post](https://x.dev/a), or https://x.dev/b', 'https://x.dev/a'],
    ['**Live: https://x.dev/a**', 'https://x.dev/a'],
    ['https://x.dev/?filter[plan]=pro', 'https://x.dev/?filter%5Bplan%5D=pro'],
    ['`https://x.dev/a`', ''],
    ['https:// and x.dev', ''],
  ])('finds in %j %j', (text, url) => expect(firstHttpsUrl(text)).toBe(url))
})

describe('verbatim', () => {
  it.each(['/checkout', 'add_to_cart', '[EU] Sale', '#1', '-5%', '3.5', 'x~y'])('leaves %j as it is', name =>
    expect(verbatim(name)).toBe(name),
  )

  // Whoever makes a link to a site writes its UTM tags, and whoever visits it the page's address.
  it.each([
    'https://example.com/a',
    '[a](https://example.com)',
    '**https://example.com**',
    '**bold**',
    '_it_',
    'user_id_',
    '# Big',
    '1. One',
    '- a',
    '> a',
  ])('puts %j between code marks, where no link is', name => {
    expect(verbatim(name)).toBe(`\`${name}\``)
    expect(firstHttpsUrl(`- Page ${verbatim(name)}: 1`)).toBe('')
  })

  // One mark opens and the other closes, though they are in two names. The last two would be a link.
  it.each([
    ['_signup', 'promo_'],
    ['*signup', 'promo*'],
    ['add__to', 'cart_'],
    ['**signup', 'promo**'],
    ['~~signup', 'promo~~'],
    ['[signup', 'promo](https://example.com)'],
  ])('keeps %j and %j in one line as they came', (one, other) => {
    const text = `More ${verbatim(one)} events (${verbatim(other)})`
    expect(noteTitle(create(AnnotationSchema, { text }))).toBe(`More ${one} events (${other})`)
    expect(firstHttpsUrl(text)).toBe('')
  })

  // One of them would end the code marks, or begin some.
  it('has an apostrophe for a backtick', () => {
    expect(verbatim('a`b')).toBe("a'b")
    expect(verbatim('`https://example.com`')).toBe("`'https://example.com'`")
  })

  it('is one line, without what the server refuses', () =>
    expect(verbatim('\na\r\nb\tc\0d\u2028e\n')).toBe('a b c d e'))
})

describe('linkProblem', () => {
  it.each([
    ['', ''],
    ['https://x.dev/a?b=c#d', ''],
    ['https://[::1]/a', ''],
    ['http://x.dev', 'Links must start with https://'],
    ['x.dev', 'Links must start with https://'],
    ['https://', 'Enter a full link, such as https://example.com'],
    ['https://x .dev', 'Enter a full link, such as https://example.com'],
    [`https://x.dev/${'a'.repeat(2034)}`, ''],
    [`https://x.dev/${'a'.repeat(2035)}`, 'Links can have at most 2,048 characters'],
    // Six each, once escaped.
    [`https://x.dev/${String.fromCodePoint(0xf6).repeat(340)}`, 'Links can have at most 2,048 characters'],
  ])('says of %j %j', (link, problem) => expect(linkProblem(link)).toBe(problem))
})

describe('toUri', () => {
  // A browser's address bar holds characters that RFC 3986, which the server goes by, leaves out.
  it.each([
    [' https://x.dev ', 'https://x.dev'],
    ['https://x.dev/a%20b?c=%5B1%5D#d', 'https://x.dev/a%20b?c=%5B1%5D#d'],
    ['https://x.dev/?filter[plan]=pro|free&by={day}', 'https://x.dev/?filter%5Bplan%5D=pro%7Cfree&by=%7Bday%7D'],
    ['https://x.dev/100%', 'https://x.dev/100%25'],
    ['https://matrix.to/#/#pug:x.dev', 'https://matrix.to/#/%23pug:x.dev'],
    [`https://x.dev/K${String.fromCodePoint(0xf6)}ln`, 'https://x.dev/K%C3%B6ln'],
    // An IPv6 host keeps its brackets, and a query still has its escaped.
    ['https://[2001:db8::1]/a?filter[plan]=pro', 'https://[2001:db8::1]/a?filter%5Bplan%5D=pro'],
    ['https://[::1]:8443', 'https://[::1]:8443'],
  ])('writes %j as %j, which the server takes', (address, uri) => {
    const request = create(CreateRequestSchema, { text: 'a', startTime: timestampFromDate(new Date()), uri })

    expect(toUri(address)).toBe(uri)
    expect(createValidator().validate(CreateRequestSchema, request).kind).toBe('valid')
  })
})

describe('siteOf', () => {
  it.each([
    ['https://www.x.dev/a', 'x.dev'],
    ['https://docs.x.dev:8080', 'docs.x.dev'],
    // The server takes it, from an API key.
    ['https://', ''],
    ['', ''],
  ])('names the site of %j %j', (uri, site) => expect(siteOf(uri)).toBe(site))
})

describe('noteUri', () => {
  it.each([
    ['what someone gave it', create(AnnotationSchema, { uri: 'https://x.dev/v2' }), 'https://x.dev/v2'],
    ['the site that has a new version', siteReleaseNote('app.example.com'), 'https://app.example.com/'],
    ["nothing for an app's", appReleaseNote('2.4.0', { android: [214, 1840] }), ''],
    ['nothing for a site without a name', siteReleaseNote(''), ''],
  ])('is %s', (_, note, uri) => expect(noteUri(note)).toBe(uri))
})

describe('publicSite', () => {
  it.each([
    ['x.dev', true],
    ['news.ycombinator.com', true],
    ['xn--bcher-kva.de', true],
    ['x.homes', true],
    ['intranet.example.com', true],
    ['localhost', false],
    ['intranet', false],
    ['10.0.0.5', false],
    ['[::1]', false],
    ['grafana.internal', false],
    ['printer.local', false],
    ['nas.lan', false],
    ['router.home.arpa', false],
    ['build.corp', false],
    ['nas.home', false],
    ['git.private', false],
    ['wiki.intranet', false],
    ['', false],
  ])('takes %j as public: %j', (site, isPublic) => expect(publicSite(site)).toBe(isPublic))
})

describe('noteAuthor', () => {
  it('names pug for a burst', () => expect(noteAuthor(create(AnnotationSchema, { origin: Origin.BURST }))).toBe('pug'))

  it('names pug for every note pug writes', () =>
    expect(noteAuthor(create(AnnotationSchema, { origin: Origin.TRAFFIC_SOURCE }))).toBe('pug'))

  it.each([
    ['Ada', 'Ada'],
    ['', 'Former member'],
  ])('names a person %j as %j', (authorDisplayName, name) =>
    expect(noteAuthor(create(AnnotationSchema, { origin: Origin.PERSON, authorDisplayName }))).toBe(name),
  )
})

describe('noteByline', () => {
  it.each([
    ['Ada', '', 'Ada'],
    ['Ada', 'assistant.example', 'Ada via assistant.example'],
    ['', 'assistant.example', 'Former member via assistant.example'],
  ])('names a note of %j added by %j as %j', (authorDisplayName, clientHost, byline) =>
    expect(noteByline(create(AnnotationSchema, { origin: Origin.PERSON, authorDisplayName, clientHost }))).toBe(byline),
  )
})

describe('formatNoteWhen', () => {
  const NOW = new Date('2026-06-01T00:00:00Z')
  const when = (start: string, timeZone: string) =>
    formatNoteWhen(create(AnnotationSchema, { startTime: timestampFromDate(new Date(start)) }), timeZone, NOW)

  // A zone's short name is the locale's, which the machine running this has: en-IN has IST where en-US has GMT+5:30,
  // and fr-FR has TU for UTC. The day and the clock are always en-US's.
  const zone = (at: string, timeZone: string) =>
    new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date(at))
      .find(({ type }) => type === 'timeZoneName')?.value

  it.each([
    ['2026-05-01T09:00:00Z', 'May 1, 09:00'],
    ['2025-05-01T00:00:00Z', 'May 1, 2025, 00:00'],
  ])("tells %s as %j and UTC's name", (start, text) => expect(when(start, 'UTC')).toBe(`${text} ${zone(start, 'UTC')}`))

  it.each([
    ['2026-05-01T18:45:00Z', 'Asia/Kolkata', 'May 2, 00:15'],
    ['2026-01-15T09:00:00Z', 'America/New_York', 'Jan 15, 04:00'],
    ['2026-07-15T09:00:00Z', 'America/New_York', 'Jul 15, 05:00'],
  ])("tells %s in %s's time, by its name that day", (start, timeZone, text) =>
    expect(when(start, timeZone)).toBe(`${text} ${zone(start, timeZone)}`),
  )

  const DECEMBER = new Date('2026-12-16T12:00:00Z')
  const unbroken = (start: string, end: string, timeZone = 'UTC') => {
    const times = { startTime: timestampFromDate(new Date(start)), endTime: timestampFromDate(new Date(end)) }
    return formatNoteWhen(create(AnnotationSchema, times), timeZone, DECEMBER)
  }
  const plain = (text: string) => text.replaceAll('\u00a0', ' ')
  const range = (...args: Parameters<typeof unbroken>) => plain(unbroken(...args))

  it.each([
    ['2026-12-03T09:00:00Z', '2026-12-09T18:00:00Z', '6\u00a0days\u00a09\u00a0hours'],
    ['2026-12-03T00:00:00Z', '2026-12-10T00:00:00Z', '7\u00a0days'],
  ])('lets a line break before the length of a range, from %s to %s, and not in it', (start, end, length) =>
    expect(unbroken(start, end).split(' ').at(-1)).toBe(length),
  )

  it.each([
    ['2026-12-03T09:00:00Z', '2026-12-09T18:00:00Z', 'Dec 3, 09:00 to Dec 9, 18:00 UTC, 6 days 9 hours'],
    ['2026-12-03T14:00:00Z', '2026-12-03T15:20:00Z', 'Dec 3, 14:00 to 15:20 UTC, 1 hour 20 minutes'],
    ['2026-12-03T00:00:00Z', '2026-12-04T09:00:00Z', 'Dec 3, 00:00 to Dec 4, 09:00 UTC, 1 day 9 hours'],
    ['2026-12-03T09:00:00Z', '2026-12-05T00:00:00Z', 'Dec 3, 09:00 to Dec 5, 00:00 UTC, 1 day 15 hours'],
    ['2025-12-30T09:00:00Z', '2026-01-02T09:00:00Z', 'Dec 30, 2025, 09:00 to Jan 2, 09:00 UTC, 3 days'],
    // A burst of seconds.
    ['2026-12-03T09:00:10Z', '2026-12-03T09:00:40Z', 'Dec 3, 09:00 UTC, under a minute'],
  ])('tells a range from %s to %s as %j', (start, end, text) => expect(range(start, end)).toBe(text))

  // By its days alone, the last of them the one before its end.
  it.each([
    ['2026-12-02T18:30:00Z', '2026-12-09T18:30:00Z', 'Asia/Kolkata', 'Dec 3 to Dec 9, 7 days'],
    ['2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', 'UTC', 'Dec 3, 1 day'],
    ['2025-12-30T00:00:00Z', '2026-01-03T00:00:00Z', 'UTC', 'Dec 30, 2025 to Jan 2, 4 days'],
    // The second has 25 hours.
    ['2026-10-31T04:00:00Z', '2026-11-03T05:00:00Z', 'America/New_York', 'Oct 31 to Nov 2, 3 days'],
    // The second starts at 01:00.
    ['2026-09-05T04:00:00Z', '2026-09-07T03:00:00Z', 'America/Santiago', 'Sep 5 to Sep 6, 2 days'],
  ])('tells whole days, %s to %s in %s, as %j', (start, end, timeZone, text) =>
    expect(range(start, end, timeZone)).toBe(text),
  )

  // Days are the calendar's. Less than one is time on a stopwatch, though the clock shows none go by.
  it.each([
    ['2026-10-28T13:00:00Z', '2026-11-04T14:00:00Z', /^Oct 28, 09:00 (EDT|GMT-4) to Nov 4, 09:00 (EST|GMT-5), 7 days$/],
    ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', /^Nov 1, 01:30 (EDT|GMT-4) to 01:30 (EST|GMT-5), 1 hour$/],
  ])('names both zones over a clock change, from %s to %s', (start, end, text) =>
    expect(range(start, end, 'America/New_York')).toMatch(text),
  )

  it.each([
    ['2026-12-03T09:00:00Z', 'Dec 3, 09:00 UTC to now, 13 days 3 hours'],
    ['2026-12-20T09:00:00Z', 'from Dec 20, 09:00 UTC'],
  ])('tells an ongoing note from %s as %j', (start, text) => {
    const note = create(AnnotationSchema, { startTime: timestampFromDate(new Date(start)), ongoing: true })
    expect(plain(formatNoteWhen(note, 'UTC', DECEMBER))).toBe(text)
  })

  const endTime = timestampFromDate(new Date('2026-12-03T18:40:00Z'))

  // They went out in those hours, and didn't last them.
  it.each([
    ["a site's", siteReleaseNote('app.example.com', 7, { start: '2026-12-03T08:57:00Z', endTime })],
    ["an app's", appReleaseNote('2.4.0', { ios: [40, 320] }, { start: '2026-12-03T08:57:00Z', endTime })],
  ])('never says how long %s new versions lasted', (_, note) =>
    expect(formatNoteWhen(note, 'UTC', DECEMBER)).toBe('Dec 3, 08:57 to 18:40 UTC'),
  )

  it("says how long a person's note about a release lasted", () => {
    const startTime = timestampFromDate(new Date('2026-12-03T08:57:00Z'))
    const note = create(AnnotationSchema, { startTime, endTime, category: Category.RELEASE })
    expect(plain(formatNoteWhen(note, 'UTC', DECEMBER))).toBe('Dec 3, 08:57 to 18:40 UTC, 9 hours 43 minutes')
  })

  // A list of notes would repeat it on every row.
  it.each([
    [undefined, false, 'Dec 3, 09:00'],
    ['2026-12-03T10:20:00Z', false, 'Dec 3, 09:00 to 10:20, 1 hour 20 minutes'],
    ['2026-12-05T00:00:00Z', false, 'Dec 3, 09:00 to Dec 5, 00:00, 1 day 15 hours'],
    [undefined, true, 'Dec 3, 09:00 to now, 13 days 3 hours'],
  ])("leaves the zone's name out of a note to %s, ongoing %s, where asked to", (end, ongoing, text) => {
    const note = create(AnnotationSchema, {
      startTime: timestampFromDate(new Date('2026-12-03T09:00:00Z')),
      endTime: end ? timestampFromDate(new Date(end)) : undefined,
      ongoing,
    })
    expect(plain(formatNoteWhen(note, 'UTC', DECEMBER, { zone: false }))).toBe(text)
  })

  // Without them the two ends would read the same.
  it('names both zones over a clock change, also where asked to leave them out', () => {
    const note = create(AnnotationSchema, {
      startTime: timestampFromDate(new Date('2026-11-01T05:30:00Z')),
      endTime: timestampFromDate(new Date('2026-11-01T06:30:00Z')),
    })
    expect(plain(formatNoteWhen(note, 'America/New_York', DECEMBER, { zone: false }))).toMatch(
      /^Nov 1, 01:30 (EDT|GMT-4) to 01:30 (EST|GMT-5), 1 hour$/,
    )
  })
})
