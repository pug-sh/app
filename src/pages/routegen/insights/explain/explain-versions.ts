import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { Release } from '@/api/genproto/shared/findings/v1/findings_pb'
import { propertyValueLabel } from '@/lib/property-values'
import { zoneOffsetMs } from '@/lib/timezone'
import { fmtDay } from '../charts/helpers'
import { formatWhen } from '../charts/note-text'

// A package, which pug's own notes about new versions have.
const EMOJI = '\u{1f4e6}'

// When pug first saw a version.
const seenAt = ({ latestTime }: Release) => (latestTime ? timestampDate(latestTime) : new Date(0))

const earliestFirst = (releases: Release[]) => [...releases].sort((a, b) => seenAt(a).getTime() - seenAt(b).getTime())

// New versions by the note of pug's that would tell of them: a website's of one day together, and an app's version on all
// its systems. The groups are in the order of their first, and leave out one that this build has no name for.
export const groupVersions = (releases: Release[], timeZone: string) => {
  const groups = new Map<string, Release[]>()
  for (const release of releases) {
    const { hostname, version } = release
    if (!hostname && !version) continue
    const key = `${hostname} ${hostname ? fmtDay(seenAt(release), timeZone) : version}`
    groups.set(key, [...(groups.get(key) ?? []), release])
  }
  return [...groups.values()]
}

// The note pug would write about such a group, for its title and for the settings that hide it.
export const versionNote = (group: Release[]) => {
  const [{ hostname, version }] = group
  const platforms = earliestFirst(group).map(({ platform, latestTime }) => ({ platform, releaseTime: latestTime }))
  return create(AnnotationSchema, {
    emoji: EMOJI,
    category: Category.RELEASE,
    origin: Origin.RELEASE,
    details: {
      case: 'release',
      value: {
        target: hostname
          ? { case: 'website', value: { hostname, versionCount: BigInt(group.length) } }
          : { case: 'app', value: { version, platforms } },
      },
    },
  })
}

// When pug first saw the versions of a group: a website's from the first to the last, and an app's on each system.
export const versionTimes = (group: Release[], timeZone: string) => {
  const sorted = earliestFirst(group)
  const [start, end] = [seenAt(sorted[0]), seenAt(sorted[sorted.length - 1])]
  if (sorted.length === 1) return formatWhen({ start }, timeZone)
  if (sorted[0].hostname) return formatWhen({ start, end }, timeZone, undefined, { length: false })

  // One name of the zone does for all, unless the clocks change in between.
  const changes = zoneOffsetMs(timeZone, start) !== zoneOffsetMs(timeZone, end)
  const times = sorted.map((release, i) => {
    const when = formatWhen({ start: seenAt(release) }, timeZone, undefined, {
      zone: changes || i === sorted.length - 1,
    })
    return `${propertyValueLabel('$platform', release.platform)} ${when}`
  })
  return times.join(' \u00b7 ')
}
