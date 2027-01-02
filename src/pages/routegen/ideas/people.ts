import { Code, ConnectError } from '@connectrpc/connect'
import { atom, useAtomValue } from 'jotai'
import { useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { Journey } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { type Aim, outcomeOf } from './aims'

// Some who got to what somebody wants more of.
export interface People {
  // Null until the first answer.
  journeys: Journey[] | null
  // Leads to others. Empty when there is nobody else.
  next: string
  isAsking: boolean
  // Whether the last request failed. Those from before it stay.
  failed: boolean
  askedMs: number
}

// Long enough to look at somebody's visit, and to find the list as it was on the way back.
const KEPT_MS = 10 * 60 * 1000

// From a server that doesn't know the question yet, for somebody who may not read profiles, and for an event that can't
// be a result. Asking again helps with none of them, so without anybody the page is as it is where nobody got there.
const HOPELESS = new Set([Code.Unimplemented, Code.PermissionDenied, Code.InvalidArgument])

// By who asked, in which project and for what, so an answer never lands in another list than its own.
const allAtom = atom<Record<string, People>>({})
const askerAtom = atom(get => `${get(customerIdAtom)} ${get(activeProjectAtom)?.id}`)
const keyOf = (asker: string, { key }: Aim<unknown>) => `${asker} ${key}`

/** Looks up who got to something. Nothing comes back before anybody has asked, or where that was long ago. */
export const usePeople = () => {
  const all = useAtomValue(allAtom)
  const asker = useAtomValue(askerAtom)
  // Only a page that is opened anew asks again, or the list would go while somebody reads it.
  const [openedMs] = useState(Date.now)
  return (aim: Aim<unknown>) => {
    const people = all[keyOf(asker, aim)]
    // One that brought nobody, since it failed, is no reason to wait.
    const since = people?.journeys ? openedMs - KEPT_MS : openedMs
    return people && people.askedMs >= since ? people : undefined
  }
}

/** Asks who got to something, or for others than those who are there already. */
export const askForPeopleAtom = atom(null, async (get, set, aim: Aim<unknown>, there?: People) => {
  const key = keyOf(get(askerAtom), aim)
  const before = there ?? { journeys: null, next: '', failed: false, askedMs: Date.now() }
  const asked: People = { ...before, isAsking: true }
  // Whoever left meanwhile and came back has asked anew, and only the answer to that counts. One that hangs fails a
  // minute later, which can be long after it.
  const answer = (change: Partial<People>) =>
    set(allAtom, all => (all[key] === asked ? { ...all, [key]: { ...asked, isAsking: false, ...change } } : all))
  if (before.journeys && !before.failed) {
    trackFeature({ featureId: 'ideas.others', featureName: 'Show other people' })
  }

  set(allAtom, all => ({ ...all, [key]: asked }))
  try {
    const { journeys, nextPageToken } = await get(ideasRPCAtom).listJourneys(
      { outcome: outcomeOf(aim), pageToken: before.next },
      { headers: get(projectHeaderAtom) },
    )
    // A day after the first ones the server goes on in a list that has changed.
    const known = new Set(before.journeys?.map(({ profile }) => profile?.id))
    const others = journeys.filter(({ profile }) => profile && !known.has(profile.id))
    answer({ journeys: [...(before.journeys ?? []), ...others], next: nextPageToken, failed: false })
  } catch (err) {
    if (err instanceof ConnectError && HOPELESS.has(err.code)) {
      // Whoever may not read profiles any more sees nobody, whatever they had asked for before.
      const mayNot = err.code === Code.PermissionDenied
      if (mayNot) set(allAtom, all => (all[key] === asked ? { [key]: asked } : all))
      answer({ journeys: mayNot ? [] : (before.journeys ?? []), next: '', failed: false })
      return
    }
    console.error('Asking who got there failed', err)
    answer({ failed: true })
  }
})
