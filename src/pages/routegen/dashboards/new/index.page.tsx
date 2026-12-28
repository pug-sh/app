import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { LayoutGrid } from 'lucide-react'
import { canAtom } from '@/auth/permissions'
import Page from '@/components/layout/page'
import { SECTION_LABELS } from '@/components/layout/sections'
import NoProject from '@/components/no-project'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { i18n } from '@/lib/language'
import { DashboardDetail } from '../[dashboardId]/index.page'
import { DashboardsPlaceholder } from '../list-placeholder'

const NewDashboard = () => {
  const project = useAtomValue(activeProjectAtom)
  const canCreate = useAtomValue(canAtom)('create', 'dashboard')
  const title = i18n._(SECTION_LABELS.dashboards)
  if (!project) return <NoProject title={title} icon={LayoutGrid} />
  if (!canCreate) {
    return (
      <Page title={title}>
        <DashboardsPlaceholder icon={LayoutGrid} title={t`Your role can't create dashboards`} />
      </Page>
    )
  }
  return <DashboardDetail key={project.id} fresh />
}

export default NewDashboard
