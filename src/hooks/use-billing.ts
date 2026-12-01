import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect } from 'react'
import { billingAtom, loadBillingAtom } from '@/data/billing.atoms'
import { activeOrgAtom } from '@/data/workspace.atoms'

// Keyed on the org: a switch has to re-ask, and the sidebar meter never unmounts to notice.
export const useBilling = () => {
  const orgId = useAtomValue(activeOrgAtom)?.id
  const load = useSetAtom(loadBillingAtom)

  useEffect(() => {
    if (!orgId) return
    load()
    // Unforced, so every surface listening shares the cache. Not on focus, which fires on every click into
    // the page from DevTools or the address bar.
    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [orgId, load])

  return useAtomValue(billingAtom)
}
