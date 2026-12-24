import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it } from 'vitest'
import {
  AnnotationSchema,
  BurstDetailsSchema,
  CreateRequestSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  firstHttpsUrl,
  formatNoteWhen,
  linkProblem,
  noteAuthor,
  noteByline,
  noteText,
  noteTitle,
  publicSite,
  siteOf,
  splitNote,
  toUri,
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

describe('noteText', () => {
  const SETUP = { os: 'Linux', browser: 'Google Chrome', browserVersion: '158.0.1', screenSize: '2560x1440' }
  const burst = (counts: MessageInitShape<typeof BurstDetailsSchema>) =>
    noteText(
      create(AnnotationSchema, {
        text: 'As written',
        details: { case: 'burst', value: create(BurstDetailsSchema, counts) },
      }),
    )

  it.each([
    [
      'a setup with no usual',
      { newVisitorCount: 222n, pageViewCount: 230n, hostname: 'demo.example.com', ...SETUP },
      '222 new visitors, likely automated\nAll to demo.example.com, from one setup that otherwise brings no one: Linux, Google Chrome 158, 2560x1440. None with a referrer, about 1 page each.',
    ],
    [
      'a setup that has a usual',
      {
        newVisitorCount: 1200n,
        pageViewCount: 2300n,
        referredVisitorCount: 1100n,
        setupPeakVisitorCount: 3n,
        os: 'Linux',
        browser: 'Firefox',
      },
      '1,200 new visitors, likely automated\nAll from one setup that otherwise brings at most 3 in half an hour: Linux, Firefox. 1,100 of them with a referrer, about 2 pages each.',
    ],
    [
      'a setup that said nothing of itself',
      { newVisitorCount: 60n, pageViewCount: 60n, referredVisitorCount: 60n, browserVersion: '158' },
      '60 new visitors, likely automated\nAll from one setup that otherwise brings no one. All with a referrer, about 1 page each.',
    ],
  ])('tells a burst from %s', (_, counts, text) => expect(burst(counts)).toBe(text))

  it('leaves a burst without counts, and any other note, as written', () => {
    expect(burst({ setupPeakVisitorCount: 3n })).toBe('As written')
    expect(noteText(create(AnnotationSchema, { text: 'Launch' }))).toBe('Launch')
  })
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
