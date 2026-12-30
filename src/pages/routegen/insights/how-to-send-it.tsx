import { Trans } from '@lingui/react/macro'

const EACH_TRY_URL = 'https://docs.pug.sh/get-started/concepts/#an-id-for-each-try'

// To the docs on an ID that every step of a try is sent with.
export const HowToSendIt = () => (
  <a
    href={EACH_TRY_URL}
    target="_blank"
    rel="noreferrer"
    className="text-link underline-offset-4 hover:underline print:hidden"
  >
    <Trans>How to send it</Trans>
  </a>
)
