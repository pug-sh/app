import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import CodeBlock from '@/components/code-block'
import CopyableCode from '@/components/copyable-code'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { PUBLIC_KEY_PLACEHOLDER, publicKeyOf, useApiKeys } from '@/hooks/use-api-keys'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { pollOverviewSchemaAtom } from './overview.atoms'
import { PLATFORM_ORDER, PLATFORMS, type PlatformId, platformLabel } from './setup-platforms'

const SetupMode = ({ project }: { project: Project }) => {
  const poll = useSetAtom(pollOverviewSchemaAtom)
  const { keys, loading: keysLoading, refreshing: keysRefreshing, error: keysError, reload: reloadKeys } = useApiKeys()
  const [platformId, setPlatformId] = useState<PlatformId>('web')
  const [refreshing, setRefreshing] = useState(false)

  const platform = PLATFORMS[platformId]
  const platformName = platformLabel(platformId)

  const publicKey = publicKeyOf(keys)

  // Loading, or the fetch failed: the key is unknown rather than absent, so the placeholder the
  // snippets fall back to isn't true yet, and snippets carrying it withhold Copy.
  const publicKeyPending = keysLoading || !!keysError

  // Poll for the project's first events every 5s. When they land, overviewSchemaAtom gains an
  // event and the page swaps to the dashboard, unmounting this screen and clearing the interval.
  // The request is skipped while the tab is backgrounded (document.hidden).
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) poll()
    }, 5000)
    return () => clearInterval(id)
  }, [poll])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      // An explicit user action deserves feedback the silent background poll skips.
      const ok = await poll()
      if (!ok) toast.error(t`Could not check for events. Please try again.`)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="space-y-8">
      <section>
        <SectionHeader title={t`API Keys`} />
        <div className="max-w-xl">
          <CopyableCode label={t`Project ID`} trackAs="Project ID" value={project.id} />
        </div>
        {keysError ? (
          <div className="mt-3 flex items-center gap-3">
            <p className="text-sm text-muted-foreground">{keysError}</p>
            <Button variant="outline" size="sm" onClick={reloadKeys} disabled={keysRefreshing}>
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : keysLoading || publicKey ? (
          <div className="max-w-xl">
            <CopyableCode label={t`Public Key`} trackAs="Public Key" value={publicKey || null} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            <Trans>
              This project has no public key.{' '}
              <ProjectLink href="/settings/project" className="text-link underline-offset-4 hover:underline">
                Create one
              </ProjectLink>{' '}
              to start sending events.
            </Trans>
          </p>
        )}
      </section>

      <section className="space-y-3">
        <SectionHeader title={t`Install the SDK`} />

        <div className="@container flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex h-7 max-w-full items-center overflow-x-auto rounded-md border border-border text-xs">
            {PLATFORM_ORDER.map((id, i) => (
              <span key={id} className="inline-flex h-full items-center">
                {i > 0 && <span className="h-full w-px bg-border" />}
                <button
                  type="button"
                  translate={typeof PLATFORMS[id].label === 'string' ? 'no' : undefined}
                  onClick={() => setPlatformId(id)}
                  className={cn(
                    'inline-flex h-full items-center gap-1.5 whitespace-nowrap px-2.5 transition-colors @max-[26rem]:px-1',
                    platformId === id ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <img
                    src={PLATFORMS[id].icon}
                    alt=""
                    aria-hidden
                    draggable={false}
                    className="size-4 saturate-[0.5] @max-[37rem]:hidden"
                  />
                  {platformLabel(id)}
                </button>
              </span>
            ))}
          </span>

          <a
            href={platform.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-link underline-offset-4 hover:underline"
          >
            {t`${platformName} docs`}
            <ExternalLink className="size-3" />
          </a>
        </div>

        {platform.needsPrivateKey && (
          <p className="text-xs text-muted-foreground">
            <Trans>
              The server SDK authenticates with a private key.{' '}
              <ProjectLink href="/settings/project" className="text-link underline-offset-4 hover:underline">
                Create one in settings
              </ProjectLink>
              . It is shown once, when created.
            </Trans>
          </p>
        )}

        {platform.sections.map(section => (
          <div key={section.label.id} className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{i18n._(section.label)}</p>
            <CodeBlock
              code={section.code(project.id, publicKey || PUBLIC_KEY_PLACEHOLDER)}
              lang={section.lang}
              copyable={!(publicKeyPending && section.credential === 'public')}
              // Which platform's which snippet got copied: the strongest activation signal on this
              // screen. platformId is stable ('web'/'node'/…); the section's name is our own, never customer text, and
              // stays English here whatever language it shows in.
              context={`sdk_snippet:${platformId}:${section.label.message}`}
            />
          </div>
        ))}
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-4">
        <span className="relative flex size-2" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-link opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-link" />
        </span>
        <p className="text-xs text-muted-foreground">
          <Trans>Waiting for your first events. This page switches to your dashboard automatically.</Trans>
        </p>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <Trans>Check now</Trans>
        </Button>
      </div>
    </div>
  )
}

export default SetupMode
