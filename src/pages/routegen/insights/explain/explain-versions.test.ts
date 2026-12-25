import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ReleaseSchema } from '@/api/genproto/shared/findings/v1/findings_pb'
import { noteTitle } from '../charts/note-text'
import { groupVersions, versionNote, versionTimes } from './explain-versions'

const seen = (time: string) => timestampFromDate(new Date(`2026-12-${time}Z`))
const site = (time: string, hostname = 'shop.example.com') =>
  create(ReleaseSchema, { hostname, latestTime: seen(time) })
const app = (platform: string, time: string, version = '2.4.0') =>
  create(ReleaseSchema, { platform, version, latestTime: seen(time) })

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z') })
  return () => vi.useRealTimers()
})

describe('versions that one note would tell of', () => {
  const [late, early] = [site('24T19:20'), site('24T09:12')]
  const [ios, android] = [app('ios', '24T09:10'), app('android', '23T21:40')]
  const other = site('24T18:00', 'app.example.com')

  it.each([
    ["a site's of one day", [late, early], [[late, early]]],
    ["each site's of its own", [late, other, early], [[late, early], [other]]],
    ["an app's version on every system", [ios, android], [[ios, android]]],
    ["an app's versions, each of its own", [ios, app('ios', '23T09:00', '2.5.0-beta.1')], 2],
    ["a site's and an app's", [late, ios], 2],
    ['none that it has no name for', [create(ReleaseSchema, { latestTime: seen('24T19:20') })], []],
  ])('are %s', (_, versions, groups) => {
    const found = groupVersions(versions, 'UTC')
    if (typeof groups === 'number') expect(found).toHaveLength(groups)
    else expect(found).toEqual(groups)
  })

  // The second went out at 20:00 UTC, which is half past one the next night in Kolkata.
  it.each([
    ['UTC', 1],
    ['Asia/Kolkata', 2],
  ])("are of one day as the project's zone has it, in %s", (timeZone, count) =>
    expect(groupVersions([site('23T20:00'), site('23T09:12')], timeZone)).toHaveLength(count),
  )
})

describe('the note about them', () => {
  it.each([
    ['one', [site('24T19:20')], 'New version of shop.example.com'],
    ['several of a day', [site('24T19:20'), site('24T09:12')], '2 new versions of shop.example.com'],
    ["an app's", [app('macos', '24T09:10')], 'Version 2.4.0 on macOS'],
    // The first it went out on is first, as in pug's own note.
    [
      "an app's on two systems",
      [app('ios', '24T09:10'), app('android', '23T21:40')],
      'Version 2.4.0 on Android and iOS',
    ],
  ])('names %s', (_, versions, title) => expect(noteTitle(versionNote(versions))).toBe(title))

  it("is a release by pug, for a person's settings, with the emoji of such a note", () =>
    expect(versionNote([site('24T19:20')])).toMatchObject({
      category: Category.RELEASE,
      origin: Origin.RELEASE,
      emoji: String.fromCodePoint(0x1f4e6),
    }))
})

describe('when they went out', () => {
  it.each([
    ['one', [site('24T19:20')], 'Dec 24, 19:20 UTC'],
    [
      'several, from the first to the last',
      [site('24T19:20'), site('24T12:00'), site('24T09:12')],
      'Dec 24, 09:12 to 19:20 UTC',
    ],
    ['two within a minute', [site('24T19:20:40'), site('24T19:20:05')], 'Dec 24, 19:20 UTC'],
    ["an app's", [app('android', '23T21:40')], 'Dec 23, 21:40 UTC'],
    [
      "an app's on two systems, each its own",
      [app('ios', '24T09:10'), app('android', '23T21:40')],
      'Android Dec 23, 21:40 \u00b7 iOS Dec 24, 09:10 UTC',
    ],
  ])('says of %s', (_, versions, when) => expect(versionTimes(versions, 'UTC')).toBe(when))

  // New York's clocks go back at 06:00 UTC on November 1.
  it('names both zones where the clocks change between two systems', () => {
    const at = (time: string) => timestampFromDate(new Date(`2026-11-01T${time}Z`))
    const [android, ios] = [
      ['android', '05:30'],
      ['ios', '06:30'],
    ].map(([platform, time]) => create(ReleaseSchema, { platform, version: '2.4.0', latestTime: at(time) }))
    // The browser's language decides how a zone is called.
    expect(versionTimes([ios, android], 'America/New_York')).toMatch(
      /^Android Nov 1, 01:30 (EDT|GMT-4) \u00b7 iOS Nov 1, 01:30 (EST|GMT-5)$/,
    )
  })
})
