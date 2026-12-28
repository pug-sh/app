import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ReleaseSchema } from '@/api/genproto/common/releases/v1/releases_pb'
import { translatePage } from '@/test/page-translator'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { inZone } from '@/test/timezone'
import { LastRelease } from './last-release'

type Release = MessageInitShape<typeof ReleaseSchema>

const at = (time: string) => timestampFromDate(new Date(time))
const releaseTime = at('2026-03-04T20:50:00Z')
const SITE = { hostname: 'app.example.com', releaseTime }
const APP = { platform: 'ios', version: '2.4.0', releaseTime }

const show = (release: Release, timeZone?: string) =>
  render(<LastRelease release={create(ReleaseSchema, release)} timeZone={timeZone} />).container

describe('the last new version', () => {
  it.each<[string, Release, string]>([
    ["a site's", SITE, 'A new version of app.example.com went out on Mar 4 around 20:50.'],
    ["an app's", APP, 'Version 2.4.0 on iOS went out on Mar 4 around 20:50.'],
    [
      "an app's, on a system pug has no name for",
      { ...APP, platform: 'tizen' },
      'Version 2.4.0 on tizen went out on Mar 4 around 20:50.',
    ],
    [
      'one of just after midnight',
      { ...SITE, releaseTime: at('2026-03-05T00:10:00Z') },
      'A new version of app.example.com went out on Mar 5 around 00:10.',
    ],
  ])('is %s', (_, release, text) => expect(show(release, 'UTC').textContent).toBe(text))

  it('has its time in the zone asked for', () =>
    expect(show(SITE, 'Asia/Kolkata').textContent).toMatch(/ went out on Mar 5 around 02:20\.$/))

  it("has its time on the reader's clock otherwise", () =>
    inZone('America/New_York', () => expect(show(SITE).textContent).toMatch(/ went out on Mar 4 around 15:50\.$/)))

  it.each<[string, Release]>([
    ['of something it does not know', { releaseTime }],
    ['without its time', { hostname: 'app.example.com' }],
  ])('is not there %s', (_, release) => expect(show(release, 'UTC').textContent).toBe(''))

  it.each<[string, Release, string]>([
    ['a site', SITE, 'app.example.com'],
    ["an app's version", APP, '2.4.0'],
  ])('leaves the name of %s as it is when a browser translates the page', (_, release, name) => {
    const kept = [...show(release, 'UTC').querySelectorAll('[translate="no"]')]
    expect(kept.map(({ textContent }) => textContent)).toEqual([name])
  })

  it('follows another one on a page that a browser has translated', () => {
    const { container, rerender } = render(<LastRelease release={create(ReleaseSchema, SITE)} timeZone="UTC" />)
    translatePage(container)
    const next = { ...SITE, releaseTime: at('2026-03-06T09:15:00Z') }
    rerender(<LastRelease release={create(ReleaseSchema, next)} timeZone="UTC" />)
    expect(container.textContent).toBe('A new version of app.example.com went out on Mar 6 around 09:15.')
  })

  it('has every word of ours marked, and its day as the language writes it', () => {
    speakTestLanguage()
    expect(show(SITE, 'UTC').textContent).toContain('3月4日')
    show(APP, 'UTC')
    // A system's name is the same in every language.
    expect(unmarkedTexts()).toEqual(['iOS'])
  })
})
