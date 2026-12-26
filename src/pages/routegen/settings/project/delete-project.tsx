import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { useState } from 'react'
import { toast } from 'sonner'
import { useLocation } from 'wouter'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import BusyLabel from '@/components/busy-label'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { deleteProjectAtom } from '@/data/workspace.atoms'
import { isComposing } from '@/lib/composing'
import { sentenceGap } from '@/lib/intl'
import { toastRPCError } from '@/lib/rpc-error'

export const DeleteProject = ({ project }: { project: Project }) => {
  const deleteProject = useSetAtom(deleteProjectAtom)
  const [, navigate] = useLocation()
  const [confirming, setConfirming] = useState(false)
  const [typedName, setTypedName] = useState('')
  const [deleting, setDeleting] = useState(false)

  const projectName = project.displayName
  const confirmed = typedName !== '' && typedName === projectName

  const handleDelete = async () => {
    if (!confirmed || deleting) return
    setDeleting(true)
    try {
      const wasActive = await deleteProject(project.id)
      toast.success(t`Deleted ${projectName}`)
      if (wasActive) navigate('/', { replace: true })
    } catch (err) {
      toastRPCError(err, t`Failed to delete project`)
    } finally {
      setDeleting(false)
    }
  }

  const cancel = () => {
    setConfirming(false)
    setTypedName('')
  }

  const name = <span translate="no">{projectName}</span>

  return (
    <section>
      <SectionHeader title={t`Delete project`} />
      {confirming ? (
        <form
          onSubmit={e => {
            e.preventDefault()
            handleDelete()
          }}
          className="space-y-4"
        >
          <p className="text-sm">
            <span className="font-medium">
              <Trans>Delete {name}?</Trans>
            </span>
            {sentenceGap()}
            <span className="text-muted-foreground">
              <Trans>
                This erases the project's events, profiles, dashboards and API keys. It can't be undone. Events already
                counted stay on your organization's usage.
              </Trans>
            </span>
          </p>
          <Field className="max-w-80">
            <FieldLabel htmlFor="delete-project-name">
              <Trans>Type the project name to confirm</Trans>
            </FieldLabel>
            <Input
              id="delete-project-name"
              value={typedName}
              onChange={e => setTypedName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape' && !deleting && !isComposing(e)) cancel()
              }}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              disabled={deleting}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="destructive" size="sm" disabled={!confirmed || deleting}>
              <BusyLabel busy={deleting}>
                <Trans>Delete project</Trans>
              </BusyLabel>
            </Button>
            <Button variant="ghost" size="sm" onClick={cancel} disabled={deleting}>
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-baseline justify-between gap-8">
          <p className="text-xs text-muted-foreground">
            <Trans>Erases its events, profiles, dashboards and API keys. It can't be undone.</Trans>
          </p>
          <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
            <Trans>Delete project</Trans>
          </Button>
        </div>
      )}
    </section>
  )
}
