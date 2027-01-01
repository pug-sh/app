import { clone } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { PanelsTopLeft, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DashboardsServiceUpsertRequestSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Can } from '@/auth/can'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { canAtom } from '@/auth/permissions'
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
import { newDashboardDraftKey, tileCount } from './constants'
import { arrivingAtom, COPY_TO_PROJECT, type Incoming } from './copy.atoms'
import {
  createCopiedAtom,
  dashboardListAtom,
  dashboardListErrorAtom,
  dashboardName,
  deleteDashboardAtom,
  fetchDashboardsAtom,
  freeDashboardName,
  pendingEditDashboardIdAtom,
} from './dashboard.atoms'
import { readStoredDraft } from './draft-storage'
import { IncomingPanel } from './incoming-panel'
import { DashboardsPlaceholder } from './list-placeholder'
import { DashboardListRow, DashboardRowSkeleton } from './list-row'
import { AiSetupLink } from './mcp-guide-link'
import { withMatches } from './names'
import { SharedCharts } from './shared-charts'
import { fetchSharedChartsAtom } from './shared-charts.atoms'
import { useDuplicateDashboard } from './use-duplicate-dashboard'
import { useIncoming } from './use-incoming'

// Says so when New dashboard will reopen one left unsaved, which the list has no row for.
const NewDashboardButton = ({ onClick, resumes }: { onClick: () => void; resumes: boolean }) => (
  <Button size="sm" onClick={onClick}>
    <Plus className="size-4" />
    <span>
      {resumes ? t`Continue new dashboard` : t({ message: 'New dashboard', context: 'the button on Dashboards' })}
    </span>
  </Button>
)

// oxlint-disable-next-line lingui/no-unlocalized-strings -- our analytics stay English
const PASTE = { featureId: 'dashboard.paste', featureName: 'Paste dashboard' }

const Dashboards = () => {
  const project = useAtomValue(activeProjectAtom)
  const dashboards = useAtomValue(dashboardListAtom)
  const error = useAtomValue(dashboardListErrorAtom)
  const fetchDashboards = useSetAtom(fetchDashboardsAtom)
  const fetchSharedCharts = useSetAtom(fetchSharedChartsAtom)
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
    if (!project) return
    fetchDashboards()
    fetchSharedCharts()
  }, [fetchDashboards, fetchSharedCharts, project])

  // The list already holds each dashboard, so its page's code is all that opening the first one would wait for.
  useEffect(() => {
    void routes['/p/:projectId/dashboards/:dashboardId'].component.prefetch()
  }, [])

  // A pasted dashboard waits here for its name, so a stray paste creates nothing. One from another project comes with a
  // name that is free here, and waits for the names it lacks.
  const [arriving, setArriving] = useAtom(arrivingAtom)
  const [incoming, setIncoming] = useState(arriving && arriving.projectId === project?.id ? arriving.incoming : null)
  const [newName, setNewName] = useState(incoming?.dashboard.displayName ?? '')
  useEffect(() => setArriving(null), [setArriving])
  const [creating, setCreating] = useState(false)
  const createCopied = useSetAtom(createCopiedAtom)
  const canCreate = useAtomValue(canAtom)('create', 'dashboard')
  const takeIncoming = (next: Incoming) => {
    if (creating) return
    setNewName(freeDashboardName(next.dashboard.displayName, dashboards))
    setIncoming(next)
  }
  useIncoming(canCreate ? takeIncoming : undefined)
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])

  const handleCreate = async ({ from, dashboard, matches, saved }: Incoming) => {
    if (!project) return
    setCreating(true)
    try {
      const copy = clone(DashboardsServiceUpsertRequestSchema, dashboard)
      copy.displayName = dashboardName(newName.trim())
      copy.tiles = withMatches(copy.tiles, matches, saved)
      const feature = from === 'project' ? COPY_TO_PROJECT : PASTE
      const { id } = await createCopied(copy, { feature, matched: matches.size, projectId: project.id })
      // Somebody who went elsewhere meanwhile stays there.
      if (isHere.current) navigate(`/dashboards/${id}`)
    } catch (err) {
      toastRPCError(err, t`Failed to create dashboard`)
    } finally {
      setCreating(false)
    }
  }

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
        {incoming ? (
          <IncomingPanel
            incoming={incoming}
            onChange={setIncoming}
            label={incoming.from === 'project' ? t`Copy to project` : t`Paste dashboard`}
            title={
              <>
                <Input
                  autoFocus
                  value={newName}
                  onChange={event => setNewName(event.target.value)}
                  aria-label={t`Dashboard name`}
                  className="w-80"
                />
                <span className="text-muted-foreground tabular-nums">{tileCount(incoming.dashboard.tiles.length)}</span>
              </>
            }
            action={t`Create dashboard`}
            disabled={!newName.trim()}
            busy={creating}
            onAdd={() => handleCreate(incoming)}
            onCancel={() => setIncoming(null)}
          />
        ) : null}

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
        {/* Once the dashboards above it are there, so it never moves. */}
        {(dashboards || error) && <SharedCharts query={query} />}
      </div>
    </Page>
  )
}

export default Dashboards
