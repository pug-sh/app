import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { tsToDate } from '@/lib/timestamp'

// An event's time in ms. The feed always sends one.
export const msOf = (event: ActivityEvent) => tsToDate(event.occurTime)?.getTime() ?? 0
