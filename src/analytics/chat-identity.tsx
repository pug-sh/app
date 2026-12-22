import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useRef, useState } from 'react'
import { fetchMeAtom, meAtom, meStatusAtom } from '@/auth/auth.atoms'
import { isDemoSessionAtom } from '@/auth/demo'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { chatEnabled, identifyChat, resetChat } from './chatwoot'

// The demo's shared viewer is never identified: it would put every demo visitor in one contact.
const ChatIdentity = () => {
  const customerId = useAtomValue(customerIdAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const org = useAtomValue(activeOrgAtom)
  const me = useAtomValue(meAtom)
  const meStatus = useAtomValue(meStatusAtom)
  const fetchMe = useSetAtom(fetchMeAtom)
  const [ready, setReady] = useState(() => Boolean(window.$chatwoot))
  const identified = useRef<string | null>(null)
  const sent = useRef<string | null>(null)

  const wantsMe = chatEnabled && Boolean(customerId) && !isDemo

  useEffect(() => {
    if (!chatEnabled || ready) return
    const onReady = () => setReady(true)
    window.addEventListener('chatwoot:ready', onReady)
    return () => window.removeEventListener('chatwoot:ready', onReady)
  }, [ready])

  useEffect(() => {
    if (wantsMe && meStatus === 'idle') fetchMe()
  }, [wantsMe, meStatus, fetchMe])

  useEffect(() => {
    if (!ready) return
    const current = customerId && !isDemo ? customerId : null
    if (identified.current && identified.current !== current) {
      resetChat()
      identified.current = null
      sent.current = null
    }
    if (!current || !me?.email) return

    const identity = { customerId: current, email: me.email, orgName: org?.displayName }
    const next = JSON.stringify(identity)
    if (sent.current === next) return
    identified.current = current
    sent.current = next
    identifyChat(identity)
  }, [ready, customerId, isDemo, me, org])

  return null
}

export default ChatIdentity
