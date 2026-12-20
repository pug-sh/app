// Dashboards use a SINGLE responsive layout: one breakpoint ("lg") that is
// always active (threshold 0) and scales tile widths to the container. This
// keeps edit mode and view mode rendering the same layout instead of diverging
// across breakpoints.
export const BREAKPOINTS = { lg: 0 } as const
export const TILE_MIN_H = 9
export const BREAKDOWN_RESPONSE_LIMIT = 25
export const newDashboardDraftKey = (projectId: string) => `new:${projectId}`

export const UNTITLED_DASHBOARD_NAME = 'Untitled dashboard'
