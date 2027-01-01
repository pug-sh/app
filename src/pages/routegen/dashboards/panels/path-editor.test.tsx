import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
  type UserFlowQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { asks } from '@/test/insights-address'
import { AFTER, BEFORE, DID_NOT, GOT_THERE } from '@/test/path-answers'
import { DataTab } from './data-tab'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getFilterSchema, getPropertyValues: vi.fn() }) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

type Flow = MessageInitShape<typeof UserFlowQuerySchema>

const specOf = (userFlow: Flow) => create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW, userFlow })

// The data column of the editor over a draft, as the page has it.
const edit = async (userFlow: Flow) => {
  const saved = create(DashboardTileSchema, {
    id: 'tile-1',
    viewMode: DashboardTileViewMode.SANKEY,
    content: { case: 'insight', value: { spec: specOf(userFlow) } },
  })
  const patches: Partial<DashboardTile>[] = []
  let draft = saved
  const Editor = () => {
    const [tile, setTile] = useState(saved)
    draft = tile
    return (
      <DataTab
        tile={tile}
        onPatch={patch => {
          patches.push(patch)
          setTile(current => ({ ...current, ...patch }))
        }}
      />
    )
  }
  await act(async () => {
    render(<Editor />)
  })
  const spec = () => (draft.content.case === 'insight' ? draft.content.value.spec : undefined) as InsightQuerySpec
  return { patches, spec, flow: () => spec().userFlow }
}
const pick = async (chip: string | RegExp, option: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: option })))
}

const PLAN = { property: 'plan', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'pro' }

// Everything that the paths of an event can have, as an assistant can save it.
const FULL: Flow = {
  after: { kind: 'price_list_opened', filters: [PLAN] },
  before: { filters: [PLAN] },
  within: { seconds: 5_400n },
  didNotArrive: true,
  nodeKind: UserFlowQuery_NodeKind.PROPERTY,
  nodeProperty: '$url',
  scope: { kind: 'page_view', filters: [PLAN] },
  leaveOut: ['/', '/login'],
  maxHops: 7,
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema))
})

describe('the paths of an event, in the tile editor', () => {
  it.each<[string, Flow]>([
    ['after', AFTER.query],
    ['before', BEFORE.query],
    ['on the way', GOT_THERE.query],
    ['instead', DID_NOT.query],
    ['with everything they can have', FULL],
  ])('write nothing when their tile is only opened, and stay as they were through an edit: %s', async (_, userFlow) => {
    const tile = await edit(userFlow)
    expect(tile.patches).toEqual([])

    fireEvent.click(screen.getByText('Bots hidden'))
    expect(tile.patches).toHaveLength(1)
    expect(asks(tile.spec()).userFlow).toEqual(asks(specOf(userFlow)).userFlow)
  })

  it('ask whose paths they are, since a tile has no switch', async () => {
    const tile = await edit(GOT_THERE.query)
    await pick(/^people/, "who didn't get there")
    expect(tile.flow()?.didNotArrive).toBe(true)
  })

  it('become a flow of visits and paths again, each as the server takes it', async () => {
    const tile = await edit(AFTER.query)
    await pick('after', /^from the start of a visit/)
    expect([tile.flow()?.after, tile.flow()?.groupBy]).toEqual([undefined, UserFlowQuery_GroupBy.SESSION])

    await pick('from the start of a visit', /^after/)
    expect(tile.flow()).toMatchObject({
      after: { kind: 'price_list_opened' },
      groupBy: UserFlowQuery_GroupBy.UNSPECIFIED,
    })
  })
})
