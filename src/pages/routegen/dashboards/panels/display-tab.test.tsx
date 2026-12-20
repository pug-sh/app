import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  InsightTileContentSchema,
  TileHeaderSchema,
  VisualizationOptions_LegendPosition,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolvePugEmojiData } from '@/components/emoji-picker/emoji-data'
import { DisplayTab } from './display-tab'

vi.mock('@/components/event-filters', () => ({ PropertyPickerList: () => null }))

const trendTile = (viewMode = DashboardTileViewMode.PIE) =>
  create(DashboardTileSchema, {
    viewMode,
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS }),
      }),
    },
  })

describe('DisplayTab legend options', () => {
  it('shows the legend by default and stores the inverse hide flag', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)

    const showLegend = screen.getByRole('checkbox', { name: 'Show legend' })
    expect(showLegend.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(showLegend)

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ visualization: expect.objectContaining({ hideLegend: true }) }),
    )
  })

  it('defaults to top and offers every explicit placement on other chart modes', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={onPatch} />)

    const position = screen.getByRole('button', { name: /position.*top/i })
    fireEvent.click(position)
    expect(screen.getByRole('button', { name: 'Top' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bottom' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Right' }))

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        visualization: expect.objectContaining({
          legendPosition: VisualizationOptions_LegendPosition.RIGHT,
        }),
      }),
    )
  })

  it('shows pie labels by default and stores the inverse hide flag', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)

    const showLabels = screen.getByRole('checkbox', { name: 'Show labels' })
    expect(showLabels.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(showLabels)

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ visualization: expect.objectContaining({ hidePieLabels: true }) }),
    )
  })

  it('does not offer pie labels on other chart modes', () => {
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={vi.fn()} />)

    expect(screen.queryByRole('checkbox', { name: 'Show labels' })).toBeNull()
  })
})

// Sankey is the one view mode that renders off the result case rather than off viewMode, so
// `renderChart` has no branch for it. While it sat in the shared list a trends tile could be set
// to Sankey and silently drew a grouped bar chart under a chip that read "Sankey".
describe('DisplayTab view-mode options', () => {
  const userFlowTile = () =>
    create(DashboardTileSchema, {
      viewMode: DashboardTileViewMode.SANKEY,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW }),
        }),
      },
    })

  it('never offers Sankey to a tile that cannot render it', () => {
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /view.*line/i }))

    expect(screen.getByRole('button', { name: 'Bar (grouped)' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sankey' })).toBeNull()
  })

  it('offers Sankey to a user-flow tile', () => {
    render(<DisplayTab tile={userFlowTile()} onPatch={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /view.*sankey/i }))

    expect(screen.getByRole('button', { name: 'Sankey' })).toBeTruthy()
  })
})

describe('DisplayTab icon', () => {
  const FOX = String.fromCodePoint(0x1f98a)
  const more = () => screen.getByRole('button', { name: 'More emoji' })

  // On a slow machine the first load can take longer than a test waits for what it draws.
  beforeAll(() => Promise.all([import('@/components/emoji-picker/emoji-picker'), resolvePugEmojiData('en', {})]))

  it('offers every other emoji beside the palette, and draws the one picked there', async () => {
    const onPatch = vi.fn()
    const { rerender } = render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)
    expect(more().querySelector('img')).toBeNull()

    fireEvent.click(more())
    // A search typed before the list is drawn is missed.
    await screen.findByRole('gridcell', { name: 'Grinning face' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: 'fox' } })
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Fox' }))
    expect(onPatch).toHaveBeenLastCalledWith({ header: expect.objectContaining({ icon: FOX }) })

    const tile = trendTile()
    tile.header = create(TileHeaderSchema, { icon: FOX })
    rerender(<DisplayTab tile={tile} onPatch={onPatch} />)
    expect(more().querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f98a.svg')
  })
})
