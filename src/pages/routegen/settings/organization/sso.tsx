import { clone } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check, Loader2, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import {
  type DomainSettings,
  DomainStatus,
  type OrgDomain,
  OrgDomainSchema,
  OrgRole,
  type SSOConnection,
} from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { orgsRPCAtom } from '@/api/rpc'
import { roleLabel } from '@/auth/permissions'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Field, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { isComposing } from '@/lib/composing'
import { nameComma } from '@/lib/intl'
import { toastRPCError } from '@/lib/rpc-error'
import { PendingSwitch } from '../pending-switch'
import SettingRow from '../setting-row'
import { ConnectionForm, type ConnectionFormData } from './connection-form'
import { ConnectionRow } from './connection-row'
import { DomainRow } from './domain-row'

const addDomainSchema = () => {
  const notADomain = t`Enter a domain name such as acme.com`
  return z.object({
    // z.regexes.hostname takes an IP address; the proto's hostname rule refuses an all-digit last label.
    domain: z
      .string()
      .trim()
      .regex(z.regexes.hostname, notADomain)
      .refine(domain => !/(^|\.)\d+\.?$/.test(domain), notADomain),
  })
}
type AddDomainFormData = z.infer<ReturnType<typeof addDomainSchema>>

const DomainsHeader = ({ count }: { count?: number }) => (
  <SectionHeader
    title={t`Domains`}
    count={count}
    description={t`Prove your organization owns a domain with a DNS record. Where Google sign-in is available, signing in with a Google Workspace account on a verified domain counts as SSO.`}
  />
)

// ListSSOConnections's only FailedPrecondition is connections being off on the server.
const connectionsNoteFor = (err: unknown) => {
  const code = err instanceof ConnectError ? err.code : undefined
  if (code === Code.FailedPrecondition) {
    return t`SSO connections aren't turned on for this server. Ask its operator to set PUG_SSO_SECRET_KEY.`
  }
  if (code === Code.Unimplemented) return t`This server doesn't support SSO connections yet.`
  return t`Failed to load SSO connections`
}

// Can't collide with a connection id, which is a 20-character xid.
const NEW_CONNECTION = 'new'

const Sso = () => {
  const org = useAtomValue(activeOrgAtom)
  const orgsRPC = useAtomValue(orgsRPCAtom)
  const [settings, setSettings] = useState<DomainSettings | null>(null)
  const [domains, setDomains] = useState<OrgDomain[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [denied, setDenied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [verifying, setVerifying] = useState<string[]>([])
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string[]>([])
  const [updatingSSO, setUpdatingSSO] = useState<string[]>([])
  const [connections, setConnections] = useState<SSOConnection[]>([])
  const [connectionsNote, setConnectionsNote] = useState<string | null>(null)
  const [editingConnection, setEditingConnection] = useState<string | null>(null)
  const [confirmingRemoveConnection, setConfirmingRemoveConnection] = useState<string | null>(null)
  const [removingConnections, setRemovingConnections] = useState<string[]>([])
  const addForm = useForm<AddDomainFormData>({
    resolver: zodResolver(addDomainSchema()),
    defaultValues: { domain: '' },
  })
  const adding = addForm.formState.isSubmitting

  const orgId = org?.id

  const loadConnections = useCallback(
    async ({ keepOnError = false } = {}) => {
      if (!orgId) return
      try {
        setConnections((await orgsRPC.listSSOConnections({ orgId })).connections)
        setConnectionsNote(null)
      } catch (err) {
        const code = err instanceof ConnectError ? err.code : undefined
        // Connections being off shows as the note, not a toast on every reload.
        if (keepOnError && code !== Code.FailedPrecondition && code !== Code.Unimplemented) {
          toastRPCError(err, t`Failed to refresh SSO connections`)
          return
        }
        console.error('Failed to load SSO connections:', err)
        setConnectionsNote(connectionsNoteFor(err))
      }
    },
    [orgId, orgsRPC],
  )

  const load = useCallback(async () => {
    if (!orgId) return
    setLoading(true)
    setError(null)
    setDenied(false)
    try {
      const [resp] = await Promise.all([orgsRPC.listDomains({ orgId }), loadConnections()])
      setSettings(resp.settings ?? null)
      setDomains(resp.domains)
    } catch (err) {
      console.error('Failed to load domains:', err)
      const code = err instanceof ConnectError ? err.code : undefined
      // A demoted admin's role stays stale until a reload, which Retry doesn't do.
      if (code === Code.PermissionDenied) setDenied(true)
      else
        setError(code === Code.Unimplemented ? t`This server doesn't support domains yet.` : t`Failed to load domains`)
    } finally {
      setLoading(false)
    }
  }, [orgId, orgsRPC, loadConnections])

  useEffect(() => {
    load()
  }, [load])

  // After an action, worked or not: a failed reload toasts rather than swapping the page for an error.
  // Connections too: a domain change edits its connection, and a connection change edits its domains.
  const refresh = async () => {
    if (!orgId) return
    try {
      const [resp] = await Promise.all([orgsRPC.listDomains({ orgId }), loadConnections({ keepOnError: true })])
      setSettings(resp.settings ?? null)
      setDomains(resp.domains)
    } catch (err) {
      toastRPCError(err, t`Failed to refresh domains`)
    }
  }

  // The action's own result, so it shows even if the reload fails; the flags only ListDomains sets stay.
  const applyDomain = (updated: OrgDomain | undefined) => {
    if (!updated) return
    setDomains(ds =>
      ds.map(d => {
        if (d.id !== updated.id) return d
        // Not a spread: that drops every unset field, which a message reads from its prototype.
        const merged = clone(OrgDomainSchema, updated)
        merged.orgCreationRestrictedElsewhere = d.orgCreationRestrictedElsewhere
        merged.ssoRequiredElsewhere = d.ssoRequiredElsewhere
        merged.ssoConnectionElsewhere = d.ssoConnectionElsewhere
        return merged
      }),
    )
  }

  const save = async (next: { autoJoinRole: OrgRole; membersCanCreateOrgs: boolean }) => {
    if (!orgId) return
    setSaving(true)
    try {
      const resp = await orgsRPC.setDomainSettings({ orgId, ...next })
      setSettings(resp.settings ?? null)
    } catch (err) {
      toastRPCError(err, t`Failed to update settings`)
    } finally {
      setSaving(false)
    }
  }

  const closeAdd = () => {
    setShowAdd(false)
    addForm.reset()
  }

  const handleAdd = async ({ domain }: AddDomainFormData) => {
    if (!orgId) return
    try {
      const { domain: added } = await orgsRPC.addDomain({ orgId, domain })
      if (added) setDomains(ds => (ds.some(d => d.id === added.id) ? ds : [...ds, added]))
    } catch (err) {
      toastRPCError(err, t`Failed to add domain`)
      return
    }
    closeAdd()
    await refresh()
  }

  // Reloads on failure too, so a domain removed elsewhere drops out instead of failing on every click.
  const handleVerify = async (domain: OrgDomain) => {
    if (!orgId) return
    const { domain: name } = domain
    setVerifying(ids => [...ids, domain.id])
    try {
      applyDomain((await orgsRPC.verifyDomain({ orgId, domainId: domain.id })).domain)
      toast.success(t`${name} is verified`)
    } catch (err) {
      toastRPCError(err, t`Failed to verify domain`)
    }
    await refresh()
    setVerifying(ids => ids.filter(id => id !== domain.id))
  }

  const handleRemove = async (domain: OrgDomain) => {
    if (!orgId) return
    setRemoving(ids => [...ids, domain.id])
    try {
      await orgsRPC.removeDomain({ orgId, domainId: domain.id })
    } catch (err) {
      toastRPCError(err, t`Failed to remove domain`)
    }
    setConfirmingRemove(null)
    await refresh()
    setRemoving(ids => ids.filter(id => id !== domain.id))
  }

  const handleRequireSSO = async (domain: OrgDomain, on: boolean) => {
    if (!orgId) return
    setUpdatingSSO(ids => [...ids, domain.id])
    try {
      applyDomain((await orgsRPC.updateDomain({ orgId, domainId: domain.id, requireSso: on })).domain)
    } catch (err) {
      toastRPCError(err, t`Failed to update Require SSO`)
    }
    await refresh()
    setUpdatingSSO(ids => ids.filter(id => id !== domain.id))
  }

  const handleSaveConnection = async (data: ConnectionFormData) => {
    if (!orgId || !editingConnection) return
    const connectionId = editingConnection === NEW_CONNECTION ? undefined : editingConnection
    const { label } = data
    try {
      const { connection } = await orgsRPC.setSSOConnection({ orgId, ...data, connectionId })
      if (connection) {
        setConnections(cs => {
          if (!cs.some(c => c.id === connection.id)) return [...cs, connection]
          return cs.map(c => (c.id === connection.id ? connection : c))
        })
      }
      let saved = t`${label} is saved`
      if (!connectionId) saved = t`${label} is saved. Add its redirect URL in your identity provider.`
      toast.success(saved)
      // Leave open an editor the user switched to mid-save.
      setEditingConnection(current => (current === editingConnection ? null : current))
    } catch (err) {
      toastRPCError(err, t`Failed to save the SSO connection`)
    }
    await refresh()
  }

  const handleRemoveConnection = async (connection: SSOConnection) => {
    if (!orgId) return
    setRemovingConnections(ids => [...ids, connection.id])
    try {
      await orgsRPC.deleteSSOConnection({ orgId, connectionId: connection.id })
      setConnections(cs => cs.filter(c => c.id !== connection.id))
    } catch (err) {
      toastRPCError(err, t`Failed to remove the SSO connection`)
    }
    setConfirmingRemoveConnection(null)
    await refresh()
    setRemovingConnections(ids => ids.filter(id => id !== connection.id))
  }

  // Its role says admin until a reload, but the server has the last word.
  if (denied) {
    return (
      <section>
        <DomainsHeader />
        <p className="text-sm text-muted-foreground">
          <Trans>Only admins can manage SSO and domains.</Trans>
        </p>
      </section>
    )
  }
  if (!loading && (error || !settings)) {
    return (
      <section>
        <DomainsHeader />
        <LoadError message={error ?? t`Failed to load domains`} retry={load} />
      </section>
    )
  }

  const hasVerified = domains.some(d => d.status === DomainStatus.VERIFIED)
  const autoJoinRole = settings?.autoJoinRole ?? OrgRole.UNSPECIFIED
  const autoJoinOn = autoJoinRole !== OrgRole.UNSPECIFIED
  const canCreateOrgs = settings?.membersCanCreateOrgs ?? true
  const restrictedElsewhere = domains.filter(d => d.orgCreationRestrictedElsewhere).map(d => d.domain)
  const restrictedDomains = <span translate="no">{restrictedElsewhere.join(nameComma())}</span>
  // Turning auto-join on, raising it to Member, or restricting org creation acts on other people, so
  // each needs a verified domain. Going back to the default always works.
  const needsDomain = !!settings && !hasVerified
  let joiningNote = t`These apply to every verified domain, including ones verified later.`
  if (needsDomain) {
    joiningNote = t`These apply to every verified domain, including ones verified later. Verify a domain first.`
  }
  let noOrgNote = t`With auto-join off too, new people on your domains start with no organization until someone invites them.`
  if (autoJoinOn) {
    noOrgNote = t`New people on your domains who don't sign in through SSO start with no organization until someone invites them.`
  }

  // None until the domains are in: landing after a removal, their first answer would still mark its domains as taken.
  const listed = settings ? connections : []

  // Every option is drawn whether or not it can be used yet: that is how an admin learns what a domain is for.
  return (
    <>
      <section>
        <DomainsHeader count={settings ? domains.length : undefined} />
        {domains.map(d => (
          <DomainRow
            key={d.id}
            domain={d}
            verifying={verifying.includes(d.id)}
            confirmingRemove={confirmingRemove === d.id}
            removing={removing.includes(d.id)}
            onVerify={() => handleVerify(d)}
            onConfirmRemove={() => setConfirmingRemove(d.id)}
            onRemove={() => handleRemove(d)}
            onCancelRemove={() => setConfirmingRemove(null)}
            updatingSSO={updatingSSO.includes(d.id)}
            onRequireSSO={on => handleRequireSSO(d, on)}
          />
        ))}

        {showAdd ? (
          <form onSubmit={addForm.handleSubmit(handleAdd)} className="mt-3">
            <Field data-invalid={!!addForm.formState.errors.domain}>
              <div className="flex items-center gap-2">
                <Input
                  {...addForm.register('domain')}
                  // oxlint-disable-next-line pug/no-bare-text -- an example address
                  placeholder="acme.com"
                  translate="no"
                  autoFocus
                  maxLength={253}
                  disabled={adding}
                  aria-invalid={!!addForm.formState.errors.domain}
                  className="flex-1"
                  onKeyDown={e => {
                    if (e.key === 'Escape' && !isComposing(e)) closeAdd()
                  }}
                />
                <button
                  type="submit"
                  disabled={adding}
                  aria-label={t`Add domain`}
                  className="rounded-md p-1 text-link hover:bg-muted disabled:opacity-50"
                >
                  {adding ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={closeAdd}
                  disabled={adding}
                  aria-label={t`Cancel`}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted disabled:opacity-50"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              {addForm.formState.errors.domain && <FieldError errors={[addForm.formState.errors.domain]} />}
            </Field>
          </form>
        ) : (
          <div className="mt-3 flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setShowAdd(true)} disabled={!settings}>
              <Plus />
              <Trans>Add domain</Trans>
            </Button>
            {!settings && (
              <span role="status" className="animate-in delay-500 fade-in fill-mode-backwards">
                <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                <span className="sr-only">
                  <Trans>Loading domains</Trans>
                </span>
              </span>
            )}
          </div>
        )}
      </section>

      <section>
        <SectionHeader
          title={t`SSO connections`}
          count={settings && !connectionsNote ? connections.length : undefined}
          description={t`Sign people in through your company's identity provider, such as Okta, Microsoft Entra ID or Keycloak, over OIDC. Google Workspace needs no connection.`}
        />
        {connectionsNote ? (
          <p className="text-sm text-muted-foreground">{connectionsNote}</p>
        ) : (
          <>
            {listed.map(c =>
              editingConnection === c.id ? (
                <ConnectionForm
                  key={c.id}
                  connection={c}
                  connections={connections}
                  domains={domains}
                  onSave={handleSaveConnection}
                  onCancel={() => setEditingConnection(null)}
                />
              ) : (
                <ConnectionRow
                  key={c.id}
                  connection={c}
                  confirmingRemove={confirmingRemoveConnection === c.id}
                  removing={removingConnections.includes(c.id)}
                  onEdit={() => setEditingConnection(c.id)}
                  onConfirmRemove={() => setConfirmingRemoveConnection(c.id)}
                  onRemove={() => handleRemoveConnection(c)}
                  onCancelRemove={() => setConfirmingRemoveConnection(null)}
                />
              ),
            )}
            {editingConnection === NEW_CONNECTION ? (
              <ConnectionForm
                connections={connections}
                domains={domains}
                onSave={handleSaveConnection}
                onCancel={() => setEditingConnection(null)}
              />
            ) : (
              <div className="mt-3 flex items-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingConnection(NEW_CONNECTION)}
                  disabled={!hasVerified}
                >
                  <Plus />
                  <Trans>Add connection</Trans>
                </Button>
                {needsDomain && (
                  <p className="text-xs text-muted-foreground">
                    <Trans>Verify a domain first.</Trans>
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <SectionHeader title={t`People on your domains`} description={joiningNote} />
        <SettingRow
          label={t`Auto-join`}
          description={t`People who sign in through SSO with an email on a verified domain join this organization.`}
          control={
            settings ? (
              <Switch
                className="align-middle"
                checked={autoJoinOn}
                disabled={saving || (!autoJoinOn && !hasVerified)}
                aria-label={t`Auto-join`}
                onCheckedChange={on =>
                  save({
                    autoJoinRole: on ? OrgRole.VIEWER : OrgRole.UNSPECIFIED,
                    membersCanCreateOrgs: canCreateOrgs,
                  })
                }
              />
            ) : (
              <PendingSwitch />
            )
          }
        />
        {autoJoinOn && (
          <SettingRow
            label={t`Role for new people`}
            description={t`What someone who joins this way starts with.`}
            control={
              <Select
                value={autoJoinRole}
                disabled={saving}
                onValueChange={role =>
                  role !== null && save({ autoJoinRole: role, membersCanCreateOrgs: canCreateOrgs })
                }
              >
                <SelectTrigger size="sm" aria-label={t`Role for new people`}>
                  <SelectValue>{v => roleLabel(v ?? autoJoinRole)}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false} className="w-auto min-w-0 p-1">
                  <SelectItem value={OrgRole.VIEWER}>{roleLabel(OrgRole.VIEWER)}</SelectItem>
                  <SelectItem value={OrgRole.MEMBER} disabled={!hasVerified}>
                    {roleLabel(OrgRole.MEMBER)}
                  </SelectItem>
                </SelectContent>
              </Select>
            }
          />
        )}
        <SettingRow
          label={t`Let people on your domains create organizations`}
          description={t`When off, they can't create organizations, and don't get one at sign-up. Admins of this organization still can.`}
          control={
            settings ? (
              <Switch
                className="align-middle"
                checked={canCreateOrgs}
                disabled={saving || (canCreateOrgs && !hasVerified)}
                aria-label={t`Let people on your domains create organizations`}
                onCheckedChange={on => save({ autoJoinRole, membersCanCreateOrgs: on })}
              />
            ) : (
              <PendingSwitch />
            )
          }
        >
          {restrictedElsewhere.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              <Trans>Also turned off by another organization that verified {restrictedDomains}.</Trans>
            </p>
          )}
          {hasVerified && !canCreateOrgs && <p className="mt-1 text-xs text-muted-foreground">{noOrgNote}</p>}
        </SettingRow>
      </section>
    </>
  )
}

export default Sso
