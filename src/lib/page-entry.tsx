import { Fragment, type ReactNode } from 'react'
import { useLocationProperty } from 'wouter/use-browser-location'

// A page reads its address only as it mounts. So a link to one on filters of its own gives its entry in the history a key,
// and the page in PerEntry mounts anew when that changes: for a link on the page itself, and for the way back.
export const chartEntry = () => ({ openedChart: Date.now() })
export const openedChart = (): number | undefined => window.history.state?.openedChart

// Paths that a funnel leads to can have people whom it doesn't count. Only the page it opens says so, and an address
// can be copied, so the entry has it. The entry outlives a reload and that shouldn't, so the page takes it out.
export const pathsEntry = (hasSkippers: boolean) => ({ ...chartEntry(), hasSkippers })
export const openedWithSkippers = (): boolean => window.history.state?.hasSkippers === true
export const forgetSkippers = () => {
  if (openedWithSkippers()) window.history.replaceState({ ...window.history.state, hasSkippers: undefined }, '')
}

export const PerEntry = ({ children }: { children: ReactNode }) => (
  <Fragment key={useLocationProperty(openedChart)}>{children}</Fragment>
)
