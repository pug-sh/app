import { useAtomValue } from 'jotai'
import { useEffect } from 'react'
import { lacksVisits, lacksVisitsAtom } from '@/network/transport'

/** Whether the server is known to be from before filters by visits. Asks it once there is one on the page, or on offer. */
export const useLacksVisits = (asks: boolean) => {
  useEffect(() => {
    // Without an answer they stay, since none of them reaches a server that leaves this open. A later request asks again.
    if (asks) lacksVisits().catch(() => {})
  }, [asks])
  return useAtomValue(lacksVisitsAtom)
}
