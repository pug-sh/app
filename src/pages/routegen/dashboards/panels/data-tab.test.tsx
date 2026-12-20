import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  ComparePeriod,
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DataTab } from './data-tab'

const tileWith = (aggregation: AggregationType) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'page_view' }, aggregation }],
        }),
      }),
    },
  })

const specOf = (patch: Partial<DashboardTile>) =>
  patch.content?.case === 'insight' ? patch.content.value.spec : undefined

const renderTile = (tile: DashboardTile) => {
  const patches: Partial<DashboardTile>[] = []
  render(<DataTab tile={tile} onPatch={patch => patches.push(patch)} />)
  return () => specOf(patches[patches.length - 1])
}

const renderTab = (aggregation: AggregationType) => renderTile(tileWith(aggregation))

const tileOn = (kind: string, includeBots: boolean) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind }, aggregation: AggregationType.TOTAL }],
          includeBots,
        }),
      }),
    },
  })

describe('dashboard tile editor cookieless opt-in', () => {
  // The editor rebuilds the spec in an effect whose deps are hand-maintained under a
  // useExhaustiveDependencies suppression, so a flag missing from that list flips the chip and
  // saves the old spec, silently and with nothing for lint to catch.
  it('re-patches the tile spec when the toggle is flipped', () => {
    const spec = renderTab(AggregationType.UNIQUE_USERS)
    expect(spec()?.includeCookieless).toBe(false)

    fireEvent.click(screen.getByText('Cookieless excluded'))

    expect(spec()?.includeCookieless).toBe(true)
  })

  it('hides the toggle on a measure that counts events', () => {
    renderTab(AggregationType.TOTAL)
    expect(screen.queryByText('Cookieless excluded')).toBeNull()
  })
})

describe('dashboard tile editor bots', () => {
  it('keeps a saved choice and saves a flip', () => {
    const spec = renderTile(tileOn('page_view', true))
    expect(spec()?.includeBots).toBe(true)

    fireEvent.click(screen.getByText('Bots shown'))
    expect(spec()?.includeBots).toBe(false)

    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.includeBots).toBe(true)
  })

  // With bots excluded a crawler tile reads nothing, so it saves them included and locks the chip.
  it('includes bots on a crawler tile whatever the chip said', () => {
    const spec = renderTile(tileOn('crawler_request', false))
    expect(spec()?.includeBots).toBe(true)
    expect(screen.getByText('Bots shown').closest('button')?.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('dashboard tile editor compare', () => {
  const tileDrawn = (viewMode: DashboardTileViewMode, breakdowns: { property: string }[] = []) =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      viewMode,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.TOTAL }],
            breakdowns,
          }),
        }),
      },
    })

  const priorPeriod = () => {
    fireEvent.click(screen.getByText('No compare'))
    return screen.getByText('Prior period').closest('button')
  }

  it('offers the previous period on a line tile', () => {
    const patches: Partial<DashboardTile>[] = []
    render(<DataTab tile={tileDrawn(DashboardTileViewMode.LINE)} onPatch={patch => patches.push(patch)} />)
    fireEvent.click(priorPeriod()!)
    expect(patches).toContainEqual({ compare: ComparePeriod.PRIOR })
  })

  // A chart draws one dashed line, which would pair with no one split. A KPI reads its splits as one number.
  it('holds it back from a line tile with a breakdown, and not from a KPI', () => {
    const { unmount } = render(
      <DataTab tile={tileDrawn(DashboardTileViewMode.LINE, [{ property: '$os' }])} onPatch={() => {}} />,
    )
    expect(priorPeriod()?.getAttribute('aria-disabled')).toBe('true')
    unmount()

    render(<DataTab tile={tileDrawn(DashboardTileViewMode.KPI, [{ property: '$os' }])} onPatch={() => {}} />)
    expect(priorPeriod()?.getAttribute('aria-disabled')).toBe('false')
  })

  it('has nothing to compare on a bar tile', () => {
    render(<DataTab tile={tileDrawn(DashboardTileViewMode.BAR_GROUPED)} onPatch={() => {}} />)
    expect(screen.queryByText('No compare')).toBeNull()
  })
})
