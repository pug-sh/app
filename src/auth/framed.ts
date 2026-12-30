import { t } from '@lingui/core/macro'

// Backs up the frame headers in public/_headers, which a self-hosted deployment's web server may not send.
export const isFramed = () => window.self !== window.top

export const framedRefusal = () => ({
  title: t`Open this in its own tab`,
  description: t`Pug doesn't show this page inside another site, so no site can trick you into approving.`,
})
