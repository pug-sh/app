import { create } from '@bufbuild/protobuf'
import { type Duration, DurationSchema } from '@bufbuild/protobuf/wkt'

export type FunnelOptions = {
  conversionWindow: Duration | undefined
  includeStepTiming: boolean
}

// Protobuf Duration's upper bound. The funnel only takes positive whole seconds.
const MAX_DURATION_SECONDS = 315_576_000_000n

export const conversionWindowFromSeconds = (seconds: bigint) =>
  seconds > 0n && seconds <= MAX_DURATION_SECONDS ? create(DurationSchema, { seconds }) : undefined

export const readConversionWindow = (seconds: string) =>
  /^\d{1,12}$/.test(seconds) ? conversionWindowFromSeconds(BigInt(seconds)) : undefined

export const durationSeconds = (duration?: Duration) =>
  duration && Number(duration.seconds) + duration.nanos / 1_000_000_000
