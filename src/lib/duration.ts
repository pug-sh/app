import { t } from '@lingui/core/macro'

export const formatDuration = (ms: number) => {
  if (ms < 1000) return t`< 1s`
  const total = Math.floor(ms / 1000)
  const seconds = total % 60
  if (total < 60) return t`${seconds}s`
  const minutes = Math.floor(total / 60) % 60
  if (total < 3600) return t`${minutes}m ${seconds}s`
  const hours = Math.floor(total / 3600)
  return t`${hours}h ${minutes}m`
}

const twoDigits = (n: number) => String(n).padStart(2, '0')

// As a player's clock reads it: `0:12`, `1:10`, `1:02:03`, and `-0:12` for what came before the start.
export const replayClock = (ms: number) => {
  const s = Math.floor(Math.abs(ms) / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  const minus = ms < 0 && s > 0 ? '-' : ''
  if (h > 0) return `${minus}${h}:${twoDigits(m)}:${twoDigits(s % 60)}`
  return `${minus}${m}:${twoDigits(s % 60)}`
}
