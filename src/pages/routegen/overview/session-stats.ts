import { Code, ConnectError } from '@connectrpc/connect'
import type { TimeRange } from '@/components/date-range-picker'
import { violatedFields } from '@/lib/rpc-error'

// A server that predates SESSION_STATS reads the type's name as unset, so it refuses the type. No server that
// knows the type refuses that field: the transport checks every request against this build's rules first.
export const refusesSessionStats = (err: unknown) =>
  err instanceof ConnectError && err.code === Code.InvalidArgument && violatedFields(err).includes('spec.insight_type')

const HOUR = 3_600_000

// The server's three rules on a comparison period (comparison_before_window, comparison_length and
// comparison_within_a_year), so a comparison they refuse is never asked for. A prior period can break only the last:
// it has the window's length and ends where the window starts, so it starts too far back for any window longer than
// 370 days. An offset shorter than the window breaks the first.
export const comparisonFits = (window: TimeRange, comparison: TimeRange) =>
  comparison.to.getTime() <= window.from.getTime() &&
  comparison.to.getTime() - comparison.from.getTime() <= window.to.getTime() - window.from.getTime() + 96 * HOUR &&
  comparison.from.getTime() >= window.from.getTime() - 8880 * HOUR
