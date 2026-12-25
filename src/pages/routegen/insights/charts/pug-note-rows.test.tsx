import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ReleaseSchema } from '@/api/genproto/common/releases/v1/releases_pb'
import { AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { PugNoteRows } from './pug-note-rows'

type Release = MessageInitShape<typeof ReleaseSchema>
type Details = MessageInitShape<typeof AnnotationSchema>['details']

const gap = (lastRelease?: Release): Details => ({
  case: 'trafficGap',
  value: { usualDailyVisitorCount: 120n, lastRelease },
})
const shift = (lastRelease?: Release): Details => ({
  case: 'cookielessShift',
  value: {
    visitorCount: 820n,
    cookielessVisitorCount: 492n,
    previousVisitorCount: 5600n,
    previousCookielessVisitorCount: 280n,
    previousDayCount: 14,
    lastRelease,
  },
})
const releaseTime = timestampFromDate(new Date('2026-03-04T20:50:00Z'))

const lastLine = (details: Details, lines = false) => {
  const note = create(AnnotationSchema, { details })
  const { container } = render(<PugNoteRows note={note} timeZone="Pacific/Auckland" lines={lines} />)
  return [...container.querySelectorAll('p')].at(-1)?.textContent
}

describe('the new version that went out last before a fall', () => {
  it.each([
    ['under rows', false],
    ['in the hover box, under lines', true],
  ])("ends pug's note, in the project's zone, %s", (_, lines) => {
    expect(lastLine(gap({ hostname: 'app.example.com', releaseTime }), lines)).toBe(
      'Tracking may have stopped. A new version of app.example.com went out on Mar 5 around 09:50.',
    )
    expect(lastLine(shift({ platform: 'android', version: '2.4.0', releaseTime }), lines)).toBe(
      'The consent banner or SDK setup may have changed. Version 2.4.0 on Android went out on Mar 5 around 09:50.',
    )
  })

  it('is not there where pug saw none', () => {
    expect(lastLine(gap())).toBe('Tracking may have stopped.')
    expect(lastLine(shift())).toBe('The consent banner or SDK setup may have changed.')
  })
})
