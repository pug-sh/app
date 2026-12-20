import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat as F,
  InsightTileContentSchema,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { FormatTab } from './format-tab'

const lineTile = (yAxisFormat: F) =>
  create(DashboardTileSchema, {
    viewMode: DashboardTileViewMode.LINE,
    visualization: create(VisualizationOptionsSchema, { yAxisFormat }),
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS }),
      }),
    },
  })

const patchedFormat = (onPatch: ReturnType<typeof vi.fn>) => onPatch.mock.lastCall?.[0].visualization.yAxisFormat

describe('FormatTab value format', () => {
  it('starts a new kind on its default unit', () => {
    const onPatch = vi.fn()
    render(<FormatTab tile={lineTile(F.UNSPECIFIED)} onPatch={onPatch} />)
    expect(screen.queryByRole('button', { name: /^unit/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /format.*plain/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Duration' }))

    expect(patchedFormat(onPatch)).toBe(F.DURATION_SECONDS)
  })

  it('changes the unit within a kind', () => {
    const onPatch = vi.fn()
    render(<FormatTab tile={lineTile(F.DURATION_MS)} onPatch={onPatch} />)

    fireEvent.click(screen.getByRole('button', { name: /unit.*milliseconds/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Hours' }))

    expect(patchedFormat(onPatch)).toBe(F.DURATION_HOURS)
  })

  it('keeps the unit when the current kind is picked again', () => {
    const onPatch = vi.fn()
    render(<FormatTab tile={lineTile(F.CURRENCY_JPY)} onPatch={onPatch} />)

    fireEvent.click(screen.getByRole('button', { name: /format.*currency/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Currency' }))

    expect(onPatch).not.toHaveBeenCalled()
  })
})
