import { Trans } from '@lingui/react/macro'
import type { Release } from '@/api/genproto/common/releases/v1/releases_pb'
import { dateFormat, formatLocal } from '@/lib/intl'
import { propertyValueLabel } from '@/lib/property-values'
import { tsToDate, validDate } from '@/lib/timestamp'

// The new version that went out last before something fell or stopped, in a sentence. Its time is when pug first saw it,
// which can be a while after it went out and even after the fall. So the sentence says around when, never how long
// before, and claims no cause. Nothing for one that this build can't name. Without a zone the reader's own clock.
export function LastRelease({ release, timeZone }: { release: Release; timeZone?: string }) {
  const { hostname, platform, version, releaseTime } = release
  const time = validDate(tsToDate(releaseTime))
  if (!time) return null

  const format = (options: Intl.DateTimeFormatOptions) =>
    timeZone ? dateFormat({ ...options, timeZone }).format(time) : formatLocal(time, options)
  const day = format({ month: 'short', day: 'numeric' })
  const clock = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

  // A new element for another version: on a page that a browser has translated, changed text would never show.
  const key = [hostname, platform, version, day, clock].join(' ')
  if (hostname) {
    return (
      <span key={key}>
        <Trans>
          A new version of <span translate="no">{hostname}</span> went out on {day} around {clock}.
        </Trans>
      </span>
    )
  }
  if (!version || !platform) return null
  const system = propertyValueLabel('$platform', platform)
  return (
    <span key={key}>
      <Trans>
        Version <span translate="no">{version}</span> on {system} went out on {day} around {clock}.
      </Trans>
    </span>
  )
}
