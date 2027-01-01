import { Trans } from '@lingui/react/macro'
import { sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'

export const CONSENT_DOCS_URL = 'https://docs.pug.sh/sdks/web/#cookieless-mode'

// Follows a sentence about visitors who haven't accepted tracking.
export const WhyNoProfile = () => (
  <>
    {sentenceGap()}
    <a
      href={CONSENT_DOCS_URL}
      target="_blank"
      rel="noreferrer"
      className="text-link hover:underline underline-offset-4"
    >
      <Trans>Why?</Trans>
    </a>
  </>
)

// Says why a list of people can be missing some: their visits are cookieless, and never make a profile.
export const CookielessNote = ({ className }: { className?: string }) => (
  <p className={cn('text-xs text-muted-foreground', className)}>
    <Trans>Visitors who haven't accepted tracking don't get a profile.</Trans>
    <WhyNoProfile />
  </p>
)
