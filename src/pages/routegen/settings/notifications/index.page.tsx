import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Switch } from '@/components/ui/switch'
import { toastRPCError } from '@/lib/rpc-error'
import { PendingSwitch } from '../pending-switch'
import SettingRow from '../setting-row'
import { alertSubscriptionAtom, loadAlertSubscriptionAtom, setAlertSubscriptionAtom } from './alerts.atoms'

const LABEL = "Email me when this project's visitors stop"

const AlertSwitch = ({ subscribed }: { subscribed: boolean }) => {
  const save = useSetAtom(setAlertSubscriptionAtom)
  const [saving, setSaving] = useState<boolean | null>(null)

  const choose = async (on: boolean) => {
    setSaving(on)
    try {
      await save(on)
    } catch (err) {
      toastRPCError(err, "Couldn't save your choice")
    } finally {
      setSaving(null)
    }
  }

  return (
    <Switch
      className="align-middle"
      checked={saving ?? subscribed}
      disabled={saving !== null}
      aria-label={LABEL}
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
    return <p className="text-sm text-muted-foreground">This Pug server doesn't send alert emails.</p>
  }

  const control = () => {
    if (!alerts) return <PendingSwitch />
    if (unread) return null
    return <AlertSwitch subscribed={alerts.subscribed} />
  }

  return (
    <section>
      <SectionHeader title="Emails" />
      <SettingRow
        label={LABEL}
        description="One email when they fall far below usual for two days. Nobody else's emails change."
        control={control()}
      >
        {unread && <LoadError className="mt-2" message="Couldn't load your choice" disabled={retrying} retry={retry} />}
      </SettingRow>
    </section>
  )
}

export default Notifications
