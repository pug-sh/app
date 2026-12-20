import { useAtomValue } from 'jotai'
import { LayoutGrid } from 'lucide-react'
import { canAtom } from '@/auth/permissions'
import Page from '@/components/layout/page'
import NoProject from '@/components/no-project'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { DashboardDetail } from '../[dashboardId]/index.page'
import { DashboardsPlaceholder } from '../list-placeholder'

const NewDashboard = () => {
  const project = useAtomValue(activeProjectAtom)
  const canCreate = useAtomValue(canAtom)('create', 'dashboard')
  if (!project) return <NoProject title="Dashboards" icon={LayoutGrid} />
  if (!canCreate) {
    return (
      <Page title="Dashboards">
        <DashboardsPlaceholder icon={LayoutGrid} title="Your role can't create dashboards" />
      </Page>
    )
  }
  return <DashboardDetail key={project.id} fresh />
}

export default NewDashboard
