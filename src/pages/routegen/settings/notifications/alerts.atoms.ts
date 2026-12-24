import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { AlertKind, type GetSubscriptionResponse } from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import { alertsRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'

// The kinds of alert email there is a switch for, in the order they are shown.
const KINDS = [AlertKind.TRAFFIC_GAP, AlertKind.TRAFFIC_SOURCE] as const

export type AlertEmailKind = (typeof KINDS)[number]

type AlertEmail = { kind: AlertEmailKind; subscribed: boolean }

type ProjectAlerts = { customerId: string; projectId: string }

// `emails` has your choice for each kind the server sends, and is null when it couldn't be asked. A backend without the
// service reads as sending none only same-origin: across origins its 404 fails the CORS preflight and arrives as
// Unknown.
type AlertSubscription = ProjectAlerts & { emails: AlertEmail[] | null }

const resultAtom = atom<AlertSubscription | null>(null)
// Bumped by every load and save, so an answer asked for earlier can't land over a later one or over a save.
const generationAtom = atom(0)
// The choices the server hasn't answered yet. The switch can't hold its own, since it goes with its page: back on it, a
// second choice could be made, and the first one's answer land last.
const savingAtom = atom<(ProjectAlerts & AlertEmail)[]>([])

// Tells what belongs to the open project and the signed-in person.
const isOpenAtom = atom(get => {
  const customerId = get(customerIdAtom)
  const projectId = get(activeProjectAtom)?.id
  return (a: ProjectAlerts) => a.customerId === customerId && a.projectId === projectId
})

// Paired with its person and project, so neither the next project nor the next account sees the last one's choices.
export const alertSubscriptionAtom = atom(get => {
  const isOpen = get(isOpenAtom)
  const result = get(resultAtom)
  if (!result || !isOpen(result)) return null
  const saves = get(savingAtom).filter(isOpen)
  const emails = result.emails?.map(email => {
    const saving = saves.find(save => save.kind === email.kind)
    return { ...email, subscribed: (saving ?? email).subscribed, saving: !!saving }
  })
  return { ...result, emails: emails ?? null }
})

// A server from before there were kinds lists none, and its two fields are about the drop email.
const emailsSent = ({ subscriptions, subscribed, deliveryEnabled }: GetSubscriptionResponse): AlertEmail[] => {
  if (subscriptions.length === 0) return deliveryEnabled ? [{ kind: AlertKind.TRAFFIC_GAP, subscribed }] : []
  return KINDS.flatMap(kind => {
    const email = subscriptions.find(s => s.kind === kind)
    return email?.deliveryEnabled ? [{ kind, subscribed: email.subscribed }] : []
  })
}

export const loadAlertSubscriptionAtom = atom(null, async (get, set) => {
  const customerId = get(customerIdAtom)
  const projectId = get(activeProjectAtom)?.id
  if (!customerId || !projectId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  let emails: AlertEmail[] | null = null
  try {
    emails = emailsSent(await get(alertsRPCAtom).getSubscription({}, { headers: get(projectHeaderAtom) }))
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unimplemented) {
      emails = []
    } else {
      console.error('GetSubscription failed', err)
      // The answer already on screen stays there.
      if (get(alertSubscriptionAtom)) return
    }
  }
  if (get(generationAtom) === generation) set(resultAtom, { customerId, projectId, emails })
})

const FEATURES = {
  [AlertKind.TRAFFIC_GAP]: {
    on: { featureId: 'alert_emails.on', featureName: 'Turn on alert emails' },
    off: { featureId: 'alert_emails.off', featureName: 'Turn off alert emails' },
  },
  [AlertKind.TRAFFIC_SOURCE]: {
    on: { featureId: 'surge_emails.on', featureName: 'Turn on surge emails' },
    off: { featureId: 'surge_emails.off', featureName: 'Turn off surge emails' },
  },
}

// Throws what the server refused with.
export const setAlertSubscriptionAtom = atom(null, async (get, set, kind: AlertEmailKind, subscribed: boolean) => {
  const before = get(alertSubscriptionAtom)
  if (!before) return

  const { customerId, projectId } = before
  const choice = { customerId, projectId, kind, subscribed }
  set(savingAtom, all => [...all, choice])
  try {
    // A server from before there were kinds refuses a `choice`. For the drop email every server takes `subscribed`.
    const request = kind === AlertKind.TRAFFIC_GAP ? { subscribed } : { choice: { kind, subscribed } }
    const answer = await get(alertsRPCAtom).updateSubscription(request, { headers: get(projectHeaderAtom) })
    trackFeature(FEATURES[kind][subscribed ? 'on' : 'off'])

    // Another project or account may be open by now, with an answer of its own on screen or on its way.
    if (!get(isOpenAtom)(choice)) return
    // Into the answer held now, since the other kind's save may have landed meanwhile. After a visit to another
    // project, that one's answer is held, or this one's is on its way and may be from before the save: ask again.
    const held = get(resultAtom)
    if (!held?.emails || !get(isOpenAtom)(held)) return await set(loadAlertSubscriptionAtom)
    set(generationAtom, n => n + 1)
    const emails = held.emails.map(email => (email.kind === kind ? { kind, subscribed: answer.subscribed } : email))
    set(resultAtom, { ...held, emails })
  } finally {
    set(savingAtom, all => all.filter(c => c !== choice))
  }
})
