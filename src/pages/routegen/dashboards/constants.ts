import { plural, t } from '@lingui/core/macro'
// Dashboards use a SINGLE responsive layout: one breakpoint ("lg") that is
// always active (threshold 0) and scales tile widths to the container. This
// keeps edit mode and view mode rendering the same layout instead of diverging
// across breakpoints.
export const BREAKPOINTS = { lg: 0 } as const
export const TILE_MIN_H = 9
export const BREAKDOWN_RESPONSE_LIMIT = 25
// How many values the server keeps of a split that names no limit, which is a 0 (`breakdown_limit` in insights.proto).
export const SERVER_BREAKDOWN_LIMIT = 10
// Per account, so the next one to sign in on this browser doesn't pick up someone else's unsaved dashboard.
export const newDashboardDraftKey = (projectId: string, customerId = '') => `new:${customerId}:${projectId}`

export const untitledDashboard = () => t`Untitled dashboard`
export const untitledTile = () => t`Untitled tile`
export const tileCount = (count: number) => plural(count, { one: '# tile', other: '# tiles' })
