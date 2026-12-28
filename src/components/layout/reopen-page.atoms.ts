import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { keepPageAtom, keptPageKey, keptPagesAtom } from '@/data/kept-pages.atoms'
import { chartEntry } from '@/lib/page-entry'

type OpenedFrom = 'menu' | 'project_switcher'

/**
 * Where the sidebar leads for a page that was open before in this tab: to how it was left, or to a fresh one. Asked for as
 * the link is clicked, since what stands in the link itself goes out with our own analytics.
 */
export const reopenPageAtom = atom(null, (get, set, path: string, openedFrom: OpenedFrom, afresh = false) => {
  const key = keptPageKey(get(customerIdAtom), path)
  const last = get(keptPagesAtom)[key]?.at(-1)
  if (!last) return
  const details = { page: path.slice(path.lastIndexOf('/') + 1), openedFrom }
  const state = chartEntry()
  if (afresh) {
    trackFeature({ featureId: 'sidebar.page_afresh', featureName: 'Start a page afresh' }, details)
    return { to: path, state }
  }
  trackFeature({ featureId: 'sidebar.page_as_left', featureName: 'Open a page as it was left' }, details)
  // As an entry of its own, so that the one it was left at stays as it is for the way back.
  set(keepPageAtom, key, { ...last, entry: state.openedChart })
  return { to: path + last.search, state }
})
