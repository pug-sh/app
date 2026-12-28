import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { PanelsTopLeft, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Can } from '@/auth/can'
import { customerIdAtom } from '@/auth/jwt.atoms'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import NoProject from '@/components/no-project'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { i18n } from '@/lib/language'
import { useProjectNavigate } from '@/lib/project-path'
import { toastRPCError } from '@/lib/rpc-error'
import { routes } from '@/pages/routes'
import { newDashboardDraftKey } from './constants'
import {
  dashboardListAtom,
  dashboardListErrorAtom,
  deleteDashboardAtom,
  fetchDashboardsAtom,
  pendingEditDashboardIdAtom,
} from './dashboard.atoms'
import { readStoredDraft } from './draft-storage'
import { DashboardsPlaceholder } from './list-placeholder'
import { DashboardListRow, DashboardRowSkeleton } from './list-row'
import { AiSetupLink } from './mcp-guide-link'
import { useDuplicateDashboard } from './use-duplicate-dashboard'

// Says so when New dashboard will reopen one left unsaved, which the list has no row for.
const NewDashboardButton = ({ onClick, resumes }: { onClick: () => void; resumes: boolean }) => (
  <Button size="sm" onClick={onClick}>
    <Plus className="size-4" />
    <span>
      {resumes ? t`Continue new dashboard` : t({ message: 'New dashboard', context: 'the button on Dashboards' })}
    </span>
  </Button>
)

const Dashboards = () => {
  const project = useAtomValue(activeProjectAtom)
  const dashboards = useAtomValue(dashboardListAtom)
  const error = useAtomValue(dashboardListErrorAtom)
  const fetchDashboards = useSetAtom(fetchDashboardsAtom)
  const deleteDashboard = useSetAtom(deleteDashboardAtom)
  const duplicateDashboard = useDuplicateDashboard()
  const setPendingEditId = useSetAtom(pendingEditDashboardIdAtom)
  const navigate = useProjectNavigate()
  const [query, setQuery] = useState('')
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const customerId = useAtomValue(customerIdAtom)
  const unsavedNew = useMemo(
    () => (project ? readStoredDraft(newDashboardDraftKey(project.id, customerId)) !== null : false),
    [project, customerId],
  )

  useEffect(() => {
    if (project) fetchDashboards()
  }, [fetchDashboards, project])

  // The list already holds each dashboard, so its page's code is all that opening the first one would wait for.
  useEffect(() => {
    void routes['/p/:projectId/dashboards/:dashboardId'].component.prefetch()
  }, [])

  const filteredDashboards = useMemo(() => {
    if (!dashboards) return []
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) return dashboards
    return dashboards.filter(dashboard =>
      `${dashboard.displayName} ${dashboard.description}`.toLowerCase().includes(normalizedQuery),
    )
  }, [dashboards, query])

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id)
    try {
      await deleteDashboard(id)
      setPendingDeleteId(null)
    } catch (err) {
      toastRPCError(err, t`Failed to delete dashboard`)
    } finally {
      setDeletingId(null)
    }
  }

  const title = i18n._(SECTION_LABELS.dashboards)
  if (!project) return <NoProject title={title} icon={PanelsTopLeft} />

  const showSearch = dashboards ? dashboards.length > 0 : !error

  const renderBody = () => {
    if (error && !dashboards) {
      return (
        <DashboardsPlaceholder
          icon={PanelsTopLeft}
          title={error}
          action={
            <Button variant="outline" size="sm" onClick={() => fetchDashboards()}>
              <Trans>Retry</Trans>
            </Button>
          }
        />
      )
    }

    if (!dashboards) {
      return (
        <div
          role="status"
          aria-label={t`Loading dashboards`}
          className="divide-y divide-border/60 border-border/60 border-y"
        >
          <DashboardRowSkeleton />
          <DashboardRowSkeleton />
          <DashboardRowSkeleton />
          <DashboardRowSkeleton />
        </div>
      )
    }

    if (dashboards.length === 0) {
      return (
        <DashboardsPlaceholder
          icon={PanelsTopLeft}
          title={t`No dashboards yet`}
          action={
            <Can action="create" resource="dashboard">
              <NewDashboardButton onClick={() => navigate('/dashboards/new')} resumes={unsavedNew} />
            </Can>
          }
        />
      )
    }

    if (filteredDashboards.length === 0) {
      return <DashboardsPlaceholder icon={Search} title={t`No dashboards found`} />
    }

    return (
      // One grid for every row, so each column lines up down the list.
      <div className="divide-y divide-border/60 border-border/60 border-y md:grid md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:gap-x-8 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
        {filteredDashboards.map(dashboard => (
          <DashboardListRow
            key={dashboard.id}
            dashboard={dashboard}
            pendingDelete={pendingDeleteId === dashboard.id}
            deleting={deletingId === dashboard.id}
            onRequestDelete={() => setPendingDeleteId(dashboard.id)}
            onCancelDelete={() => setPendingDeleteId(null)}
            onConfirmDelete={() => handleConfirmDelete(dashboard.id)}
            onDuplicate={() => duplicateDashboard(dashboard)}
            onOpenEmpty={() => setPendingEditId(dashboard.id)}
          />
        ))}
      </div>
    )
  }

  return (
    <Page
      title={title}
      description={sectionDescription('dashboards')}
      actionsWrap
      actions={
        <>
          <AiSetupLink />
          <Can action="create" resource="dashboard">
            <NewDashboardButton onClick={() => navigate('/dashboards/new')} resumes={unsavedNew} />
          </Can>
        </>
      }
    >
      <div className="space-y-4">
        {showSearch ? (
          <div className="relative max-w-sm">
            <Search className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 size-4 text-muted-foreground" />
            <Input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t`Search dashboards`}
              className="pl-8"
            />
          </div>
        ) : null}

        {error && dashboards ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            {error}
            <Button variant="outline" size="sm" onClick={() => fetchDashboards()}>
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : null}

        {renderBody()}
      </div>
    </Page>
  )
}

export default Dashboards
