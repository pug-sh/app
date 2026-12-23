import { zodResolver } from '@hookform/resolvers/zod'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useLocation } from 'wouter'
import type { Org } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import BusyLabel from '@/components/busy-label'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Field, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { canCreateOrgAtom, createOrgAtom, leaveOrgAtom } from '@/data/workspace.atoms'
import { toastRPCError } from '@/lib/rpc-error'
import { type NameFormData, nameSchema } from '../name-field'
import SettingRow from '../setting-row'

const NewOrganization = () => {
  const createOrg = useSetAtom(createOrgAtom)
  const [, navigate] = useLocation()
  const [open, setOpen] = useState(false)
  const form = useForm<NameFormData>({
    resolver: zodResolver(nameSchema('Organization name is required')),
    defaultValues: { name: '' },
  })
  const { errors, isSubmitting } = form.formState

  const close = () => {
    setOpen(false)
    form.reset()
  }

  const create = async ({ name }: NameFormData) => {
    try {
      const created = await createOrg(name)
      if (!created) throw new Error('Create returned no org')
      // The new org is the active one now, and the URL still names a project of the one just left. It has none of its
      // own to land on, so hand the route back to ProjectRedirect.
      navigate('/', { replace: true })
    } catch (err) {
      toastRPCError(err, 'Failed to create organization')
    }
  }

  return (
    <SettingRow
      label="New organization"
      description="Starts empty, with you as its admin. Switch between organizations from the sidebar."
      field={open}
      control={
        open ? (
          <form onSubmit={form.handleSubmit(create)}>
            <Field data-invalid={!!errors.name}>
              <div className="flex items-center gap-2">
                <Input
                  {...form.register('name')}
                  placeholder="Organization name"
                  aria-label="New organization name"
                  autoFocus
                  autoComplete="off"
                  maxLength={150}
                  readOnly={isSubmitting}
                  aria-invalid={!!errors.name}
                  onKeyDown={e => {
                    if (e.key === 'Escape' && !isSubmitting) close()
                  }}
                />
                <Button type="submit" variant="outline" disabled={isSubmitting}>
                  <BusyLabel busy={isSubmitting}>Create</BusyLabel>
                </Button>
                <Button variant="ghost" onClick={close} disabled={isSubmitting}>
                  Cancel
                </Button>
              </div>
              {errors.name && <FieldError errors={[errors.name]} />}
            </Field>
          </form>
        ) : (
          <Button variant="outline" size="sm" aria-label="Create organization" onClick={() => setOpen(true)}>
            Create
          </Button>
        )
      }
    />
  )
}

const LeaveOrganization = ({ org }: { org: Org }) => {
  const leaveOrg = useSetAtom(leaveOrgAtom)
  const [, navigate] = useLocation()
  const [confirming, setConfirming] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const leave = async () => {
    setLeaving(true)
    try {
      await leaveOrg(org.id)
      navigate('/', { replace: true })
    } catch (err) {
      toastRPCError(err, 'Failed to leave organization')
      setConfirming(false)
    } finally {
      setLeaving(false)
    }
  }

  return (
    <SettingRow
      label="Leave organization"
      description="You lose access to its projects until someone invites you again."
      control={
        confirming ? (
          <div className="flex items-center gap-2">
            <Button variant="destructive" size="sm" onClick={leave} disabled={leaving}>
              <BusyLabel busy={leaving}>Leave now?</BusyLabel>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={leaving}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="destructive" size="sm" aria-label="Leave organization" onClick={() => setConfirming(true)}>
            Leave
          </Button>
        )
      }
    />
  )
}

const Membership = ({ org }: { org: Org }) => (
  <section>
    <SectionHeader title="Your organizations" />
    {useAtomValue(canCreateOrgAtom) && <NewOrganization />}
    <LeaveOrganization org={org} />
  </section>
)

export default Membership
