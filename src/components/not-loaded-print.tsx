import { Trans } from '@lingui/react/macro'

// On paper, in place of what the page builds only once it has scrolled near.
export const NotLoadedPrint = () => (
  <p className="hidden text-xs text-muted-foreground print:block">
    <Trans>Not loaded yet. Scroll to it, then print again.</Trans>
  </p>
)
