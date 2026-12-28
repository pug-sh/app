import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Bot, LayoutDashboard, type LucideIcon } from 'lucide-react'
import type { DashboardTileInput } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { composeFunnelSteps } from '../overview/tile-bindings'
import { STORED_GRID_COLUMNS } from './grid-layout'
import { type TemplateContext, TILE_TEMPLATES_BY_ID, type TileTemplateId } from './templates'

export type DashboardTemplate = {
  id: string
  displayName: MessageDescriptor
  description: MessageDescriptor
  icon: LucideIcon
  // The template's tiles for this project, none when its events aren't there.
  tiles: (context: TemplateContext) => DashboardTileInput[]
}

// Two tiles a row, so the last of an odd number takes a row of its own.
const buildTiles = (ids: readonly TileTemplateId[], context: TemplateContext) => {
  const tiles = ids
    .map(id => TILE_TEMPLATES_BY_ID[id])
    .filter(template => template.isAvailable?.(context) ?? true)
    .map(template => template.build(context))
  const last = tiles.at(-1)
  if (last?.position && tiles.length % 2 === 1) last.position.w = STORED_GRID_COLUMNS
  return tiles
}

const DASHBOARD_TEMPLATES: readonly DashboardTemplate[] = [
  {
    id: 'product-overview',
    displayName: msg`Product overview`,
    description: msg`Who uses the product, what they do in it and whether they come back.`,
    icon: LayoutDashboard,
    tiles: context => {
      const { bindings, topEventKinds } = context
      if (!bindings || topEventKinds.length === 0) return []
      // The tile's own fallback, a funnel of the busiest events, is a start to edit and says nothing as it stands.
      const funnel = composeFunnelSteps(bindings).length > 1
      return buildTiles(
        [
          'daily-active-users',
          'top-events',
          ...(funnel ? (['signup-activation-funnel'] as const) : []),
          'day-7-retention',
          'revenue',
        ],
        context,
      )
    },
  },
  {
    id: 'ai-crawlers',
    displayName: msg`AI crawlers`,
    description: msg`Which AI and search crawlers read your site, and how much.`,
    icon: Bot,
    tiles: context => buildTiles(['crawler-requests', 'top-crawlers'], context),
  },
]

export const dashboardTemplatesFor = (context: TemplateContext) =>
  DASHBOARD_TEMPLATES.map(template => ({ template, tiles: template.tiles(context) })).filter(
    ({ tiles }) => tiles.length > 0,
  )
