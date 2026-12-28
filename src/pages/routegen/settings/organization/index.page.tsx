import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Can, useCan } from '@/auth/can'
import SectionHeader from '@/components/section-header'
import { activeOrgAtom, renameOrgAtom } from '@/data/workspace.atoms'
import CopyValue from '../copy-value'
import { NameField } from '../name-field'
import SettingRow from '../setting-row'
import Membership from './membership'
import Sso from './sso'

const Organization = () => {
  const org = useAtomValue(activeOrgAtom)
  const renameOrg = useSetAtom(renameOrgAtom)
  const canEdit = useCan()('update', 'org')
  if (!org) return null

  return (
    <div className="space-y-8">
      <section>
        <SectionHeader title={t`General`} />
        <SettingRow
          label={t`Name`}
          htmlFor={canEdit ? 'org-name' : undefined}
          field
          control={
            canEdit ? (
              <NameField
                id="org-name"
                value={org.displayName}
                missing={t`Organization name is required`}
                onSave={displayName => renameOrg({ orgId: org.id, displayName })}
              />
            ) : (
              <span translate="no">{org.displayName}</span>
            )
          }
        />
        <SettingRow
          label={t`Organization ID`}
          field
          control={<CopyValue label={t`Organization ID`} trackAs="Organization ID" value={org.id} />}
        />
      </section>
      <Can action="read" resource="domain">
        <Sso />
      </Can>
      <Membership org={org} />
    </div>
  )
}

export default Organization
