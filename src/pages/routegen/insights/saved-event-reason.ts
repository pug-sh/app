import { t } from '@lingui/core/macro'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { findSaved, isSavedKind } from '@/lib/saved-events'
import { eventNames } from '../dashboards/names'
import { takesSavedEvents } from './event-rows'
import { formType } from './sessions'

/** Why a chart can't have the saved event that it has, or undefined where it can. The server refuses it there. */
export const misplacedReason = (spec: InsightQuerySpec) => {
  // Sessions are asked for as a trend, and take none.
  if (takesSavedEvents(formType(spec)) || !eventNames(spec).some(isSavedKind)) return undefined
  return t`Saved events work in Trends and Funnel`
}

const deletedReason = (spec: InsightQuerySpec, saved: readonly SavedEvent[] | null) => {
  const gone = eventNames(spec)
    .map(kind => findSaved(kind, saved))
    .find(each => each?.deleteTime)
  if (!gone) return undefined
  const { displayName } = gone
  return t`“${displayName}” was deleted`
}

/** Why a chart isn't asked for because of its saved events, and what helps. The server says the rest. */
export const savedEventReason = (spec: InsightQuerySpec | undefined, saved: readonly SavedEvent[] | null) => {
  const reason = spec && (misplacedReason(spec) ?? deletedReason(spec, saved))
  return reason ? { reason, hint: t`Pick another event for this chart` } : undefined
}
