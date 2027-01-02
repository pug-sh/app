import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check, History, Loader2, Plus, Trash2, Users, X } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { InvitationStatus, type OrgInvitation, type OrgMember, OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { orgsRPCAtom } from '@/api/rpc'
import { Can, useCan } from '@/auth/can'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { roleLabel } from '@/auth/permissions'
import Page from '@/components/layout/page'
import SectionHeader from '@/components/section-header'
import StatusLabel from '@/components/status-label'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { useTakeBack } from '@/hooks/use-take-back'
import { isComposing } from '@/lib/composing'
import { EMAIL_PATTERN } from '@/lib/email'
import { toastRPCError } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'

const inviteEmail = z.string().trim().regex(EMAIL_PATTERN)

const omitKey = <T,>(obj: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = obj
  return rest
}

// Still listed once it lapses, though accepting it is refused until a resend renews it.
const InvitationState = ({ expiresAt }: { expiresAt: string }) => {
  const at = Date.parse(expiresAt)
  if (Number.isFinite(at) && at <= Date.now())
    return (
      <StatusLabel tone="caution">
        <Trans>Expired</Trans>
      </StatusLabel>
    )
  return (
    <StatusLabel tone="neutral">
      <Trans>Pending</Trans>
    </StatusLabel>
  )
}

const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .slice(0, 2)
    .map(s => s[0]?.toUpperCase() ?? '')
    .join('')

// Stays for a moment. It goes sooner with its row, or as the next change starts, and takes its timer along.
const RoleSaved = ({ onOver }: { onOver: () => void }) => {
  const over = useEffectEvent(onOver)
  useEffect(() => {
    const timer = setTimeout(over, 1500)
    return () => clearTimeout(timer)
  }, [])
  return <Check className="w-3.5 h-3.5 text-positive" />
}

// As tall as a member's row.
const SkeletonMember = () => (
  <div className="flex items-center gap-3 py-2">
    <Skeleton className="size-7 rounded-full bg-muted-foreground/15" />
    <div>
      <Skeleton className="mt-1 h-3 w-32 bg-muted-foreground/15" />
      <Skeleton className="mt-1.5 mb-0.5 h-3 w-44 bg-muted-foreground/15" />
    </div>
  </div>
)

const Members = () => {
  const org = useAtomValue(activeOrgAtom)
  const orgsRPC = useAtomValue(orgsRPCAtom)
  const myCustomerId = useAtomValue(customerIdAtom)
  const can = useCan()
  const canEditRole = can('update', 'member')
  // Null until answered.
  const [members, setMembers] = useState<OrgMember[] | null>(null)
  const [invitations, setInvitations] = useState<OrgInvitation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showInvite, setShowInvite] = useState(false)
  const [email, setEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<OrgRole>(OrgRole.MEMBER)
  const [inviting, setInviting] = useState(false)
  const [resending, setResending] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [roleStatus, setRoleStatus] = useState<Record<string, 'saving' | 'saved'>>({})
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null)
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null)
  const removeQuestion = useTakeBack(confirmingRemove !== null, () => setConfirmingRemove(null))
  const revokeQuestion = useTakeBack(confirmingRevoke !== null, () => setConfirmingRevoke(null))
  const inputRef = useRef<HTMLInputElement>(null)

  const fetchData = useCallback(async () => {
    if (!org) return
    setMembers(null)
    // Somebody can be in the next list too.
    setRoleStatus({})
    setError(null)
    // Invitations are admin-only (invitation:read). A plain member would get
    // PermissionDenied, so skip the call entirely instead of toasting an error.
    const canReadInvites = can('read', 'invitation')
    const [membersResult, invitesResult] = await Promise.allSettled([
      orgsRPC.listMembers({ orgId: org.id }),
      canReadInvites ? orgsRPC.listInvitations({ orgId: org.id }) : Promise.resolve(undefined),
    ])
    if (membersResult.status === 'fulfilled') {
      setMembers(membersResult.value.members)
    } else {
      console.error('Failed to load members:', membersResult.reason)
    }
    if (invitesResult.status === 'fulfilled') {
      setInvitations(invitesResult.value?.invitations ?? [])
    } else {
      console.error('Failed to load invitations:', invitesResult.reason)
    }
    if (membersResult.status === 'rejected' && invitesResult.status === 'rejected') {
      setError(t`Failed to load members`)
    } else if (membersResult.status === 'rejected') {
      setError(t`Failed to load members list`)
    } else if (invitesResult.status === 'rejected') {
      toast.error(t`Failed to load invitations`)
    }
  }, [org, orgsRPC, can])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const closeInvite = () => {
    setShowInvite(false)
    setEmail('')
    setInviteRole(OrgRole.MEMBER)
  }

  const pendingInvitations = invitations?.filter(inv => inv.status !== InvitationStatus.ACCEPTED) ?? []

  const handleInvite = async () => {
    if (!org || !email.trim()) return
    const parsed = inviteEmail.safeParse(email)
    if (!parsed.success) {
      toast.error(t`Enter a valid email address`)
      return
    }
    if (pendingInvitations.some(inv => inv.email.toLowerCase() === parsed.data.toLowerCase())) {
      toast.error(t`This address already has an invitation. Resend it from the list below.`)
      return
    }
    setInviting(true)
    try {
      const { invitation } = await orgsRPC.inviteMember({ orgId: org.id, email: parsed.data, role: inviteRole })
      // First, where the server lists the newest.
      if (invitation) setInvitations(list => list && [invitation, ...list])
      closeInvite()
      // They failed to load, and the new one alone would pass for all of them.
      if (!invitations) {
        orgsRPC.listInvitations({ orgId: org.id }).then(
          resp => setInvitations(resp.invitations),
          err => toastRPCError(err, t`Failed to load invitations`),
        )
      }
    } catch (err) {
      toastRPCError(err, t`Failed to send invitation`)
    } finally {
      setInviting(false)
    }
  }

  const handleRoleChange = async (member: OrgMember, role: OrgRole) => {
    if (!org) return
    const { customerId } = member
    const show = (role: OrgRole) =>
      setMembers(ms => ms && ms.map(m => (m.customerId === customerId ? { ...m, role } : m)))
    show(role)
    setRoleStatus(s => ({ ...s, [customerId]: 'saving' }))
    try {
      await orgsRPC.updateMemberRole({ orgId: org.id, customerId, role })
      setRoleStatus(s => ({ ...s, [customerId]: 'saved' }))
    } catch (err) {
      show(member.role)
      setRoleStatus(s => omitKey(s, customerId))
      toastRPCError(err, t`Failed to update role`)
    }
  }

  const handleResend = async (invitationId: string) => {
    if (!org) return
    setResending(invitationId)
    try {
      const { invitation } = await orgsRPC.resendInvite({ orgId: org.id, invitationId })
      // A resend renews the expiry, so an expired row reads pending again.
      if (invitation) setInvitations(list => list && list.map(inv => (inv.id === invitation.id ? invitation : inv)))
      toast.success(t`Invitation resent`)
    } catch (err) {
      toastRPCError(err, t`Failed to resend invitation`)
    } finally {
      setResending(null)
    }
  }

  const handleRevoke = async (invitationId: string) => {
    if (!org) return
    setRevoking(invitationId)
    try {
      await orgsRPC.revokeInvite({ orgId: org.id, invitationId })
      // A failed revoke leaves the confirm armed to retry.
      setConfirmingRevoke(null)
      setInvitations(list => list && list.filter(inv => inv.id !== invitationId))
      toast.success(t`Invitation revoked`)
    } catch (err) {
      toastRPCError(err, t`Failed to revoke invitation`)
    } finally {
      setRevoking(null)
    }
  }

  const handleRemove = async (customerId: string) => {
    if (!org) return
    try {
      await orgsRPC.removeMember({ orgId: org.id, customerId })
      setMembers(ms => ms && ms.filter(m => m.customerId !== customerId))
    } catch (err) {
      toastRPCError(err, t`Failed to remove member`)
    }
  }

  if (!org) {
    return (
      <Page title={t`Members`}>
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
          <Users className="w-8 h-8 mb-3 opacity-20" />
          <p className="text-sm">
            <Trans>Select an organization first</Trans>
          </p>
        </div>
      </Page>
    )
  }

  const orgName = org.displayName
  return (
    <Page title={t`Members`} description={t`Manage members of ${orgName}`}>
      {error ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Users className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">{error}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchData()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : !members ? (
        <section role="status" aria-label={t`Loading members`}>
          <SectionHeader title={t`Members`} />
          <div className="space-y-0.5">
            <SkeletonMember />
            <SkeletonMember />
            <SkeletonMember />
          </div>
        </section>
      ) : (
        <div className="space-y-8">
          {/* Members */}
          <section>
            <SectionHeader title={t`Members`} count={members.length} />

            {members.length > 0 && (
              <div className="space-y-0.5">
                {members.map(m => {
                  const name = m.displayName || m.email.split('@')[0]
                  const joinedVia = <span translate="no">{m.joinedViaDomain}</span>
                  return (
                    <div
                      key={m.customerId}
                      className="group flex items-center gap-3 py-2 px-2 -mx-2 rounded-lg transition-colors hover:bg-muted/40"
                      onMouseLeave={() => setConfirmingRemove(null)}
                    >
                      <div className="w-7 h-7 rounded-full bg-muted flex items-center justify-center shrink-0">
                        <span translate="no" className="text-xs font-medium text-muted-foreground">
                          {initials(name)}
                        </span>
                      </div>
                      <div translate="no" className="grow basis-32 min-w-0">
                        <p className="text-sm font-medium truncate">{name}</p>
                        <p className="text-xs text-muted-foreground font-mono truncate">{m.email}</p>
                      </div>
                      {m.joinedViaDomain && (
                        <Badge variant="outline" className="text-xs shrink-0 text-muted-foreground">
                          <span>
                            <Trans>via {joinedVia}</Trans>
                          </span>
                        </Badge>
                      )}
                      {canEditRole && m.customerId !== myCustomerId ? (
                        <Select value={m.role} onValueChange={v => handleRoleChange(m, v ?? m.role)}>
                          <SelectTrigger size="sm" className="shrink-0">
                            <SelectValue>{v => roleLabel(v ?? m.role)}</SelectValue>
                          </SelectTrigger>
                          <SelectContent align="start" alignItemWithTrigger={false} className="w-auto min-w-0 p-1">
                            <SelectItem value={OrgRole.VIEWER}>{roleLabel(OrgRole.VIEWER)}</SelectItem>
                            <SelectItem value={OrgRole.MEMBER}>{roleLabel(OrgRole.MEMBER)}</SelectItem>
                            <SelectItem value={OrgRole.ADMIN}>{roleLabel(OrgRole.ADMIN)}</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <Badge variant="secondary" className="text-xs shrink-0">
                          {roleLabel(m.role)}
                        </Badge>
                      )}
                      {roleStatus[m.customerId] && (
                        <span className="shrink-0 w-3.5 flex items-center justify-center">
                          {roleStatus[m.customerId] === 'saving' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                          ) : (
                            <RoleSaved onOver={() => setRoleStatus(s => omitKey(s, m.customerId))} />
                          )}
                        </span>
                      )}
                      <Can action="delete" resource="member">
                        {confirmingRemove === m.customerId ? (
                          <span className="flex min-w-0 items-center gap-2 print:hidden">
                            {m.joinedViaDomain && (
                              <span className="min-w-0 truncate text-xs text-muted-foreground">
                                <Trans>
                                  While auto-join is on, they rejoin at their next SSO sign-in or SSO session refresh.
                                </Trans>
                              </span>
                            )}
                            <button
                              ref={removeQuestion}
                              onClick={() => handleRemove(m.customerId)}
                              className="shrink-0 text-xs font-medium text-negative hover:underline underline-offset-2"
                            >
                              <Trans>Remove?</Trans>
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => setConfirmingRemove(m.customerId)}
                            className="p-1 rounded-md opacity-0 focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden transition-opacity hover:bg-destructive/10 hover:text-negative text-muted-foreground"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </Can>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Inline invite */}
            <Can action="create" resource="invitation">
              {showInvite ? (
                <div className="flex items-center gap-2 mt-1 pl-2">
                  <div className="w-7 h-7 rounded-full bg-muted/50 flex items-center justify-center shrink-0">
                    <Plus className="w-3 h-3 text-muted-foreground" />
                  </div>
                  <Input
                    ref={inputRef}
                    type="email"
                    // oxlint-disable-next-line pug/no-bare-text -- an example address
                    placeholder="colleague@company.com"
                    translate="no"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    onKeyDown={e => {
                      if (isComposing(e)) return
                      if (e.key === 'Enter') handleInvite()
                      if (e.key === 'Escape') closeInvite()
                    }}
                    className="flex-1"
                    disabled={inviting}
                  />
                  <Select
                    value={inviteRole}
                    onValueChange={v => setInviteRole(v ?? OrgRole.MEMBER)}
                    disabled={inviting}
                  >
                    <SelectTrigger className="shrink-0">
                      <SelectValue>{v => roleLabel(v ?? OrgRole.MEMBER)}</SelectValue>
                    </SelectTrigger>
                    <SelectContent align="start" alignItemWithTrigger={false} className="w-auto min-w-0 p-1">
                      <SelectItem value={OrgRole.VIEWER}>{roleLabel(OrgRole.VIEWER)}</SelectItem>
                      <SelectItem value={OrgRole.MEMBER}>{roleLabel(OrgRole.MEMBER)}</SelectItem>
                      <SelectItem value={OrgRole.ADMIN}>{roleLabel(OrgRole.ADMIN)}</SelectItem>
                    </SelectContent>
                  </Select>
                  <button
                    onClick={handleInvite}
                    disabled={inviting || !email.trim()}
                    className="p-1 rounded-md hover:bg-muted text-link disabled:opacity-50"
                  >
                    {inviting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  </button>
                  <button onClick={closeInvite} className="p-1 rounded-md hover:bg-muted text-muted-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setShowInvite(true)
                    setTimeout(() => inputRef.current?.focus(), 0)
                  }}
                  className="flex items-center gap-3 mt-1 py-2 px-2 -mx-2 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                >
                  <div className="w-7 h-7 rounded-full border border-dashed border-border flex items-center justify-center shrink-0">
                    <Plus className="w-3 h-3" />
                  </div>
                  <Trans>Invite member</Trans>
                </button>
              )}
            </Can>
          </section>

          {/* Invitations */}
          {pendingInvitations.length > 0 && (
            <section>
              <SectionHeader title={t`Invitations`} count={pendingInvitations.length} />
              <div className="space-y-0.5">
                {pendingInvitations.map(inv => (
                  <div
                    key={inv.id}
                    className="group flex items-center gap-3 py-2 px-2 -mx-2 rounded-lg transition-colors hover:bg-muted/40"
                    onMouseLeave={() => setConfirmingRevoke(null)}
                  >
                    <div className="w-7 h-7 rounded-full bg-muted/50 flex items-center justify-center shrink-0">
                      <span translate="no" className="text-xs font-medium text-muted-foreground">
                        {initials(inv.email)}
                      </span>
                    </div>
                    <p translate="no" className="flex-1 text-sm font-mono text-muted-foreground truncate">
                      {inv.email}
                    </p>
                    <Badge variant="secondary" className="text-xs shrink-0">
                      {roleLabel(inv.role)}
                    </Badge>
                    <InvitationState expiresAt={inv.expiresAt} />
                    <Can action="update" resource="invitation">
                      <button
                        onClick={() => handleResend(inv.id)}
                        disabled={resending === inv.id || revoking === inv.id}
                        className={cn(
                          'p-1 rounded-md opacity-0 focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden transition-opacity hover:bg-muted text-muted-foreground hover:text-foreground',
                          resending === inv.id && 'opacity-100',
                        )}
                        title={t`Resend invitation`}
                      >
                        {resending === inv.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <History className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </Can>
                    <Can action="delete" resource="invitation">
                      {revoking === inv.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                      ) : confirmingRevoke === inv.id ? (
                        <button
                          ref={revokeQuestion}
                          onClick={() => handleRevoke(inv.id)}
                          disabled={resending === inv.id}
                          className="text-xs font-medium text-negative hover:underline underline-offset-2 print:hidden"
                        >
                          <Trans>Revoke?</Trans>
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmingRevoke(inv.id)}
                          disabled={resending === inv.id}
                          className="p-1 rounded-md opacity-0 focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden transition-opacity hover:bg-destructive/10 hover:text-negative text-muted-foreground"
                          title={t`Revoke invitation`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </Can>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </Page>
  )
}

export default Members
