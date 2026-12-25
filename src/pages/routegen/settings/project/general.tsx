import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { useSetAtom } from 'jotai'
import { useMemo, useState } from 'react'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { useCan } from '@/auth/can'
import SectionHeader from '@/components/section-header'
import { FieldError } from '@/components/ui/field'
import { updateProjectAtom } from '@/data/workspace.atoms'
import { toastRPCError } from '@/lib/rpc-error'
import { browserTimezone, isUtcZone, SENDABLE_ZONE } from '@/lib/timezone'
import CopyValue from '../copy-value'
import { NameField } from '../name-field'
import { Saved, useSaved } from '../saved'
import { IS_PUG_CLOUD, SERVER_URL } from '../server-url'
import SettingRow from '../setting-row'
import { TimezonePicker, zoneLabel } from './timezone-picker'

const TimezoneField = ({ id, stored }: { id: string; stored: string }) => {
  const updateProject = useSetAtom(updateProjectAtom)
  const { saved, flashSaved } = useSaved()
  const detected = useMemo(() => browserTimezone(), [])
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = async (zone: string) => {
    setError(null)
    if (zone === stored) return
    if (!SENDABLE_ZONE.test(zone)) {
      setError(t`Enter a timezone such as America/New_York`)
      return
    }
    setSaving(zone)
    try {
      await updateProject({ reportingTimezone: zone })
      flashSaved()
    } catch (err) {
      // The zone is all this sends, so a refusal is about it: one newer than the server's own list.
      if (err instanceof ConnectError && err.code === Code.InvalidArgument) setError(t`The server refused ${zone}`)
      else toastRPCError(err, t`Failed to save the timezone`)
    } finally {
      setSaving(null)
    }
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <TimezonePicker
          id={id}
          value={saving ?? stored}
          detected={detected}
          onChange={pick}
          saving={saving !== null}
          invalid={!!error}
        />
        {saved && <Saved />}
      </div>
      {error && <FieldError className="mt-2">{error}</FieldError>}
    </>
  )
}

const General = ({ project }: { project: Project }) => {
  const updateProject = useSetAtom(updateProjectAtom)
  // Admin-only; everyone else reads the values.
  const canEdit = useCan()('update', 'project')
  // The picker's UTC is ''.
  const timezone = isUtcZone(project.reportingTimezone) ? '' : project.reportingTimezone

  return (
    <section>
      <SectionHeader title={t`General`} />
      <SettingRow
        label={t`Name`}
        htmlFor={canEdit ? 'project-name' : undefined}
        field
        control={
          canEdit ? (
            <NameField
              id="project-name"
              value={project.displayName}
              missing={t`Project name is required`}
              onSave={displayName => updateProject({ displayName })}
            />
          ) : (
            <span translate="no">{project.displayName}</span>
          )
        }
      />
      <SettingRow
        label={t`Reporting timezone`}
        htmlFor={canEdit ? 'project-timezone' : undefined}
        description={t`How days, weeks and months are grouped in insights and dashboards.`}
        field
        control={
          canEdit ? (
            <TimezoneField id="project-timezone" stored={timezone} />
          ) : (
            <span translate="no">{zoneLabel(timezone)}</span>
          )
        }
      />
      <SettingRow
        label={t`Project ID`}
        description={t`Identifies this project to the Pug SDKs, alongside a key.`}
        field
        control={<CopyValue label={t`Project ID`} trackAs="Project ID" value={project.id} />}
      />
      {!IS_PUG_CLOUD && (
        <SettingRow
          label={t`API endpoint`}
          description={t`Set it as the endpoint in the Pug SDKs, or they send to Pug Cloud.`}
          field
          control={<CopyValue label={t`API endpoint`} trackAs="API endpoint" value={SERVER_URL} />}
        />
      )}
    </section>
  )
}

export default General
