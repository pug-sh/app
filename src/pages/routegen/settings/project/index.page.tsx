import { useAtomValue } from 'jotai'
import { Can } from '@/auth/can'
import { activeProjectAtom } from '@/data/workspace.atoms'
import ApiKeys from './api-keys'
import { DeleteProject } from './delete-project'
import General from './general'
import Goals from './goals/goals'

const ProjectSettings = () => {
  const project = useAtomValue(activeProjectAtom)
  if (!project) return null

  return (
    <div className="space-y-8">
      <General project={project} />
      <Goals />
      <ApiKeys />
      <Can action="delete" resource="project">
        <DeleteProject project={project} />
      </Can>
    </div>
  )
}

export default ProjectSettings
