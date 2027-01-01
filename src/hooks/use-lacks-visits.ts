import { useEffect, useState } from 'react'
import { lacksVisits } from '@/network/transport'

/** Whether the server is known to be from before filters by visits. Asks it once there is one on the page, or on offer. */
export const useLacksVisits = (asks: boolean) => {
  const [lacks, setLacks] = useState(false)
  useEffect(() => {
    // Without an answer they stay, since none of them reaches a server that leaves this open.
    if (asks) lacksVisits().then(setLacks, () => {})
  }, [asks])
  return lacks
}
