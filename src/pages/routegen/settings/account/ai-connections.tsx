import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ExternalLink, Loader2, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Grant } from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import HoverSwap from '@/components/hover-swap'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelative } from '@/hooks/use-relative-time'
import { useTakeBack } from '@/hooks/use-take-back'
import { nameComma, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, tsToDate, validDate } from '@/lib/timestamp'
import CopyValue from '../copy-value'
import { IS_PUG_CLOUD, SERVER_URL } from '../server-url'
import SettingRow from '../setting-row'
import { grantsAtom, loadGrantsAtom, revokeGrantAtom } from './grants.atoms'

const MCP_DOCS_URL = 'https://docs.pug.sh/mcp/'
// Sign-in works only at the OAuth issuer's /mcp, so this assumes the API origin is PUG_API_BASE_URL, as on Pug Cloud.
const MCP_URL = `${SERVER_URL}/mcp`
// Both listings connect to Pug Cloud's /mcp, so only Pug Cloud links to them.
const LISTINGS = IS_PUG_CLOUD
  ? [
      {
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name
        app: 'Claude',
        label: msg`Pug in Claude's directory`,
        url: 'https://claude.ai/directory/pug',
      },
      {
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name
        app: 'ChatGPT',
        label: msg`Pug in ChatGPT's plugins`,
        url: 'https://chatgpt.com/plugins/plugin_asdk_app_6af72bdabb608191b3fcd1b20baa12bc',
      },
    ]
  : []

const connectHint = () => {
  if (LISTINGS.length > 0) {
    return t`Connect Claude or ChatGPT from its listing, or add the server URL to another MCP client that can sign in, then click Allow when Pug asks.`
  }
  return t`Add the server URL to Claude or another MCP client that can sign in, then click Allow when Pug asks.`
}

const disconnectLabel = (host: string) => t`Disconnect ${host}`

const OutLink = ({ href, children }: { href: string; children: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="inline-flex items-center gap-1 text-link underline-offset-4 hover:underline"
  >
    {children}
    <ExternalLink className="size-3" />
  </a>
)

const When = ({ grant, field }: { grant: Grant; field: 'createTime' | 'lastUsedTime' }) => {
  const date = validDate(tsToDate(grant[field]))
  if (!date) return '–'
  return <HoverSwap primary={formatRelative(date)} secondary={formatDateTime(date)} />
}

const AiConnections = () => {
  const result = useAtomValue(grantsAtom)
  const load = useSetAtom(loadGrantsAtom)
  const revoke = useSetAtom(revokeGrantAtom)
  const [confirming, setConfirming] = useState<string | null>(null)
  const question = useTakeBack(confirming !== null, () => setConfirming(null))
  const [revoking, setRevoking] = useState<string | null>(null)

  useEffect(() => {
    void load()
  }, [load])

  const disconnect = async (grant: Grant) => {
    setRevoking(grant.id)
    try {
      await revoke(grant.id)
      setConfirming(null)
    } catch (err) {
      const host = grant.clientHost
      toastRPCError(err, t`Couldn't disconnect ${host}`)
    } finally {
      setRevoking(null)
    }
  }

  if (result?.enabled === false) return null

  const connected = () => {
    if (!result) {
      return (
        <div role="status" aria-label={t`Loading connected apps`} className="py-1">
          <Skeleton className="h-3 w-40 bg-muted-foreground/15" />
        </div>
      )
    }
    if (result.enabled === null) return <LoadError message={t`Couldn't load your connected apps`} retry={load} />
    if (result.grants.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          <Trans>No apps are connected.</Trans>
        </p>
      )
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>App</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Orgs</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Connected</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Last used</Trans>
              </th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {result.grants.map(grant => (
              <tr
                key={grant.id}
                className="group border-b border-border/50 transition-colors hover:bg-muted/40"
                onMouseLeave={() => setConfirming(null)}
              >
                <td className="py-2.5 pr-4">
                  <div translate="no" className="text-sm">
                    {grant.clientHost}
                  </div>
                  {/* Anyone can write any name into their app's details, so the host names the app. */}
                  {grant.clientName && (
                    <div translate="no" className="text-xs text-muted-foreground">
                      {grant.clientName}
                    </div>
                  )}
                </td>
                <td translate="no" className="py-2.5 pr-4 text-sm">
                  {grant.orgs.length > 0 ? grant.orgs.map(org => org.displayName).join(nameComma()) : '–'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-muted-foreground">
                  <When grant={grant} field="createTime" />
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-muted-foreground">
                  <When grant={grant} field="lastUsedTime" />
                </td>
                <td className="py-2.5 text-right">
                  {revoking === grant.id ? (
                    <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                  ) : confirming === grant.id ? (
                    <button
                      ref={question}
                      type="button"
                      onClick={() => disconnect(grant)}
                      className="whitespace-nowrap text-xs font-medium text-negative underline-offset-2 hover:underline print:hidden"
                    >
                      <Trans>Disconnect?</Trans>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming(grant.id)}
                      aria-label={disconnectLabel(grant.clientHost)}
                      className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-destructive/10 hover:text-negative focus-visible:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
                    >
                      <Unplug className="size-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  // The list goes last, since only the server knows how long it is.
  return (
    <>
      <section>
        <SectionHeader
          title={t`AI connections`}
          description={
            <>
              <Trans>Let an AI app work in Pug as you.</Trans>
              {sentenceGap()}
              {connectHint()}
              {sentenceGap()}
              <OutLink href={MCP_DOCS_URL}>{t`Setup guide`}</OutLink>
            </>
          }
        />
        {LISTINGS.map(listing => (
          <SettingRow
            key={listing.app}
            label={listing.app}
            field
            control={<OutLink href={listing.url}>{i18n._(listing.label)}</OutLink>}
          />
        ))}
        <SettingRow
          label={t`Server URL`}
          field
          control={<CopyValue label={t`Server URL`} trackAs="Server URL" value={MCP_URL} />}
        />
      </section>

      <section>
        <SectionHeader
          title={t`Connected apps`}
          count={result?.enabled ? result.grants.length : undefined}
          description={t`Each works in every project in the orgs you were in when you connected it. Disconnect one and its next request fails.`}
        />
        {connected()}
      </section>
    </>
  )
}

export default AiConnections
