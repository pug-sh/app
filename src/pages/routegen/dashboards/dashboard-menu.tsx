import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ClipboardCopy, Copy, FolderInput, MoreHorizontal, Trash2, Upload } from 'lucide-react'
import { type ReactElement, useState } from 'react'
import { toast } from 'sonner'
import type { Dashboard, DashboardsServiceUpsertRequest } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { canAtom } from '@/auth/permissions'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { activeProjectAtom, projectsAtom } from '@/data/workspace.atoms'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { CopyRefused, copyOfDashboard } from './copied'
import { copyDashboardAtom, exportDashboardAtom } from './copy.atoms'
import { MenuList, menuListPopup } from './menu-list'
import { savedKindsIn } from './names'
import { useCopyToProject } from './use-copy-to-project'

const ProjectList = ({ projects, onPick }: { projects: Project[]; onPick: (project: Project) => void }) => {
  const [query, setQuery] = useState('')
  const typed = query.trim().toLowerCase()
  const matches = projects.filter(project => project.displayName.toLowerCase().includes(typed))
  return (
    <Command shouldFilter={false} label={t`Projects`}>
      <CommandInput autoFocus value={query} onValueChange={setQuery} placeholder={t`Search projects`} />
      <CommandList label={t`Suggestions`}>
        {matches.length > 0 ? (
          <CommandGroup>
            {matches.map(project => (
              <CommandItem key={project.id} value={project.id} onSelect={() => onPick(project)}>
                <span translate="no" className="truncate">
                  {project.displayName}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : (
          <p className="px-3 py-2 text-muted-foreground text-xs">{t`No projects found`}</p>
        )}
      </CommandList>
    </Command>
  )
}

// Duplicate copies the dashboard as it is saved, so an edit in progress goes without it. The rest take what is on
// screen.
export const DashboardMenu = ({
  dashboard,
  trigger,
  inRow = false,
  onDuplicate,
  onRequestDelete,
  deleting,
}: {
  dashboard: Dashboard
  trigger: ReactElement
  // A row names the dashboard already.
  inRow?: boolean
  onDuplicate?: () => void
  onRequestDelete: () => void
  deleting: boolean
}) => {
  const can = useAtomValue(canAtom)
  const canCreate = can('create', 'dashboard')
  const canDelete = can('delete', 'dashboard')
  const copyDashboard = useSetAtom(copyDashboardAtom)
  const exportDashboard = useSetAtom(exportDashboardAtom)
  const copyToProject = useCopyToProject()
  // Their names go along with a copy, which can't wait for them.
  useSavedEvents(savedKindsIn(dashboard.tiles).length > 0)
  const openId = useAtomValue(activeProjectAtom)?.id
  // Those of this organization, where the role is the same.
  const others = useAtomValue(projectsAtom).filter(project => project.id !== openId)

  const [open, setOpen] = useState(false)
  // What goes to the project that is picked. While it is held, the menu shows the projects.
  const [leaving, setLeaving] = useState<DashboardsServiceUpsertRequest | null>(null)
  const pickProject = () => {
    try {
      setLeaving(copyOfDashboard(dashboard))
    } catch (err) {
      if (!(err instanceof CopyRefused)) throw err
      toast.error(err.message)
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (next) setLeaving(null)
      }}
    >
      <DropdownMenuTrigger render={trigger}>
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className={inRow ? 'w-auto min-w-36' : 'w-auto min-w-48'}
        {...(leaving ? menuListPopup(t`Copy to project`) : {})}
      >
        {leaving ? (
          <MenuList>
            <ProjectList
              projects={others}
              onPick={project => {
                setOpen(false)
                void copyToProject(leaving, project)
              }}
            />
          </MenuList>
        ) : (
          <>
            {onDuplicate && canCreate ? (
              <DropdownMenuItem onClick={onDuplicate}>
                <Copy className="size-4" />
                {inRow ? <Trans>Duplicate</Trans> : <Trans>Duplicate dashboard</Trans>}
              </DropdownMenuItem>
            ) : null}
            {canCreate && others.length > 0 ? (
              <DropdownMenuItem closeOnClick={false} onClick={pickProject}>
                <FolderInput className="size-4" />
                <Trans>Copy to project</Trans>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={() => copyDashboard(dashboard)}>
              <ClipboardCopy className="size-4" />
              {inRow ? <Trans context="a menu item">Copy</Trans> : <Trans>Copy dashboard</Trans>}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => exportDashboard(dashboard)}>
              <Upload className="size-4" />
              <Trans>Export as template</Trans>
            </DropdownMenuItem>
            {canDelete ? (
              <DropdownMenuItem variant="destructive" onClick={onRequestDelete} disabled={deleting}>
                <Trash2 className="size-4" />
                {inRow ? <Trans>Delete</Trans> : <Trans>Delete dashboard</Trans>}
              </DropdownMenuItem>
            ) : null}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
