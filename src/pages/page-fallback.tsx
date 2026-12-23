import { useLocation } from 'wouter'
import Page from '@/components/layout/page'
import { SECTION_DESCRIPTIONS, SECTION_LABELS, sectionOf } from '@/components/layout/sections'
import LoadingSpinner from '@/components/loading-spinner'
import { DashboardSkeleton } from './routegen/dashboards/[dashboardId]/dashboard-skeleton'

// Stands in until a page's code and project are here: what its address alone says it will draw.
export const PageFallback = () => {
  const [location] = useLocation()
  const { section, item } = sectionOf(location) ?? { section: 'overview' as const, item: undefined }

  if (section === 'dashboards' && item) return <DashboardSkeleton />
  if (section === 'live' || (section === 'profiles' && item)) return <LoadingSpinner />
  return (
    <Page title={SECTION_LABELS[section]} description={SECTION_DESCRIPTIONS[section]}>
      <LoadingSpinner />
    </Page>
  )
}
