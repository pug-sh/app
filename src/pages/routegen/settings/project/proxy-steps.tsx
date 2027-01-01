import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { trackFeature } from '@/analytics/pug'
import CopyableCode from '@/components/copyable-code'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { EVENTS_URL, IS_PUG_CLOUD } from '../server-url'

// Cloudflare copies this folder into the customer's own account.
const DEPLOY_URL = 'https://deploy.workers.cloudflare.com/?url=https://github.com/pug-sh/proxy/tree/main/cloudflare'

// The proxy's one setting. It is hosted Pug's address by itself.
export const PROXY_SETTING = 'PUG_URL'

// Puts Pug's proxy into the customer's Cloudflare account, which asks for the setting only in front of a self-hosted Pug.
export const DeployProxy = () => (
  <>
    {!IS_PUG_CLOUD && <CopyableCode label={PROXY_SETTING} trackAs="proxy setting" value={EVENTS_URL} />}
    <a
      href={DEPLOY_URL}
      target="_blank"
      rel="noreferrer"
      onClick={() => trackFeature({ featureId: 'own_domain.deploy', featureName: 'Deploy a proxy' })}
      className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-2')}
    >
      <Trans>Deploy to Cloudflare</Trans>
      <ExternalLink className="size-3" />
    </a>
  </>
)

const Step = ({ at, children }: { at: number; children: ReactNode }) => (
  <li className="flex gap-3 text-sm">
    <span aria-hidden className="w-3 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
      {at}
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </li>
)

// How the proxy gets to `address`, in the customer's Cloudflare account.
export const ProxySteps = ({ address }: { address: string }) => {
  const setting = (
    <code translate="no" className="font-mono text-xs">
      {PROXY_SETTING}
    </code>
  )

  return (
    <ol className="space-y-4">
      <Step at={1}>
        <p>
          {IS_PUG_CLOUD ? (
            <Trans>Put the proxy in your Cloudflare account. There is nothing to fill in.</Trans>
          ) : (
            <Trans>Put the proxy in your Cloudflare account. As {setting}, enter the address of your Pug:</Trans>
          )}
        </p>
        <DeployProxy />
      </Step>
      <Step at={2}>
        <p>
          <Trans>Open it there, and add this route under Settings, Domains & Routes:</Trans>
        </p>
        <CopyableCode label={t`Route`} trackAs="proxy route" value={`${address}/*`} />
      </Step>
    </ol>
  )
}
