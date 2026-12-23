import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { alertsRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'

// deliveryEnabled is whether the server sends alert emails, or null when it couldn't be asked. A backend without the
// service reads as sending none only same-origin: across origins its 404 fails the CORS preflight and arrives as
// Unknown.
type AlertSubscription = {
  customerId: string
  projectId: string
  subscribed: boolean
  deliveryEnabled: boolean | null
}

const resultAtom = atom<AlertSubscription | null>(null)
// Bumped by every load and save, so an answer asked for earlier can't land over a later one or over a save.
const generationAtom = atom(0)
// The choices the server hasn't answered yet. The switch can't hold its own, since it goes with its page: back on it, a
// second choice could be made, and the first one's answer land last.
const savingAtom = atom<AlertSubscription[]>([])

// Paired with its person and project, so neither the next project nor the next account sees the last one's choice.
export const alertSubscriptionAtom = atom(get => {
  const customerId = get(customerIdAtom)
  const projectId = get(activeProjectAtom)?.id
  const isOpen = (a: AlertSubscription) => a.customerId === customerId && a.projectId === projectId
  const result = get(resultAtom)
  if (!result || !isOpen(result)) return null
  const saving = get(savingAtom).find(isOpen)
  return { ...result, subscribed: (saving ?? result).subscribed, saving: !!saving }
})

export const loadAlertSubscriptionAtom = atom(null, async (get, set) => {
  const customerId = get(customerIdAtom)
  const projectId = get(activeProjectAtom)?.id
  if (!customerId || !projectId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  let result: AlertSubscription = { customerId, projectId, subscribed: false, deliveryEnabled: null }
  try {
    const answer = await get(alertsRPCAtom).getSubscription({}, { headers: get(projectHeaderAtom) })
    result = { ...result, subscribed: answer.subscribed, deliveryEnabled: answer.deliveryEnabled }
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unimplemented) {
      result = { ...result, deliveryEnabled: false }
    } else {
      console.error('GetSubscription failed', err)
      // The answer already on screen stays there.
      if (get(alertSubscriptionAtom)) return
    }
  }
  if (get(generationAtom) === generation) set(resultAtom, result)
})

// Throws what the server refused with.
export const setAlertSubscriptionAtom = atom(null, async (get, set, subscribed: boolean) => {
  const before = get(alertSubscriptionAtom)
  if (!before) return

  const { customerId, projectId, deliveryEnabled } = before
  const choice = { customerId, projectId, subscribed, deliveryEnabled }
  set(savingAtom, all => [...all, choice])
  try {
    const answer = await get(alertsRPCAtom).updateSubscription({ subscribed }, { headers: get(projectHeaderAtom) })
    if (subscribed) trackFeature({ featureId: 'alert_emails.on', featureName: 'Turn on alert emails' })
    else trackFeature({ featureId: 'alert_emails.off', featureName: 'Turn off alert emails' })

    // Another project or account may be open by now, with an answer of its own on screen or on its way.
    if (get(customerIdAtom) !== customerId || get(activeProjectAtom)?.id !== projectId) return
    set(generationAtom, n => n + 1)
    set(resultAtom, { ...choice, subscribed: answer.subscribed })
  } finally {
    set(savingAtom, all => all.filter(c => c !== choice))
  }
})
