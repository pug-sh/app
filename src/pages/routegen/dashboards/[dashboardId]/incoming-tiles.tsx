import { plural, t } from '@lingui/core/macro'
import { useAtom } from 'jotai'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import { handedOverAtom, type Incoming } from '../copy.atoms'
import { IncomingPanel } from '../incoming-panel'
import { withMatches } from '../names'
import { useIncoming } from '../use-incoming'
import type { useDashboardEditor } from './use-dashboard-editor'

// Tiles pasted on the board, or a whole dashboard picked as a file, go right in. They wait in `asked` if they name
// something this project lacks, so that they come in as one step to undo, or if the board is being saved.
export const useIncomingTiles = (editor: ReturnType<typeof useDashboardEditor>) => {
  const { canEdit, saving, createdId, effectiveDashboard, incomingBlockedReason, pasteTiles, importDashboard } = editor
  const [handedOver, handOver] = useAtom(handedOverAtom)
  const [asked, setAsked] = useState(
    handedOver && handedOver.dashboardId === effectiveDashboard?.id ? handedOver.incoming : null,
  )
  useEffect(() => {
    handOver(createdId && asked ? { dashboardId: createdId, incoming: asked } : null)
  }, [handOver, createdId, asked])

  const blockedReason = ({ from, dashboard }: Incoming) => {
    const { length } = dashboard.tiles
    // A file without tiles still brings a name and a description.
    if (from === 'clipboard' && length === 0) return t`The copied dashboard has no tiles.`
    return incomingBlockedReason(length)
  }

  const fits = (incoming: Incoming) => {
    const reason = blockedReason(incoming)
    if (reason) toast.error(reason)
    return !reason
  }

  const add = ({ from, dashboard, matches, saved }: Incoming) => {
    const tiles = withMatches(dashboard.tiles, matches, saved)
    const details = { tiles: tiles.length, matched: matches.size }
    if (from === 'file') {
      importDashboard(dashboard, tiles)
      trackFeature({ featureId: 'dashboard.import', featureName: 'Import dashboard' }, details)
    } else {
      pasteTiles(tiles)
      trackFeature({ featureId: 'dashboard.tile_paste', featureName: 'Paste tiles' }, details)
    }
  }

  const take = (incoming: Incoming) => {
    if (!fits(incoming)) return
    if (saving || incoming.missing.length > 0) setAsked(incoming)
    else add(incoming)
  }
  const { reading, readFile } = useIncoming(canEdit ? take : undefined)

  const addAsked = () => {
    if (!asked || !fits(asked)) return
    setAsked(null)
    add(asked)
  }

  return { asked, setAsked, addAsked, reading, readFile }
}

export const IncomingTiles = ({
  asked,
  onChange,
  saving,
  onAdd,
  onCancel,
}: {
  asked: Incoming
  onChange: (incoming: Incoming) => void
  saving: boolean
  onAdd: () => void
  onCancel: () => void
}) => {
  const isFile = asked.from === 'file'
  const pasted = plural(asked.dashboard.tiles.length, { one: 'Paste # tile', other: 'Paste # tiles' })
  const title = isFile ? t`Import dashboard` : pasted
  return (
    <IncomingPanel
      incoming={asked}
      onChange={onChange}
      label={title}
      title={<span className="font-medium">{title}</span>}
      action={isFile ? t`Import` : t`Paste`}
      disabled={saving}
      onAdd={onAdd}
      onCancel={onCancel}
    />
  )
}
