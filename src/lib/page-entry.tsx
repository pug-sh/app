import { Fragment, type ReactNode } from 'react'
import { useLocationProperty } from 'wouter/use-browser-location'

// A page reads its address only as it mounts. So a link to one on filters of its own gives its entry in the history a key,
// and the page in PerEntry mounts anew when that changes: for a link on the page itself, and for the way back.
export const chartEntry = () => ({ openedChart: Date.now() })
export const openedChart = (): number | undefined => window.history.state?.openedChart

export const PerEntry = ({ children }: { children: ReactNode }) => (
  <Fragment key={useLocationProperty(openedChart)}>{children}</Fragment>
)
