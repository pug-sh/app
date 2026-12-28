import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import { AlertKind } from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Switch } from '@/components/ui/switch'
import {
  type AlertEmailKind,
  alertSubscriptionAtom,
  loadAlertSubscriptionAtom,
  setAlertSubscriptionAtom,
} from '@/data/alerts.atoms'
import { i18n } from '@/lib/language'
import { toastRPCError } from '@/lib/rpc-error'
import { PendingSwitch } from '../pending-switch'
import SettingRow from '../setting-row'

const ROWS: Record<AlertEmailKind, { label: MessageDescriptor; description: MessageDescriptor }> = {
  [AlertKind.TRAFFIC_GAP]: {
    label: msg`Email me when this project's visitors stop`,
    description: msg`One email when they fall far below usual for two days.`,
  },
  [AlertKind.TRAFFIC_SOURCE]: {
    label: msg`Email me when a source sends far more visitors than usual`,
    description: msg`One email while they are still coming, and at most two in 24 hours.`,
  },
  [AlertKind.WEEK_SUMMARY]: {
    label: msg`Email me on Monday when something stood out last week`,
    description: msg`Your visitors, what worked, what went wrong and your goals. No email after a quiet week.`,
  },
}

const textsOf = (kind: AlertEmailKind) => ({
  label: i18n._(ROWS[kind].label),
  description: i18n._(ROWS[kind].description),
})

const AlertSwitch = ({ kind, subscribed, saving }: { kind: AlertEmailKind; subscribed: boolean; saving: boolean }) => {
  const save = useSetAtom(setAlertSubscriptionAtom)

  const choose = async (on: boolean) => {
    try {
      await save(kind, on)
    } catch (err) {
      toastRPCError(err, t`Couldn't save your choice`)
    }
  }

  return (
    <Switch
      className="align-middle"
      checked={subscribed}
      disabled={saving}
      aria-label={textsOf(kind).label}
      onCheckedChange={choose}
    />
  )
}

// The layout asks for the choices, since the tab itself waits for the same answer.
const Notifications = () => {
  const alerts = useAtomValue(alertSubscriptionAtom)
  const load = useSetAtom(loadAlertSubscriptionAtom)
  const [retrying, setRetrying] = useState(false)

  const retry = async () => {
    setRetrying(true)
    await load()
    setRetrying(false)
  }

  if (alerts?.emails?.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>There are no emails to turn on or off here.</Trans>
      </p>
    )
  }

  return (
    <section>
      <SectionHeader title={t`Emails`} description={t`Each person chooses their own.`} />
      {alerts?.emails ? (
        alerts.emails.map(email => (
          <SettingRow key={email.kind} {...textsOf(email.kind)} control={<AlertSwitch {...email} />} />
        ))
      ) : (
        // Which kinds the server sends isn't known yet, and the first is the likeliest.
        <SettingRow {...textsOf(AlertKind.TRAFFIC_GAP)} control={alerts ? null : <PendingSwitch />}>
          {alerts && (
            <LoadError className="mt-2" message={t`Couldn't load your choice`} disabled={retrying} retry={retry} />
          )}
        </SettingRow>
      )}
    </section>
  )
}

export default Notifications
