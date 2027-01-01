import { Trans } from '@lingui/react/macro'

/** What a row says of an event that came without the person. */
export const PassiveWord = () => (
  <span className="text-xs text-faint">
    <Trans context="an event that came in while the person wasn't there">passive</Trans>
  </span>
)
