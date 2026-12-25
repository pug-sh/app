import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Switch } from '@/components/ui/switch'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { PendingSwitch } from '../pending-switch'
import SettingRow from '../setting-row'
import { alertSubscriptionAtom, loadAlertSubscriptionAtom, setAlertSubscriptionAtom } from './alerts.atoms'

const LABEL = msg`Email me when this project's visitors stop`

const AlertSwitch = ({ subscribed, saving }: { subscribed: boolean; saving: boolean }) => {
  const save = useSetAtom(setAlertSubscriptionAtom)

  const choose = async (on: boolean) => {
    try {
      await save(on)
    } catch (err) {
      toastRPCError(err, t`Couldn't save your choice`)
    }
  }

  return (
    <Switch
      className="align-middle"
      checked={subscribed}
      disabled={saving}
      aria-label={i18n._(LABEL)}
      onCheckedChange={choose}
    />
  )
}

// The layout asks for the choice, since the tab itself waits for the same answer.
const Notifications = () => {
  const alerts = useAtomValue(alertSubscriptionAtom)
  const load = useSetAtom(loadAlertSubscriptionAtom)
  const [retrying, setRetrying] = useState(false)
  const unread = alerts?.deliveryEnabled === null

  const retry = async () => {
    setRetrying(true)
    await load()
    setRetrying(false)
  }

  if (alerts?.deliveryEnabled === false) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>This Pug server doesn't send alert emails.</Trans>
      </p>
    )
  }

  const control = () => {
    if (!alerts) return <PendingSwitch />
    if (unread) return null
    return <AlertSwitch subscribed={alerts.subscribed} saving={alerts.saving} />
  }

  return (
    <section>
      <SectionHeader title={t`Emails`} />
      <SettingRow
        label={i18n._(LABEL)}
        description={t`One email when they fall far below usual for two days. Nobody else's emails change.`}
        control={control()}
      >
        {unread && (
          <LoadError className="mt-2" message={t`Couldn't load your choice`} disabled={retrying} retry={retry} />
        )}
      </SettingRow>
    </section>
  )
}

export default Notifications
