import { useEffect } from 'react'
import { useLocation } from 'wouter'
import { useRouteParams } from '@/lib/route-params'

// The address of a tab that is now part of another. A page rather than a rule in the router, because a link without a
// project, such as /settings/api-keys, only survives where a page claims it.
const MovedTo = ({ tab }: { tab: string }) => {
  const { projectId } = useRouteParams<{ projectId: string }>()
  const [, navigate] = useLocation()

  useEffect(() => {
    if (projectId) navigate(`/p/${projectId}/settings/${tab}`, { replace: true })
  }, [projectId, navigate, tab])

  return null
}

export default MovedTo
