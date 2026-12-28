import { create, isFieldSet } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_YAxisFormat as F,
  InsightTileContentSchema,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightQuerySpecSchema, InsightType, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { tileDecimals } from '../../insights/value-format'
import { FormatTab } from './format-tab'

const lineTile = (
  yAxisFormat: F,
  { metric, ...options }: { decimals?: number; prefix?: string; suffix?: string; metric?: SessionMetric } = {},
) =>
  create(DashboardTileSchema, {
    viewMode: DashboardTileViewMode.LINE,
    visualization: create(VisualizationOptionsSchema, { yAxisFormat, ...options }),
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          session: metric === undefined ? undefined : { metric },
        }),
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

  it.each([
    ['a rate', SessionMetric.BOUNCE_RATE, 'format Auto'],
    ['a count', SessionMetric.SESSIONS, 'format Plain'],
  ])('says what %s of sessions prints in while nobody has picked a format', (_, metric, name) => {
    render(<FormatTab tile={lineTile(F.UNSPECIFIED, { metric })} onPatch={vi.fn()} />)
    expect(screen.getByRole('button', { name })).toBeTruthy()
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

  it('offers decimals only where they apply', () => {
    const { unmount } = render(<FormatTab tile={lineTile(F.UNSPECIFIED)} onPatch={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^decimals/ })).toBeNull()
    unmount()

    const onPatch = vi.fn()
    render(<FormatTab tile={lineTile(F.NUMBER)} onPatch={onPatch} />)
    fireEvent.click(screen.getByRole('button', { name: /^decimals.*auto/i }))
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    expect(onPatch.mock.lastCall?.[0].visualization.decimals).toBe(2)
  })

  it('hides decimals for a duration, keeping the stored value', () => {
    const onPatch = vi.fn()
    const tile = lineTile(F.NUMBER, { decimals: 2 })
    const { rerender } = render(<FormatTab tile={tile} onPatch={onPatch} />)
    fireEvent.click(screen.getByRole('button', { name: /format.*number/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Duration' }))
    const patched = { ...tile, ...onPatch.mock.lastCall?.[0] }
    expect(tileDecimals(patched.visualization)).toBe(2)
    rerender(<FormatTab tile={patched} onPatch={onPatch} />)
    expect(screen.queryByRole('button', { name: /^decimals/ })).toBeNull()
  })

  it('shows a stored 0 as 0, and Auto unsets it', () => {
    const onPatch = vi.fn()
    render(<FormatTab tile={lineTile(F.NUMBER, { decimals: 0 })} onPatch={onPatch} />)
    fireEvent.click(screen.getByRole('button', { name: /^decimals.*0/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }))
    expect(tileDecimals(onPatch.mock.lastCall?.[0].visualization)).toBeUndefined()
  })

  it.each(['Prefix', 'Suffix'])('stores a %s and clears it when emptied', label => {
    const onPatch = vi.fn()
    const tile = lineTile(F.UNSPECIFIED)
    const { rerender } = render(<FormatTab tile={tile} onPatch={onPatch} />)
    fireEvent.change(screen.getByLabelText(label), { target: { value: '~' } })
    const field = label === 'Prefix' ? 'prefix' : 'suffix'
    const patched = { ...tile, ...onPatch.mock.lastCall?.[0] }
    expect(patched.visualization[field]).toBe('~')

    rerender(<FormatTab tile={patched} onPatch={onPatch} />)
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } })
    expect(isFieldSet(onPatch.mock.lastCall?.[0].visualization, VisualizationOptionsSchema.field[field])).toBe(false)
  })
})
