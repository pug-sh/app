import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { expect, it } from 'vitest'
import { DashboardSchema, VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { draftAtomFamily } from './draft-storage'

// An older build in another tab reads a number it doesn't know, and drops the whole draft over a name it doesn't.
it('stores enums as numbers', () => {
  const draft = create(DashboardSchema, {
    id: 'd1',
    tiles: [{ id: 't1', visualization: { yAxisFormat: VisualizationOptions_YAxisFormat.CURRENCY_USD } }],
  })
  createStore().set(draftAtomFamily('d1'), { draft, viewSnapshot: draft, startedAt: 1 })
  const stored = JSON.parse(localStorage.getItem('pug:dashboard-draft:d1') ?? '{}')
  expect(stored.draft.tiles[0].visualization.yAxisFormat).toBe(VisualizationOptions_YAxisFormat.CURRENCY_USD)
})
