import { useAtomValue } from 'jotai'
import { Can } from '@/auth/can'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { publicKeyOf, useApiKeys } from '@/hooks/use-api-keys'
import ApiKeys from './api-keys'
import { DeleteProject } from './delete-project'
import General from './general'
import OwnDomain from './own-domain'
import { SavedEvents } from './saved-events'

const ProjectSettings = () => {
  const project = useAtomValue(activeProjectAtom)
  // Loaded once for both sections, so that the code in the second has the key that was just made or revoked in the first.
  const apiKeys = useApiKeys()
  if (!project) return null

  const { keys, loading, error } = apiKeys

  return (
    <div className="space-y-8">
      <General project={project} />
      <ApiKeys {...apiKeys} />
      <OwnDomain publicKey={loading || error ? undefined : publicKeyOf(keys)} />
      <SavedEvents />
      <Can action="delete" resource="project">
        <DeleteProject project={project} />
      </Can>
    </div>
  )
}

export default ProjectSettings
