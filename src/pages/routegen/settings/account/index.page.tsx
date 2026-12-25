import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { type ReactNode, useEffect } from 'react'
import { fetchMeAtom, meAtom, meStatusAtom } from '@/auth/auth.atoms'
import SectionHeader from '@/components/section-header'
import { Skeleton } from '@/components/ui/skeleton'
import SettingRow from '../setting-row'
import AiConnections from './ai-connections'
import Password from './password'

const Account = () => {
  const me = useAtomValue(meAtom)
  const meStatus = useAtomValue(meStatusAtom)
  const fetchMe = useSetAtom(fetchMeAtom)

  // Runs on every mount, unlike the sidebar menu's and the identity sync's fetches, which start from
  // idle, so this is what refreshes the address.
  useEffect(() => {
    fetchMe()
  }, [fetchMe])

  let email: ReactNode = <span translate="no">{me?.email}</span>
  if (!me && meStatus === 'error') email = '–'
  else if (!me) email = <Skeleton className="inline-block h-3 w-40 bg-muted-foreground/15" />

  return (
    <div className="space-y-8">
      <section>
        <SectionHeader title={t`Sign-in`} />
        <SettingRow label={t`Email`} field control={email} />
        <Password />
      </section>
      <AiConnections />
    </div>
  )
}

export default Account
