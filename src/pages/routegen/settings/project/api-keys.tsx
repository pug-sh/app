import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check, Copy, ExternalLink, KeyRound, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { trackEvent } from '@/analytics/pug'
import { type ApiKey, ApiKeyKind } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { projectsRPCAtom } from '@/api/rpc'
import { Can } from '@/auth/can'
import HoverSwap from '@/components/hover-swap'
import SectionHeader from '@/components/section-header'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { useApiKeys } from '@/hooks/use-api-keys'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { formatRelative } from '@/hooks/use-relative-time'
import { useTakeBack } from '@/hooks/use-take-back'
import { isComposing } from '@/lib/composing'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, tsToDate } from '@/lib/timestamp'

const SKELETON_BLOCKS = ['h-3 w-full max-w-16', 'mr-4 h-5 w-15', 'h-3 w-full max-w-42', 'h-3 w-10', []]

const AUTH_DOCS_URL = 'https://docs.pug.sh/docs/get-started/authentication'

// Total over ApiKeyKind so a new kind must declare a label (same compile-safety as ROLE_LABEL).
const KIND_LABEL: Record<ApiKeyKind, MessageDescriptor | null> = {
  [ApiKeyKind.UNSPECIFIED]: null,
  [ApiKeyKind.PUBLIC]: msg({ message: 'Public', context: 'an API key' }),
  [ApiKeyKind.PRIVATE]: msg`Private`,
}

// proto3 enums are open: a kind off the wire may not be a declared key (e.g. shipped
// backend-first). An unknown one has no label, as in roleLabel.
const kindLabel = (kind: ApiKeyKind) => {
  const label = KIND_LABEL[kind]
  return label ? i18n._(label) : ''
}

const revokeLabel = ({ displayName: name, kind }: ApiKey) => {
  if (name) return t`Revoke ${name} key`
  if (kind === ApiKeyKind.PUBLIC) return t`Revoke Public key`
  if (kind === ApiKeyKind.PRIVATE) return t`Revoke Private key`
  return t`Revoke key`
}

// A key's value in the list. A private key has none to copy: only the mask the server rendered at
// creation ("prv_...3f9c"), which is there to tell a project's private keys apart.
const KeyValue = ({ apiKey }: { apiKey: ApiKey }) => {
  const { copied, copy } = useCopyToClipboard()
  const { key, kind, masked } = apiKey

  if (kind !== ApiKeyKind.PUBLIC) {
    return (
      <code translate="no" className="font-mono text-xs text-muted-foreground">
        {masked}
      </code>
    )
  }

  return (
    <button
      type="button"
      onClick={() => copy(key, 'api_key:public')}
      // The key value is this cell's only content, and an aria-label would replace it as the
      // button's accessible name, leaving a screen reader no way to read the key itself.
      aria-label={t`Copy key ${key}`}
      className="group/copy inline-flex items-center gap-1.5 text-left font-mono text-xs transition-colors hover:text-foreground"
    >
      <span translate="no" className="break-all">
        {key}
      </span>
      {copied ? (
        <Check className="size-3 shrink-0 text-positive" />
      ) : (
        <Copy className="size-3 shrink-0 opacity-0 transition-opacity group-hover/copy:opacity-100 any-pointer-coarse:opacity-100 print:hidden" />
      )}
    </button>
  )
}

// The one and only sighting of a private key. It is unrecoverable once dismissed, so this
// waits for an explicit Done rather than clearing itself on the next render or a timer.
const NewPrivateKey = ({ value, onDismiss }: { value: string; onDismiss: () => void }) => {
  const { copied, copy } = useCopyToClipboard()

  return (
    <div data-lost-on-reload className="mb-4 rounded-md border border-border bg-muted/40 p-3">
      <div className="mb-2 flex items-center gap-2">
        <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
        <p className="text-xs font-medium">
          <Trans>Copy this key now. It is never shown again.</Trans>
        </p>
      </div>
      <div className="flex items-center gap-2">
        <code translate="no" className="flex-1 break-all rounded bg-background px-2 py-1.5 font-mono text-xs">
          {value}
        </code>
        {/*
          Deliberately no copy context: this is the once-shown private key, a live secret. The
          event would carry only the label, never the value, but we don't emit analytics tied to
          handling a secret at all. api_key_created (scope: Private) already records that a private
          key was minted, which is the activation signal; the copy itself stays untracked.
        */}
        <Button variant="outline" size="sm" className="shrink-0" onClick={() => copy(value)}>
          {copied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
          <span>{copied ? t`Copied` : t`Copy`}</span>
        </Button>
        <Button variant="ghost" size="sm" className="shrink-0" onClick={onDismiss}>
          <Trans>Done</Trans>
        </Button>
      </div>
    </div>
  )
}

const ApiKeys = () => {
  const projectHeaders = useAtomValue(projectHeaderAtom)
  const projectsRPC = useAtomValue(projectsRPCAtom)
  const { keys, loading, refreshing, error, reload } = useApiKeys()

  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ApiKeyKind>(ApiKeyKind.PUBLIC)
  const [creating, setCreating] = useState(false)
  const [newPrivateKey, setNewPrivateKey] = useState<string | null>(null)
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null)
  const question = useTakeBack(confirmingRevoke !== null, () => setConfirmingRevoke(null))
  const [revoking, setRevoking] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const closeCreate = () => {
    setShowCreate(false)
    setName('')
    setKind(ApiKeyKind.PUBLIC)
  }

  const handleCreate = async () => {
    if (!projectHeaders) return
    setCreating(true)
    try {
      const resp = await projectsRPC.createApiKey({ kind, displayName: name.trim() }, { headers: projectHeaders })
      // scope, not displayName: which kind gets minted is the signal (a private key means someone
      // is wiring up a server SDK), while the name is the customer's own free text and buys nothing.
      trackEvent('api_key_created', {
        apiKeyId: resp.apiKey?.id ?? '',
        scope: kind === ApiKeyKind.PRIVATE ? 'Private' : 'Public',
      })
      // A private key is returned exactly once, here: hold it until dismissed. A public key needs
      // no banner: ListApiKeys returns its value in full, every time.
      if (kind === ApiKeyKind.PRIVATE) setNewPrivateKey(resp.key)
      closeCreate()
      await reload()
    } catch (err) {
      toastRPCError(err, t`Failed to create API key`)
    } finally {
      setCreating(false)
    }
  }

  const handleRevoke = async (id: string) => {
    if (!projectHeaders) return
    setRevoking(id)
    try {
      await projectsRPC.deleteApiKey({ id }, { headers: projectHeaders })
      trackEvent('api_key_revoked', { apiKeyId: id })
      setConfirmingRevoke(null)
      await reload()
    } catch (err) {
      toastRPCError(err, t`Failed to revoke API key`)
    } finally {
      setRevoking(null)
    }
  }

  return (
    <section>
      <SectionHeader
        title={t`API keys`}
        count={loading || error ? undefined : keys.length}
        description={
          // Two lines, one per kind: spans (not divs) because SectionHeader renders this inside a <p>.
          <>
            <span className="block">
              <Trans>Public keys ship in your app and send events.</Trans>
            </span>
            <span className="block">
              <Trans>Private keys authenticate server-side callers and are shown once, when created.</Trans>
              {sentenceGap()}
              <a
                href={AUTH_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-link underline-offset-4 hover:underline"
              >
                <Trans>Authentication docs</Trans>
                <ExternalLink className="size-3" />
              </a>
            </span>
          </>
        }
      />

      {newPrivateKey && <NewPrivateKey value={newPrivateKey} onDismiss={() => setNewPrivateKey(null)} />}

      {error ? (
        <div className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={reload} disabled={refreshing}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : (
        <>
          {loading || keys.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full">
                {/* Set, so the columns stay put when the keys land. */}
                <colgroup>
                  <col className="w-[32%]" />
                  <col className="w-[13%]" />
                  <col className="w-[33%]" />
                  <col className="w-[17%]" />
                  <col className="w-[5%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    <th className="py-2 pr-4 text-left font-medium">
                      <Trans>Name</Trans>
                    </th>
                    <th className="py-2 pr-4 text-left font-medium">
                      <Trans>Type</Trans>
                    </th>
                    <th className="py-2 pr-4 text-left font-medium">
                      <Trans>Key</Trans>
                    </th>
                    <th className="py-2 pr-4 text-left font-medium">
                      <Trans context="a column of API keys">Created</Trans>
                    </th>
                    <th className="w-8" />
                  </tr>
                </thead>
                {loading && <SkeletonRows className="h-10.75" blocks={SKELETON_BLOCKS} rows={2} />}
                <tbody>
                  {keys.map(k => {
                    const created = tsToDate(k.createTime)
                    return (
                      <tr
                        key={k.id}
                        className="group border-b border-border/50 transition-colors hover:bg-muted/40"
                        onMouseLeave={() => setConfirmingRevoke(null)}
                      >
                        <td translate="no" className="py-2.5 pr-4 text-sm">
                          {k.displayName || <span className="text-muted-foreground">–</span>}
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge variant="secondary" className="text-xs">
                            {kindLabel(k.kind)}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-4">
                          <KeyValue apiKey={k} />
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-muted-foreground">
                          {created ? (
                            <HoverSwap primary={formatRelative(created)} secondary={formatDateTime(created)} />
                          ) : (
                            '–'
                          )}
                        </td>
                        <td className="py-2.5 text-right">
                          <Can action="delete" resource="api_key">
                            {revoking === k.id ? (
                              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                            ) : confirmingRevoke === k.id ? (
                              <button
                                ref={question}
                                type="button"
                                onClick={() => handleRevoke(k.id)}
                                className="whitespace-nowrap text-xs font-medium text-negative underline-offset-2 hover:underline print:hidden"
                              >
                                <Trans>Revoke?</Trans>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmingRevoke(k.id)}
                                aria-label={revokeLabel(k)}
                                className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-negative focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </Can>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              <Trans>This project has no API keys.</Trans>
            </p>
          )}

          {/* Creating a key is admin-only (api_key:create); everyone else just sees the list. */}
          <Can action="create" resource="api_key">
            {showCreate ? (
              <div className="mt-3 flex items-center gap-2">
                <Input
                  ref={inputRef}
                  placeholder={t`Key name (optional)`}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  onKeyDown={e => {
                    if (isComposing(e)) return
                    if (e.key === 'Enter') handleCreate()
                    if (e.key === 'Escape') closeCreate()
                  }}
                  maxLength={150}
                  disabled={creating}
                  className="flex-1"
                />
                <Select value={kind} onValueChange={v => setKind(v ?? ApiKeyKind.PUBLIC)} disabled={creating}>
                  <SelectTrigger className="shrink-0">
                    <SelectValue>{v => kindLabel(v ?? ApiKeyKind.PUBLIC)}</SelectValue>
                  </SelectTrigger>
                  {/* The trigger renders from SelectValue's render fn, not from ItemText, so these
                        descriptions stay in the dropdown instead of collapsing into the closed trigger. */}
                  <SelectContent align="start" alignItemWithTrigger={false} className="w-auto min-w-0 p-1">
                    <SelectItem value={ApiKeyKind.PUBLIC} className="py-1.5">
                      <div className="flex flex-col gap-0.5">
                        <span>{kindLabel(ApiKeyKind.PUBLIC)}</span>
                        <span className="text-xs text-muted-foreground">
                          <Trans>Safe to ship in your app. Sends events.</Trans>
                        </span>
                      </div>
                    </SelectItem>
                    <SelectItem value={ApiKeyKind.PRIVATE} className="py-1.5">
                      <div className="flex flex-col gap-0.5">
                        <span>{kindLabel(ApiKeyKind.PRIVATE)}</span>
                        <span className="text-xs text-muted-foreground">
                          <Trans>Server-side only. Shown once, at creation.</Trans>
                        </span>
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={creating}
                  aria-label={t`Create key`}
                  className="rounded-md p-1 text-link hover:bg-muted disabled:opacity-50"
                >
                  {creating ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={closeCreate}
                  aria-label={t`Cancel`}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              // Barred while an uncopied private key is on screen: the slot holds one, so a
              // second create would overwrite a value that cannot be recovered.
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setShowCreate(true)
                  setTimeout(() => inputRef.current?.focus(), 0)
                }}
                disabled={loading || !!newPrivateKey}
                className="mt-3"
              >
                <Plus />
                <Trans>New key</Trans>
              </Button>
            )}
          </Can>
        </>
      )}
    </section>
  )
}

export default ApiKeys
