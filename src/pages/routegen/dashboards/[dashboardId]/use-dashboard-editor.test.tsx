import { clone, create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { msg } from '@lingui/core/macro'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  ComparePeriod,
  type Dashboard,
  DashboardSchema,
  type DashboardsServiceUpsertRequest,
  DashboardsServiceUpsertRequestSchema,
  DashboardTileInputSchema,
  DashboardTileViewMode,
  GridPositionSchema,
  InsightTileContentSchema,
  ThresholdRule_Operator,
  ThresholdRuleSchema,
  TileHeaderSchema,
  UnreadableTileContentSchema,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  ListResponseSchema,
  type SavedEvent,
  SavedEventSchema,
} from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { isDemoSessionAtom } from '@/auth/demo'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { createEntry } from '@/hooks/use-event-filters'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { savedKind } from '@/lib/saved-events'
import { clickFound } from '@/test/click-found'
import { refusedBecause } from '@/test/rpc-errors'
import { READ_BY_AI, READ_BY_AI_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { createFormula } from '../../insights/formula-state'
import { fetchDashboardsAtom, pendingEditDashboardIdAtom } from '../dashboard.atoms'
import { draftAtomFamily } from '../draft-storage'
import { buildInsightSpec, getInsightEditorDefaults } from '../query'
import { buildTemplateContext, TILE_TEMPLATES } from '../templates'

const { upsert, get, list, getFilterSchema } = vi.hoisted(() => ({
  upsert: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom({ upsert, get, list }),
    insightsRPCAtom: atom({ getFilterSchema }),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  const { OrgRole } = await import('@/api/genproto/dashboard/orgs/v1/orgs_pb')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
vi.mock('../grid', () => ({
  DashboardGrid: ({
    tiles,
    onSelectTile,
    settingsTileId,
    renderSettings,
  }: {
    tiles: { id: string; displayName: string }[]
    onSelectTile?: (id: string) => void
    settingsTileId?: string | null
    renderSettings?: (anchor: number) => ReactNode
  }) => (
    <>
      {tiles.map(tile => (
        <button key={tile.id} type="button" onClick={() => onSelectTile?.(tile.id)}>
          Open {tile.displayName}
        </button>
      ))}
      {settingsTileId ? renderSettings?.(50) : null}
    </>
  ),
}))

const { useDashboardEditor } = await import('./use-dashboard-editor')
const { DashboardCanvas } = await import('./dashboard-canvas')

// What the data tab writes into the draft for a trends row: buildInsightSpec over its editor state.
const trendSpec = (kind: string, aggregation: AggregationType, aggregationProperty?: string) =>
  buildInsightSpec({
    ...getInsightEditorDefaults(),
    insightType: InsightType.TRENDS,
    entries: [createEntry(kind, { aggregation, aggregationProperty })],
  })

const textNote = TILE_TEMPLATES.find(template => template.id === 'text-note') ?? TILE_TEMPLATES[0]

const insightTile = (id: string, displayName: string, spec: InsightQuerySpec, y: number) => ({
  id,
  displayName,
  position: { x: 0, y, w: 36, h: 18 },
  content: { case: 'insight' as const, value: { spec } },
})

const dashboard = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Revenue',
  tiles: [
    insightTile('t1', 'Signups', trendSpec('signup', AggregationType.TOTAL), 0),
    insightTile('t2', 'Purchases', trendSpec('purchase', AggregationType.TOTAL), 18),
  ],
})

// Its second tile was saved without the bots that it needs.
const crawlers = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Revenue',
  tiles: [
    insightTile('t1', 'Signups', trendSpec('signup', AggregationType.TOTAL), 0),
    insightTile(
      't2',
      'Crawlers',
      create(InsightQuerySpecSchema, {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'crawler_request' }, aggregation: AggregationType.TOTAL }],
      }),
      18,
    ),
  ],
})

const renderEditor = (store = createStore()) => {
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
  return renderHook(() => useDashboardEditor({ dashboardId: dashboard.id, dashboard, setDashboard: vi.fn() }), {
    wrapper,
  })
}

const Editor = ({ board = dashboard }: { board?: Dashboard }) => {
  const editor = useDashboardEditor({ dashboardId: board.id, dashboard: board, setDashboard: vi.fn() })
  return (
    <>
      <button type="button" onClick={editor.handleSave}>
        Save
      </button>
      <DashboardCanvas
        editor={editor}
        globalTimeRange={undefined}
        tileGranularityOverride={undefined}
        byDay={false}
        globalFilters={[]}
        storedAnswers={{
          refreshes: 0,
          report: vi.fn(),
          refreshed: () => ({ range: undefined, granularity: undefined }),
        }}
        deleteTarget={null}
        deleting={false}
        onCancelDelete={vi.fn()}
        onConfirmDelete={vi.fn()}
      />
    </>
  )
}

// The project's saved events, which come once the test says so.
const holdSavedEvents = (...savedEvents: SavedEvent[]) => {
  let answer = () => {}
  savedEventsRPC.list.mockReturnValue(
    new Promise(resolve => (answer = () => resolve(create(ListResponseSchema, { savedEvents })))),
  )
  return () => answer()
}

// A tile saved without the bots that its saved event needs, which Pug knows once the project's list is there.
const openAssistants = () => {
  const land = holdSavedEvents(READ_BY_AI)
  const board = create(DashboardSchema, {
    id: 'd1',
    displayName: 'Revenue',
    tiles: [insightTile('t1', 'Assistants', trendSpec(READ_BY_AI_KIND, AggregationType.UNIQUE_USERS), 0)],
  })
  const store = createStore()
  store.set(pendingEditDashboardIdAtom, board.id)
  render(
    <Provider store={store}>
      <Editor board={board} />
    </Provider>,
  )
  fireEvent.click(screen.getByText('Open Assistants'))
  const tile = () => store.get(draftAtomFamily(board.id))?.draft.tiles[0]
  const counts = () => {
    const content = tile()?.content
    const spec = content?.case === 'insight' ? content.value.spec : undefined
    return [spec?.includeBots, spec?.includeCookieless, spec?.events[0]?.aggregation]
  }
  return { land: () => act(async () => land()), counts, icon: () => tile()?.header?.icon }
}

// Edits of one tile within half a second are one step back, so each of these has a second to itself.
const slowClock = () => {
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void clock.mockRestore())
  const pass = () => void (now += 1_000)
  const press = (shiftKey = false) => {
    pass()
    return act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey, bubbles: true }))
    })
  }
  return { pass, undo: () => press(), redo: () => press(true) }
}

// Edit the Purchases tile's measure the way its data tab does, then leave it for the other tile.
const editPurchases = (result: ReturnType<typeof renderEditor>['result'], spec: InsightQuerySpec) => {
  act(() => result.current.enterEditMode())
  act(() => result.current.selectTile('t2'))
  act(() =>
    result.current.patchSelectedTile({
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec }) },
    }),
  )
  act(() => result.current.selectTile('t1'))
}

const undoOf = (message: ReturnType<typeof vi.spyOn>) => {
  const action = (message.mock.calls.at(-1)?.[1] as { action?: { onClick: () => void } } | undefined)?.action
  if (!action) throw new Error('No Undo on the toast')
  return action.onClick
}

beforeEach(() => {
  localStorage.clear()
  upsert.mockReset().mockResolvedValue({ dashboard })
  get.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema))
  savedEventsRPC.list.mockReset().mockResolvedValue(create(ListResponseSchema))
})

describe('saving a dashboard', () => {
  it('sends nothing while a Sum has no property, and points at the tile that needs one', async () => {
    const error = vi.spyOn(toast, 'error')
    const { result } = renderEditor()
    editPurchases(result, trendSpec('purchase', AggregationType.SUM))

    await act(() => result.current.handleSave())

    expect(upsert).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Purchases'))
    // Its settings open, with the property picker the toast asks for.
    expect(result.current.selectedTileId).toBe('t2')
    expect(result.current.mode).toBe('edit')
  })

  it('sends nothing while a formula reads a row its tile lacks, and sends it with its hidden events once fixed', async () => {
    const error = vi.spyOn(toast, 'error')
    const rate = (expression: string) =>
      buildInsightSpec({
        ...getInsightEditorDefaults(),
        insightType: InsightType.TRENDS,
        entries: [createEntry('visit', { hidden: true }), createEntry('purchase', { hidden: true })],
        formulas: [createFormula(expression, 'Conversion')],
      })
    const { result } = renderEditor()
    editPurchases(result, rate('C / A'))

    await act(() => result.current.handleSave())

    expect(upsert).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith("Fix the formula in Purchases. There's no row C. This chart has rows A and B.")
    expect(result.current.selectedTileId).toBe('t2')

    editPurchases(result, rate('B / A'))
    await act(() => result.current.handleSave())

    const request = upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest
    const sent = request.tiles.find(tile => tile.id === 't2')?.content
    const spec = sent?.case === 'insight' ? sent.value.spec : undefined
    expect(spec?.formulas).toMatchObject([{ expression: 'B / A', name: 'Conversion' }])
    expect(spec?.events.map(entry => entry.hidden)).toEqual([true, true])
  })

  it('sends nothing while a tile is over a query limit, and points at it', async () => {
    const error = vi.spyOn(toast, 'error')
    const crowded = buildInsightSpec({
      ...getInsightEditorDefaults(),
      insightType: InsightType.TRENDS,
      entries: Array.from({ length: 51 }, (_, i) => createEntry(`event_${i}`)),
    })
    const { result } = renderEditor()
    editPurchases(result, crowded)

    await act(() => result.current.handleSave())

    expect(upsert).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('Fix the query in Purchases. A chart can have at most 50 events.')
    expect(result.current.selectedTileId).toBe('t2')
  })

  it("says why in the server's own words when it refuses the board", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = vi.spyOn(toast, 'error')
    const refusal = 'the query is larger than 256 KiB; use fewer events, filters or values'
    upsert.mockRejectedValue(new ConnectError(refusal, Code.InvalidArgument))
    const { result } = renderEditor()
    editPurchases(result, trendSpec('refund', AggregationType.TOTAL))

    await act(() => result.current.handleSave())

    expect(error).toHaveBeenCalledWith(refusal)
  })

  it('opens the property picker again after its settings were closed', async () => {
    const store = createStore()
    store.set(pendingEditDashboardIdAtom, dashboard.id)
    render(
      <Provider store={store}>
        <Editor />
      </Provider>,
    )
    fireEvent.click(screen.getByText('Open Signups'))
    fireEvent.click(screen.getByText('Total events'))
    fireEvent.click(await screen.findByRole('button', { name: 'Sum' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))
    expect(screen.queryByText('Select numeric property')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(upsert).not.toHaveBeenCalled()
    expect(screen.getByText('Select numeric property')).toBeTruthy()
  })

  it('undoes a Data column edit, and the column shows the tile it restored', async () => {
    const store = createStore()
    store.set(pendingEditDashboardIdAtom, dashboard.id)
    render(
      <Provider store={store}>
        <Editor />
      </Provider>,
    )
    fireEvent.click(screen.getByText('Open Signups'))
    fireEvent.click(screen.getByText('Total events'))
    fireEvent.click(await screen.findByRole('button', { name: 'Sum' }))
    expect(screen.getByText('Select numeric property')).toBeTruthy()

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })

    expect(screen.queryByText('Select numeric property')).toBeNull()
    expect(screen.getByText('Total events')).toBeTruthy()
    const spec = store.get(draftAtomFamily(dashboard.id))?.draft.tiles[0]?.content
    expect(spec?.case === 'insight' ? spec.value.spec?.events[0]?.aggregation : undefined).toBe(AggregationType.TOTAL)

    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true }),
      )
    })
    expect(screen.getByText('Select numeric property')).toBeTruthy()
  })

  // Saved over MCP without bots, a crawler tile reads nothing, so opening it writes them in. That is no edit to take
  // back: as a step, each Undo took it back and the panel, opened again, wrote it again.
  it('takes no step for what a tile writes as it opens, so Undo goes past it', () => {
    const store = createStore()
    store.set(pendingEditDashboardIdAtom, crawlers.id)
    let editor: ReturnType<typeof useDashboardEditor> | undefined
    const Crawlers = () => {
      editor = useDashboardEditor({ dashboardId: crawlers.id, dashboard: crawlers, setDashboard: vi.fn() })
      return (
        <DashboardCanvas
          editor={editor}
          globalTimeRange={undefined}
          tileGranularityOverride={undefined}
          byDay={false}
          globalFilters={[]}
          storedAnswers={{
            refreshes: 0,
            report: vi.fn(),
            refreshed: () => ({ range: undefined, granularity: undefined }),
          }}
          deleteTarget={null}
          deleting={false}
          onCancelDelete={vi.fn()}
          onConfirmDelete={vi.fn()}
        />
      )
    }
    render(
      <Provider store={store}>
        <Crawlers />
      </Provider>,
    )
    const tile = (id: string) => store.get(draftAtomFamily(crawlers.id))?.draft.tiles.find(each => each.id === id)
    const bots = () => {
      const content = tile('t2')?.content
      return content?.case === 'insight' ? content.value.spec?.includeBots : undefined
    }

    act(() => editor?.handlePatchTile('t1', { displayName: 'Trials' }))
    act(() => editor?.handlePatchTile('t1', { description: 'Paid' }))
    act(() => editor?.undo())
    fireEvent.click(screen.getByText('Open Crawlers'))
    expect(bots()).toBe(true)
    // Closed, so the panel can't write it again into the tile a step restores.
    act(() => editor?.deselectTile())

    act(() => editor?.redo())
    expect(tile('t1')?.description).toBe('Paid')
    expect(bots()).toBe(true)
    act(() => editor?.undo())
    act(() => editor?.undo())
    expect(tile('t1')?.displayName).toBe('Signups')
    expect(bots()).toBe(true)
    expect(editor?.canRedo).toBe(true)
  })

  // Whether a saved event needs bots is known with the project's list, and that can come after an edit. As a step, each
  // Undo took them back alone. Written into every step, they brought the query of one edit into the others.
  it('takes no step for the bots that a late list of saved events brings, and keeps every edit around them', async () => {
    const { pass, undo, redo } = slowClock()
    const { land, counts } = openAssistants()
    const { PER_USER_AVG, UNIQUE_USERS } = AggregationType
    fireEvent.click(screen.getByText('Cookieless excluded'))
    pass()
    fireEvent.click(screen.getByText('Unique users'))
    fireEvent.click(await screen.findByRole('button', { name: 'Avg per user' }))
    expect(counts()).toEqual([false, true, PER_USER_AVG])
    pass()
    await land()
    expect(counts()).toEqual([true, true, PER_USER_AVG])

    await undo()
    expect(counts()).toEqual([true, true, UNIQUE_USERS])
    await undo()
    expect(counts()).toEqual([true, false, UNIQUE_USERS])
    await redo()
    expect(counts()).toEqual([true, true, UNIQUE_USERS])
    await redo()
    expect(counts()).toEqual([true, true, PER_USER_AVG])
  })

  // With its settings closed, nothing else adds them again to the tile that a step brings back.
  it('keeps those bots in the tile as it was before its icon, and before its query changed', async () => {
    const { pass, undo } = slowClock()
    const { land, counts, icon } = openAssistants()
    fireEvent.click(screen.getByText('Cookieless excluded'))
    pass()
    fireEvent.click(screen.getAllByRole('button', { name: /^Set icon/ })[0])
    expect(icon()).toBeTruthy()
    await land()
    fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))

    await undo()
    expect(icon()).toBeFalsy()
    expect(counts()).toEqual([true, true, AggregationType.UNIQUE_USERS])
    await undo()
    expect(counts()).toEqual([true, false, AggregationType.UNIQUE_USERS])
  })

  it('keeps those bots in the tile that Redo brings back, where they came after the Undo', async () => {
    const { pass, undo, redo } = slowClock()
    const { land, counts } = openAssistants()
    pass()
    fireEvent.click(screen.getByText('Cookieless excluded'))
    await undo()
    await land()
    fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))

    expect(counts()).toEqual([true, false, AggregationType.UNIQUE_USERS])
    await redo()
    expect(counts()).toEqual([true, true, AggregationType.UNIQUE_USERS])
  })

  it('adds no bots to a tile that nobody opened, whichever step is taken back', () => {
    const { result } = renderHook(
      () => useDashboardEditor({ dashboardId: crawlers.id, dashboard: crawlers, setDashboard: vi.fn() }),
      { wrapper: Provider },
    )
    act(() => void result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t1', { displayName: 'Trials' }))
    act(() => result.current.undo())
    expect(result.current.dirtyCount).toBe(0)
    act(() => result.current.removeTile('t2'))
    act(() => result.current.undo())
    expect(result.current.effectiveDashboard?.tiles).toHaveLength(2)
    expect(result.current.dirtyCount).toBe(0)
  })

  // In a big project the properties of a tile's events take seconds to read, and its form takes a breakdown meanwhile.
  describe('with a funnel split before its events are read', () => {
    const SENT: Record<string, string[]> = {
      added_to_cart: ['cart_id'],
      payment_started: ['payment_method'],
      order_paid: ['payment_method', 'order_id'],
      coupon_applied: ['coupon'],
      crawler_request: ['$crawler_category'],
    }
    const stepsOf = (...kinds: string[]) => kinds.map(kind => ({ event: { kind } }))
    type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
    const funnel = (more: Spec = {}) =>
      create(InsightQuerySpecSchema, {
        insightType: InsightType.FUNNEL,
        events: stepsOf('added_to_cart', 'payment_started', 'order_paid'),
        ...more,
      })
    const boardOf = (spec: InsightQuerySpec) =>
      create(DashboardSchema, {
        id: 'd1',
        displayName: 'Revenue',
        tiles: [
          insightTile('t1', 'Checkout', spec, 0),
          insightTile('t2', 'Signups', trendSpec('signup', AggregationType.TOTAL), 18),
        ],
      })
    const board = boardOf(funnel())
    // By the last step for as long as Pug looks for another.
    const byMethod = { breakdowns: [{ property: 'payment_method' }], breakdownStep: 3 }
    const specOf = (read: Dashboard | null | undefined) => {
      const content = read?.tiles[0]?.content
      return content?.case === 'insight' ? content.value.spec : undefined
    }
    const sent = (names: string[]) =>
      create(GetFilterSchemaResponseSchema, {
        events: Object.keys(SENT).map(name => ({ name, count: 5n })),
        customPropertyKeys: names.map(name => ({ name, count: 5n })),
      })

    const holdEvents = () => {
      clearSchemaCache()
      let read = () => {}
      let fail = (_: Error) => {}
      const late = new Promise<void>((resolve, reject) => {
        read = resolve
        fail = reject
      })
      getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) => {
        if (!eventKind) return sent(['payment_method'])
        await late
        return sent(SENT[eventKind])
      })
      return {
        answer: () => read(),
        read: () => act(async () => read()),
        fail: () => act(async () => fail(new Error('down'))),
      }
    }

    const splitEarly = async (spec = funnel()) => {
      const events = holdEvents()
      const store = createStore()
      store.set(pendingEditDashboardIdAtom, board.id)
      render(
        <Provider store={store}>
          <Editor board={boardOf(spec)} />
        </Provider>,
      )
      fireEvent.click(screen.getByText('Open Checkout'))
      fireEvent.click(await screen.findByRole('button', { name: 'Breakdown' }))
      await clickFound(screen.findByRole('option', { name: /^payment_method/ }))
      const draft = () => store.get(draftAtomFamily(board.id))?.draft
      return { ...events, spec: () => specOf(draft()), icon: () => draft()?.tiles[0]?.header?.icon }
    }

    // A draft as a reload leaves it meanwhile, without the settings that the split was made in.
    const leaveDraft = (spec: InsightQuerySpec = funnel(byMethod)) => {
      const store = createStore()
      const draftAtom = draftAtomFamily(board.id)
      store.set(draftAtom, { draft: boardOf(spec), viewSnapshot: board, startedAt: 1 })
      const { result } = renderHook(
        () => useDashboardEditor({ dashboardId: board.id, dashboard: board, setDashboard: vi.fn() }),
        { wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider> },
      )
      return { result, draft: () => store.get(draftAtom), spec: () => specOf(result.current.effectiveDashboard) }
    }
    const resume = (spec?: InsightQuerySpec) => {
      const left = leaveDraft(spec)
      act(() => left.result.current.resumeEditing())
      return left
    }
    const change = ({ result }: ReturnType<typeof resume>, spec: InsightQuerySpec) =>
      act(() =>
        result.current.handlePatchTile('t1', {
          content: { case: 'insight', value: create(InsightTileContentSchema, { spec }) },
        }),
      )
    // Once what has just come is on the screen, for what shouldn't follow from it.
    const drawn = () => act(async () => void (await new Promise(resolve => setTimeout(resolve, 20))))
    const kindsAsked = () => getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind).filter(Boolean)

    const save = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    const savedSpec = () => {
      const content = (upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest).tiles[0]?.content
      return content?.case === 'insight' ? content.value.spec : undefined
    }

    it('finds its step once its settings are closed, and has no step back for that', async () => {
      const { read, spec } = await splitEarly()
      fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))
      await read()
      await waitFor(() => expect(spec()).toMatchObject({ ...byMethod, breakdownStep: 2 }))

      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
      })
      expect(spec()).toMatchObject({ breakdowns: [], breakdownStep: 0 })
    })

    it('finds its step in a draft that is resumed, which is no change of its own', async () => {
      const { read } = holdEvents()
      const { result, spec } = resume()
      await read()
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
      expect(result.current.canUndo).toBe(false)
      expect(result.current.dirtyCount).toBe(1)
    })

    it('asks what its events have only while somebody edits it and its split has no step', async () => {
      holdEvents()
      const { result } = leaveDraft()
      await act(async () => {})
      expect(kindsAsked()).toEqual([])
      act(() => result.current.resumeEditing())
      await waitFor(() => expect(kindsAsked()).toEqual(['added_to_cart', 'order_paid', 'payment_started']))
    })

    it.each([
      ['by a later step', funnel({ ...byMethod, breakdownStep: 2 })],
      ['by the first', funnel({ ...byMethod, breakdownStep: undefined })],
      ['by nothing', funnel()],
    ])('asks nothing for one split %s', async (_, spec) => {
      holdEvents()
      const { result } = resume(spec)
      await waitFor(() => expect(getFilterSchema).toHaveBeenCalled())
      await act(async () => {})
      expect(result.current.mode).toBe('edit')
      expect(kindsAsked()).toEqual([])
    })

    it('writes nothing once the edit was given up, nor into the next one', async () => {
      const { read } = holdEvents()
      const { result, draft, spec } = resume()
      act(() => result.current.handleDiscard())
      await read()
      expect(draft()).toBeNull()
      act(() => void result.current.enterEditMode())
      await act(async () => {})
      expect(spec()).toMatchObject({ breakdowns: [], breakdownStep: 0 })
      expect(result.current.dirtyCount).toBe(0)
    })

    it('writes nothing into a split that was undone meanwhile', async () => {
      const { read } = holdEvents()
      const editor = resume(funnel())
      change(editor, funnel(byMethod))
      await waitFor(() => expect(kindsAsked()).toHaveLength(3))
      act(() => editor.result.current.undo())
      await read()
      expect(editor.spec()).toEqual(funnel())
      expect(editor.result.current.canRedo).toBe(true)
    })

    it.each([
      ['removed', funnel()],
      // Only the last of these has it.
      ['given other events', funnel({ ...byMethod, events: stepsOf('added_to_cart', 'coupon_applied', 'order_paid') })],
    ])('writes nothing into a split that was %s meanwhile', async (_, next) => {
      const { read } = holdEvents()
      const editor = resume()
      await waitFor(() => expect(kindsAsked()).toHaveLength(3))
      change(editor, next)
      await read()
      expect(editor.spec()).toEqual(next)
    })

    // One render has both, and the settings write first.
    it('keeps an edit that comes with the answer', async () => {
      const { answer, spec } = await splitEarly()
      await act(async () => {
        answer()
        await new Promise(resolve => setTimeout(resolve, 20))
        fireEvent.click(screen.getByText('Bots hidden'))
      })
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
      expect(spec()?.includeBots).toBe(true)
    })

    // A new draft closes the one and ends the other, where somebody made it.
    it('leaves an open tile picker alone as it is found, and the Undo of a delete', async () => {
      const message = vi.spyOn(toast, 'message')
      const { read } = holdEvents()
      const { result, spec } = resume()
      act(() => result.current.removeTile('t2'))
      act(() => result.current.openInsertAt(18, new Map([['t1', 0]])))
      await read()
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
      expect(result.current.insertAt).toBe(18)

      act(() => undoOf(message)())
      expect(result.current.effectiveDashboard?.tiles.map(tile => tile.id)).toEqual(['t1', 't2'])
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
    })

    it('does not revive the Undo of a delete that another edit has ended', async () => {
      const message = vi.spyOn(toast, 'message')
      const { read } = holdEvents()
      const editor = resume()
      act(() => editor.result.current.removeTile('t2'))
      change(editor, funnel({ ...byMethod, includeBots: true }))
      await read()
      await waitFor(() => expect(editor.spec()?.breakdownStep).toBe(2))
      act(() => undoOf(message)())
      expect(editor.spec()).toMatchObject({ includeBots: true, breakdownStep: 2 })
      expect(editor.result.current.effectiveDashboard?.tiles).toHaveLength(1)
    })

    it('stays split by its last step where no other has the property, and is not sent', async () => {
      const error = vi.spyOn(toast, 'error')
      const { read } = holdEvents()
      const { result, spec } = resume(funnel({ ...byMethod, breakdowns: [{ property: 'order_id' }] }))
      expect([...result.current.findingStep]).toEqual(['t1'])
      await read()
      await waitFor(() => expect([...result.current.findingStep]).toEqual([]))
      expect(spec()?.breakdownStep).toBe(3)
      await act(() => result.current.handleSave())
      expect(upsert).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledWith('Fix the query in Checkout. Nothing comes after the last step to compare.')
    })

    it('sends nothing until its step is found, whether the settings are open or not', async () => {
      const error = vi.spyOn(toast, 'error')
      const { read, spec } = await splitEarly()
      // Pressing Save with a mouse closes them first.
      fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))
      await save()
      expect(upsert).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledWith('Fix the query in Checkout. Nothing comes after the last step to compare.')

      // Which has opened them again.
      await read()
      await waitFor(() => expect(spec()).toMatchObject({ breakdownStep: 2 }))
      await save()
      expect(savedSpec()).toMatchObject({ breakdowns: [{ property: 'payment_method' }], breakdownStep: 2 })
    })

    it('sends it by step 1 once they could not be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { fail } = await splitEarly()
      await fail()
      await save()
      expect(savedSpec()).toMatchObject({ breakdowns: [{ property: 'payment_method' }], breakdownStep: 0 })
    })

    // As a step, each Undo took it back, and the settings, opened again, found it again.
    it('takes no step for finding it, so Undo goes past it', async () => {
      const { pass, undo, redo } = slowClock()
      const { read, spec } = await splitEarly()
      pass()
      fireEvent.click(screen.getByText('Bots hidden'))
      pass()
      await read()
      await waitFor(() => expect(spec()).toMatchObject({ includeBots: true, breakdownStep: 2 }))

      await undo()
      await waitFor(() => expect(spec()).toMatchObject({ includeBots: false, breakdownStep: 2 }))
      await undo()
      expect(spec()?.breakdowns).toEqual([])
      await redo()
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
    })

    // Only one of the two that it counts has the property.
    it('goes by what any event of a saved one has, once the project’s are known', async () => {
      const paying = create(SavedEventSchema, {
        id: 'd5l0a1b2c3d4e5f6g7hf',
        displayName: 'Paying',
        events: [{ kind: 'coupon_applied' }, { kind: 'payment_started' }],
      })
      const land = holdSavedEvents(paying)
      const { read } = holdEvents()
      const { result, spec } = resume(
        funnel({ ...byMethod, events: stepsOf('added_to_cart', savedKind(paying), 'order_paid') }),
      )
      await read()
      expect([...result.current.findingStep]).toEqual(['t1'])
      expect(spec()?.breakdownStep).toBe(3)
      await act(async () => land())
      await waitFor(() => expect(spec()?.breakdownStep).toBe(2))
      expect([...result.current.findingStep]).toEqual([])
      expect(result.current.canUndo).toBe(false)
    })

    // Only then does the tile say what is wrong with it.
    it.each([
      ['was deleted', () => Promise.resolve(create(ListResponseSchema))],
      ['can’t be read', () => Promise.reject(new Error('down'))],
    ])('stops looking where a saved event %s', async (_, list) => {
      savedEventsRPC.list.mockImplementation(list)
      const { read } = holdEvents()
      const { result } = resume(
        funnel({ ...byMethod, events: stepsOf('added_to_cart', READ_BY_AI_KIND, 'order_paid') }),
      )
      expect([...result.current.findingStep]).toEqual(['t1'])
      await read()
      await waitFor(() => expect([...result.current.findingStep]).toEqual([]))
    })

    // The step comes with the properties of the events, and the bots that a saved one needs with the project's list.
    const ORDERS: [string, string[]][] = [
      ['the step first', ['step', 'bots']],
      ['the bots first', ['bots', 'step']],
      ['both at once', ['step and bots']],
    ]
    const through = stepsOf('added_to_cart', 'payment_started', READ_BY_AI_KIND, 'order_paid')
    const whole = { ...byMethod, breakdownStep: 2, includeBots: true }
    const splitThrough = async () => {
      const land = holdSavedEvents(READ_BY_AI)
      const { answer, ...tile } = await splitEarly(funnel({ events: through }))
      expect(tile.spec()).toMatchObject({ ...byMethod, breakdownStep: 4, includeBots: false })
      const come = async (what: string) => {
        if (what.includes('step')) answer()
        if (what.includes('bots')) land()
        await drawn()
      }
      return { ...tile, come }
    }

    it.each(ORDERS)('is one step back with its step and the bots of a saved event, %s', async (_, comes) => {
      const { pass, undo, redo } = slowClock()
      const { spec, come } = await splitThrough()
      for (const what of comes) {
        pass()
        await come(what)
      }
      await waitFor(() => expect(spec()).toMatchObject(whole))

      await undo()
      expect(spec()).toMatchObject({ breakdowns: [], breakdownStep: 0, includeBots: true })
      await redo()
      await waitFor(() => expect(spec()).toMatchObject(whole))
    })

    // Its step is found again then, so it can be saved, and its settings aren't there to add the bots.
    describe.each(ORDERS)('with its settings closed, %s', (_, comes) => {
      it.each([
        ['its icon', () => screen.getAllByRole('button', { name: /^Set icon/ })[1]],
        ['its query', () => screen.getByText('Cookieless excluded')],
      ])('keeps both through Undo and Redo of a change to %s', async (_, control) => {
        const { pass, undo, redo } = slowClock()
        const { spec, icon, come } = await splitThrough()
        pass()
        fireEvent.click(screen.getAllByRole('button', { name: /^Set icon/ })[0])
        const first = icon()
        pass()
        fireEvent.click(control())
        const changed = { icon: icon(), includeCookieless: spec()?.includeCookieless }
        await undo()
        for (const what of comes) await come(what)
        fireEvent.click(screen.getByRole('button', { name: 'Close tile settings' }))

        await redo()
        await waitFor(() => expect(spec()).toMatchObject(whole))
        expect({ icon: icon(), includeCookieless: spec()?.includeCookieless }).toEqual(changed)
        await undo()
        await waitFor(() => expect(spec()).toMatchObject({ ...whole, includeCookieless: false }))
        expect(icon()).toBe(first)
        await undo()
        await waitFor(() => expect(spec()).toMatchObject(whole))
        expect(icon()).toBeFalsy()
        await save()
        expect(savedSpec()).toMatchObject(whole)
      })
    })

    // Found before the project's list is there, it could be saved without them.
    it('gets its step and the bots of a saved event together while its settings are closed', async () => {
      const land = holdSavedEvents(READ_BY_AI)
      const { read } = holdEvents()
      const { result, spec } = resume(funnel({ ...byMethod, breakdownStep: 4, events: through }))
      await read()
      await drawn()
      expect([...result.current.findingStep]).toEqual(['t1'])
      expect(spec()).toMatchObject({ breakdownStep: 4, includeBots: false })
      await act(async () => land())
      await waitFor(() => expect(spec()).toMatchObject(whole))
      expect(result.current.canUndo).toBe(false)
    })
  })

  it('sends the Sum once its property is chosen', async () => {
    const { result } = renderEditor()
    editPurchases(result, trendSpec('purchase', AggregationType.SUM, 'amount'))

    await act(() => result.current.handleSave())

    expect(upsert).toHaveBeenCalledTimes(1)
    const request = upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest
    const sent = request.tiles.find(tile => tile.id === 't2')?.content
    expect(sent?.case === 'insight' ? sent.value.spec?.events[0] : undefined).toMatchObject({
      aggregation: AggregationType.SUM,
      aggregationProperty: 'amount',
    })
    expect(result.current.mode).toBe('view')
    expect(result.current.savedAt).not.toBeNull()
  })

  it('takes no edit while a save is out, so Saved never covers a change it did not send', async () => {
    let answer: (value: { dashboard: typeof dashboard }) => void = () => {}
    upsert.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))

    let saved: Promise<void> = Promise.resolve()
    act(() => {
      saved = result.current.handleSave()
    })
    act(() => result.current.patchDraftMeta({ displayName: 'Sales and returns' }))
    act(() => result.current.undo())
    expect(result.current.effectiveDashboard?.displayName).toBe('Sales')

    await act(async () => {
      answer({ dashboard })
      await saved
    })
    expect((upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest).displayName).toBe('Sales')
    expect(result.current.mode).toBe('view')
  })
})

describe('saving over a change made elsewhere', () => {
  const readAt = timestampFromDate(new Date('2026-12-21T09:00:00.123456Z'))
  const changedAt = timestampFromDate(new Date('2026-12-21T09:05:00.654321Z'))
  const opened = create(DashboardSchema, { ...dashboard, updateTime: readAt })
  const changed = create(DashboardSchema, { ...dashboard, displayName: 'Revenue by region', updateTime: changedAt })

  const renderWithDashboard = (read = opened) =>
    renderHook(
      () => {
        const [current, setCurrent] = useState<Dashboard | null>(read)
        return useDashboardEditor({ dashboardId: dashboard.id, dashboard: current, setDashboard: setCurrent })
      },
      { wrapper: ({ children }: { children: ReactNode }) => <Provider store={createStore()}>{children}</Provider> },
    )

  const sent = (call: number) => upsert.mock.calls[call]?.[0] as DashboardsServiceUpsertRequest

  it('sends the update time the editor started from', async () => {
    const { result } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))

    await act(() => result.current.handleSave())

    expect(sent(0).expectedUpdateTime).toEqual(readAt)
  })

  it('keeps the draft under the conflict banner, and saves over the change once resumed', async () => {
    upsert.mockRejectedValueOnce(refusedBecause('DASHBOARD_CHANGED', Code.FailedPrecondition))
    get.mockResolvedValue({ dashboard: changed })
    const { result } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))

    await act(() => result.current.handleSave())

    expect(result.current.mode).toBe('view')
    expect(result.current.effectiveDashboard?.displayName).toBe('Revenue by region')
    expect(result.current.resumeBanner).toBe('conflict')
    expect(result.current.storedDraft?.draft.displayName).toBe('Sales')

    act(() => result.current.resumeEditing())
    expect(result.current.dirtyCount).toBe(1)
    await act(() => result.current.handleSave())

    expect(sent(1).expectedUpdateTime).toEqual(changedAt)
    expect(sent(1).displayName).toBe('Sales')
    expect(result.current.mode).toBe('view')
  })

  // List and Get can order tiles saved together differently.
  it('sees no change in the same version read with its tiles in another order', () => {
    const { result, unmount } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))
    unmount()

    const reordered = clone(DashboardSchema, opened)
    reordered.tiles.reverse()
    expect(renderWithDashboard(reordered).result.current.resumeBanner).toBe('resume')
    expect(renderWithDashboard(changed).result.current.resumeBanner).toBe('conflict')
  })

  // The list's copy, drawn until the read behind it lands.
  it('sees no change in a copy older than the one the draft began on', () => {
    const { result, unmount } = renderWithDashboard(changed)
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))
    unmount()

    const { result: reopened } = renderWithDashboard(opened)
    expect(reopened.current.resumeBanner).toBe('resume')
    act(() => reopened.current.resumeEditing())
    expect(reopened.current.storedDraft?.viewSnapshot.updateTime).toEqual(changedAt)
  })

  it('takes its own save, read before the answer to it lands, for no change', async () => {
    const error = vi.spyOn(toast, 'error')
    let answer = (_: unknown) => {}
    upsert.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const read = { current: (_: Dashboard) => {} }
    const { result } = renderHook(
      () => {
        const [current, setCurrent] = useState<Dashboard | null>(opened)
        read.current = setCurrent
        return useDashboardEditor({ dashboardId: dashboard.id, dashboard: current, setDashboard: setCurrent })
      },
      { wrapper: ({ children }: { children: ReactNode }) => <Provider store={createStore()}>{children}</Provider> },
    )
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: changed.displayName }))
    act(() => void result.current.handleSave())
    act(() => read.current(changed))
    expect(result.current.mode).toBe('edit')

    await act(async () => answer({ dashboard: changed }))
    expect(result.current.mode).toBe('view')
    expect(result.current.resumeBanner).toBe('none')
    expect(error).not.toHaveBeenCalled()
  })

  it('adds back a tile deleted since, once resumed', async () => {
    upsert.mockRejectedValueOnce(refusedBecause('DASHBOARD_CHANGED', Code.FailedPrecondition))
    get.mockResolvedValue({ dashboard: create(DashboardSchema, { ...changed, tiles: dashboard.tiles.slice(0, 1) }) })
    const { result } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))
    await act(() => result.current.handleSave())

    act(() => result.current.resumeEditing())
    await act(() => result.current.handleSave())

    expect(sent(1).tiles.map(tile => tile.id)).toEqual(['t1', ''])
  })

  it('keeps editing, and says the dashboard changed, when the change cannot be read', async () => {
    const error = vi.spyOn(toast, 'error')
    upsert.mockRejectedValueOnce(refusedBecause('DASHBOARD_CHANGED', Code.FailedPrecondition))
    get.mockRejectedValue(new ConnectError('HTTP 503', Code.Unavailable))
    const { result } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))

    await act(() => result.current.handleSave())

    expect(result.current.mode).toBe('edit')
    expect(result.current.storedDraft?.draft.displayName).toBe('Sales')
    expect(error).toHaveBeenCalledWith('This dashboard changed since you started editing. Reload it to see the change.')
  })

  it('reads nothing again after another refusal', async () => {
    upsert.mockRejectedValueOnce(refusedBecause('SOMETHING_ELSE', Code.FailedPrecondition))
    const { result } = renderWithDashboard()
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))

    await act(() => result.current.handleSave())

    expect(get).not.toHaveBeenCalled()
    expect(result.current.mode).toBe('edit')
  })
})

describe("a tile the server can't read", () => {
  // Purchases is stored whole, whatever the server that read it knows. A tile comes with a description, empty or not.
  const readAt = (minute: number) => {
    const read = clone(DashboardSchema, dashboard)
    read.updateTime = timestampFromDate(new Date(Date.UTC(2026, 11, 21, 9, minute)))
    for (const tile of read.tiles) tile.description = ''
    return read
  }
  const partlyReadAt = (minute: number) => {
    const read = readAt(minute)
    read.tiles[1].content = { case: 'unreadable', value: create(UnreadableTileContentSchema) }
    return read
  }

  const openOn = (read: Dashboard, store = createStore()) =>
    renderHook(({ read }) => useDashboardEditor({ dashboardId: 'd1', dashboard: read, setDashboard: vi.fn() }), {
      initialProps: { read },
      wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
    })
  type Editor = ReturnType<typeof openOn>['result']
  const purchases = ({ current }: Editor) => {
    const tile = current.effectiveDashboard?.tiles.find(({ id }) => id === 't2')
    return tile && [tile.displayName, tile.description, tile.content.case]
  }
  const sentTiles = () => (upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest).tiles
  const asTable = { viewMode: DashboardTileViewMode.TABLE }
  const drawnAs = ({ current }: Editor) => current.effectiveDashboard?.tiles[1].viewMode

  it('goes back as one with a save, after a change to it was undone too', async () => {
    const { result } = openOn(partlyReadAt(0))
    act(() => result.current.enterEditMode({ tileId: 't2' }))
    act(() => result.current.patchSelectedTile({ displayName: 'Orders' }))
    act(() => result.current.setTileWidth('t2', 12))
    act(() => result.current.undo())
    await act(() => result.current.handleSave())

    expect(toJson(DashboardTileInputSchema, sentTiles()[1])).toMatchObject({
      id: 't2',
      displayName: 'Orders',
      position: { x: 0, y: 18, w: 36, h: 18 },
      unreadable: {},
    })
  })

  it('has no duplicate', () => {
    const { result } = openOn(partlyReadAt(0))
    act(() => result.current.enterEditMode({ tileId: 't2' }))
    act(
      () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', metaKey: true, bubbles: true })),
    )
    expect(result.current.effectiveDashboard?.tiles).toHaveLength(2)
    expect(result.current.canUndo).toBe(false)
    expect(result.current.selectedTileId).toBe('t2')
  })

  // The read behind the list's copy lands, from a server that reads other tiles than the one the copy came from.
  it.each([
    ['can read by now', partlyReadAt(0), readAt(0), 'insight'],
    ['can no longer read', readAt(0), partlyReadAt(0), 'unreadable'],
  ])('is in an edit, and in its undo, as the server %s, under the name it was given', (_, copy, read, content) => {
    const error = vi.spyOn(toast, 'error')
    const { result, rerender } = openOn(copy)
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', { displayName: 'Orders' }))
    act(() => result.current.handlePatchTile('t1', { viewMode: DashboardTileViewMode.TABLE }))
    act(() => result.current.handlePatchTile('t2', { description: 'Paid' }))
    act(() => result.current.undo())
    rerender({ read })
    expect(result.current.mode).toBe('edit')
    expect(error).not.toHaveBeenCalled()
    expect(purchases(result)).toEqual(['Orders', '', content])
    expect(result.current.effectiveDashboard?.tiles[0].viewMode).toBe(DashboardTileViewMode.TABLE)
    expect(result.current.dirtyCount).toBe(2)

    act(() => result.current.redo())
    expect(purchases(result)).toEqual(['Orders', 'Paid', content])
    for (let step = 0; step < 3; step++) act(() => result.current.undo())
    expect(purchases(result)).toEqual(['Purchases', '', content])
    expect(result.current.dirtyCount).toBe(0)
  })

  // The draft is both tabs', and one of them can still show what another server read. Each bringing it back to its own
  // reading, they would write it in turn without end.
  it("is left as another tab's answer has it, once that tab wrote the draft", () => {
    const store = createStore()
    const { result } = openOn(readAt(0), store)
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t1', { displayName: 'Trials' }))
    const draft = clone(DashboardSchema, partlyReadAt(0))
    draft.tiles[0].displayName = 'Trials'
    act(() => store.set(draftAtomFamily('d1'), { draft, viewSnapshot: partlyReadAt(0), startedAt: 1 }))
    expect(result.current.mode).toBe('edit')
    expect(purchases(result)).toEqual(['Purchases', '', 'unreadable'])
  })

  // This tab's steps are from before that tab wrote the draft.
  it.each([
    ['unreadable', readAt(0), partlyReadAt(0)],
    ['insight', partlyReadAt(0), readAt(0)],
  ])("is %s as another tab's answer has it, through undo, redo and a save", async (content, mine, theirs) => {
    const store = createStore()
    const { result } = openOn(mine, store)
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', { displayName: 'Orders' }))
    act(() => result.current.handlePatchTile('t1', { displayName: 'Trials' }))
    act(() => result.current.undo())
    const draft = clone(DashboardSchema, theirs)
    draft.tiles[1].displayName = 'Orders'
    act(() => store.set(draftAtomFamily('d1'), { draft, viewSnapshot: theirs, startedAt: 1 }))

    act(() => result.current.undo())
    expect(purchases(result)).toEqual(['Purchases', '', content])
    act(() => result.current.redo())
    act(() => result.current.redo())
    expect(purchases(result)).toEqual(['Orders', '', content])
    expect(result.current.effectiveDashboard?.tiles[0].displayName).toBe('Trials')
    await act(() => result.current.handleSave())
    expect(sentTiles()[1].content.case).toBe(content)
  })

  it('keeps an undone change to its chart for when the server can read it again', () => {
    const { result, rerender } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', asTable))
    act(() => result.current.undo())
    rerender({ read: partlyReadAt(0) })
    expect(purchases(result)).toEqual(['Purchases', '', 'unreadable'])
    rerender({ read: readAt(0) })
    act(() => result.current.redo())
    expect(drawnAs(result)).toBe(DashboardTileViewMode.TABLE)
  })

  it('is in a draft resumed later as the server reads it then, at the width it was given', () => {
    const { result, unmount } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.setTileWidth('t2', 12))
    unmount()

    const { result: later } = openOn(partlyReadAt(0))
    expect([later.current.resumeBanner, later.current.resumeDrops]).toEqual(['resume', false])
    act(() => later.current.resumeEditing())
    expect(purchases(later)).toEqual(['Purchases', '', 'unreadable'])
    expect(later.current.effectiveDashboard?.tiles[1].position?.w).toBe(72)
    expect(later.current.dirtyCount).toBe(1)
  })

  it('is in a draft resumed over a newer version as that one has it', () => {
    const { result, unmount } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', { displayName: 'Orders' }))
    unmount()

    const { result: later } = openOn(partlyReadAt(1))
    expect([later.current.resumeBanner, later.current.resumeDrops]).toEqual(['conflict', false])
    act(() => later.current.resumeEditing())
    expect(purchases(later)).toEqual(['Orders', '', 'unreadable'])
  })

  // A server that can't read a chart would refuse a new version of it, or drop what it doesn't know of it, so only the
  // stored one can be kept.
  it.each([
    ['resume', 'the same version', partlyReadAt(0)],
    ['conflict', 'a newer version', partlyReadAt(1)],
  ])('asks, under the %s banner, before a draft loses a change to its chart on %s', (banner, _, read) => {
    const { result, unmount } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', { displayName: 'Orders' }))
    act(() => result.current.handlePatchTile('t2', asTable))
    unmount()

    const { result: later } = openOn(read)
    expect([later.current.resumeBanner, later.current.resumeDrops]).toEqual([banner, true])
    expect(later.current.storedDraft?.draft.tiles[1].viewMode).toBe(DashboardTileViewMode.TABLE)
    act(() => later.current.resumeEditing())
    expect(later.current.mode).toBe('edit')
    expect(purchases(later)).toEqual(['Orders', '', 'unreadable'])
    expect(later.current.dirtyCount).toBe(1)
  })

  it('ends an edit that changed its chart, which is resumed whole once the server can read it again', () => {
    const error = vi.spyOn(toast, 'error')
    const { result, rerender } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', asTable))
    rerender({ read: partlyReadAt(0) })
    expect([result.current.mode, result.current.resumeDrops]).toEqual(['view', true])
    expect(error).toHaveBeenCalledExactlyOnceWith("A chart you edited can't be shown right now. Your edits are kept.")

    rerender({ read: readAt(0) })
    expect([result.current.resumeBanner, result.current.resumeDrops]).toEqual(['resume', false])
    act(() => result.current.resumeEditing())
    expect(drawnAs(result)).toBe(DashboardTileViewMode.TABLE)
  })

  // The list's copy can be older than the draft, until the read behind it lands.
  it('loses no change to its chart to an older copy', () => {
    const { result, unmount } = openOn(readAt(1))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', asTable))
    unmount()

    const { result: later, rerender } = openOn(partlyReadAt(0))
    expect([later.current.resumeBanner, later.current.resumeDrops]).toEqual(['resume', false])
    act(() => later.current.resumeEditing())
    expect(drawnAs(later)).toBe(DashboardTileViewMode.TABLE)
    rerender({ read: partlyReadAt(1) })
    expect([later.current.mode, later.current.resumeDrops]).toEqual(['view', true])
  })

  it('leaves an edit that changed its chart alone while it is being saved', async () => {
    const error = vi.spyOn(toast, 'error')
    let answer = (_: unknown) => {}
    upsert.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const { result, rerender } = openOn(readAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t2', asTable))
    act(() => void result.current.handleSave())
    rerender({ read: partlyReadAt(0) })
    expect(result.current.mode).toBe('edit')

    await act(async () => answer({ dashboard: readAt(1) }))
    expect([result.current.mode, result.current.resumeBanner]).toEqual(['view', 'none'])
    expect(error).not.toHaveBeenCalled()
  })

  // A tab left open since before a release drops what it doesn't know of a draft, and writes it back without.
  it.each([
    ['insight', readAt(0)],
    ['unreadable', partlyReadAt(0)],
  ])('is saved as %s from a draft that an older tab left it without content in', async (content, read) => {
    const viewSnapshot = readAt(0)
    viewSnapshot.tiles[1].content = { case: undefined }
    const draft = clone(DashboardSchema, viewSnapshot)
    draft.tiles[1].displayName = 'Orders'
    const store = createStore()
    store.set(draftAtomFamily('d1'), { draft, viewSnapshot, startedAt: 1 })

    const { result } = openOn(read, store)
    act(() => result.current.resumeEditing())
    expect(result.current.dirtyCount).toBe(1)
    await act(() => result.current.handleSave())
    expect([sentTiles()[1].displayName, sentTiles()[1].content.case]).toEqual(['Orders', content])
  })

  // The server keeps what it can't read only while the tile is stored.
  it("isn't added back to a draft once it is deleted", async () => {
    const { result, unmount } = openOn(partlyReadAt(0))
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Sales' }))
    unmount()

    const without = readAt(1)
    without.tiles.pop()
    const { result: later } = openOn(without)
    act(() => later.current.resumeEditing())
    await act(() => later.current.handleSave())
    expect(sentTiles().map(tile => tile.id)).toEqual(['t1'])
  })
})

describe('a viewer', () => {
  const asViewer = (demo: boolean) => {
    const store = createStore()
    store.set(activeOrgAtom as never, { id: 'o1', role: OrgRole.VIEWER })
    store.set(isDemoSessionAtom, demo)
    return renderEditor(store)
  }

  it('stays out of edit mode outside the demo', () => {
    const { result } = asViewer(false)
    act(() => result.current.enterEditMode())
    expect(result.current.mode).toBe('view')
  })

  it('edits a board in the demo, and never sends it', async () => {
    const { result } = asViewer(true)
    act(() => result.current.enterEditMode())
    act(() => result.current.patchDraftMeta({ displayName: 'Mine' }))
    expect(result.current.mode).toBe('edit')
    expect(result.current.canSave).toBe(false)

    const info = vi.spyOn(toast, 'info')
    await act(() => result.current.handleSave())

    expect(upsert).not.toHaveBeenCalled()
    expect(result.current.mode).toBe('edit')
    expect(info).toHaveBeenCalledWith("The demo doesn't keep changes")
  })
})

describe('the last change', () => {
  const moved = {
    lg: [
      { i: 't1', x: 0, y: 18, w: 36, h: 18 },
      { i: 't2', x: 0, y: 0, w: 36, h: 18 },
    ],
  }

  it('names a drag, counts it once for every tile it pushed, and says what Undo and Redo did', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.handleLayoutsChange(moved, { kind: 'move', tileId: 't2' }))
    expect(result.current.dirtyCount).toBe(1)
    expect(result.current.lastChange).toMatchObject({ label: 'Moved Purchases', undone: false })

    act(() => result.current.undo())
    expect(result.current.dirtyCount).toBe(0)
    expect(result.current.lastChange).toMatchObject({ label: 'Moved Purchases', undone: true })

    act(() => result.current.redo())
    expect(result.current.lastChange).toMatchObject({ label: 'Moved Purchases', undone: false })
  })

  it('takes no step for a drop that changes nothing', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.handleLayoutsChange(moved, { kind: 'move', tileId: 't2' }))
    act(() => result.current.handleLayoutsChange(moved, { kind: 'move', tileId: 't1' }))
    expect(result.current.lastChange).toMatchObject({ label: 'Moved Purchases' })

    act(() => result.current.undo())
    expect(result.current.canUndo).toBe(false)
  })

  it('takes back a Data column edit, and seeds the column again from what it restored', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.handlePatchTile('t1', { displayName: 'Trials' }))
    const sum = trendSpec('purchase', AggregationType.SUM, 'amount')
    act(() => result.current.selectTile('t2'))
    act(() =>
      result.current.patchSelectedTile({
        content: { case: 'insight', value: create(InsightTileContentSchema, { spec: sum }) },
      }),
    )
    expect(result.current.lastChange).toMatchObject({ label: 'Edited Purchases', undone: false })
    const rewinds = result.current.rewinds

    act(() => result.current.undo())

    const tiles = result.current.effectiveDashboard?.tiles ?? []
    expect(tiles.find(tile => tile.id === 't1')?.displayName).toBe('Trials')
    const purchases = tiles.find(tile => tile.id === 't2')?.content
    expect(purchases?.case === 'insight' ? purchases.value.spec : undefined).toEqual(
      trendSpec('purchase', AggregationType.TOTAL),
    )
    expect(result.current.rewinds).toBe(rewinds + 1)
  })

  it('names a deleted tile', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    act(() => result.current.removeSelectedTile())
    expect(result.current.lastChange).toMatchObject({ label: 'Deleted Signups', undone: false })
  })
})

describe('starting from a dashboard template', () => {
  const template = {
    id: 'test',
    displayName: msg`Product overview`,
    description: msg`Who uses the product`,
    icon: TILE_TEMPLATES[0].icon,
    tiles: () =>
      [36, 36, 72].map(w => {
        const tile = textNote.build(buildTemplateContext(null))
        tile.position = create(GridPositionSchema, { w, h: 18 })
        return tile
      }),
  }
  const start = (displayName: string, before?: (editor: ReturnType<typeof useDashboardEditor>) => void) => {
    const empty = create(DashboardSchema, { id: 'd1', displayName })
    const editor = renderHook(() =>
      useDashboardEditor({ dashboardId: 'd1', dashboard: empty, setDashboard: vi.fn() }),
    ).result
    act(() => editor.current.enterEditMode())
    act(() => before?.(editor.current))
    act(() => editor.current.handleSelectDashboardTemplate(template))
    return editor
  }

  it('fills two tiles a row, names an unnamed dashboard, and goes in one undo', () => {
    const editor = start('Untitled dashboard')
    expect(editor.current.effectiveDashboard?.tiles.map(({ position }) => [position?.x, position?.y])).toEqual([
      [0, 0],
      [36, 0],
      [0, 19],
    ])
    expect(editor.current.effectiveDashboard?.displayName).toBe('Product overview')
    act(() => editor.current.undo())
    expect(editor.current.effectiveDashboard).toMatchObject({ displayName: 'Untitled dashboard', tiles: [] })
  })

  it('closes a tile picker opened on the empty board', () => {
    expect(start('Untitled dashboard', editor => editor.openPicker()).current.showPicker).toBe(false)
  })

  it('leaves a name someone gave', () => {
    expect(start('Q4 goals').current.effectiveDashboard?.displayName).toBe('Q4 goals')
  })
})

describe('importing a dashboard', () => {
  const sales = create(DashboardsServiceUpsertRequestSchema, {
    displayName: 'Sales',
    description: 'How the shop does',
    defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
    defaultGranularity: Granularity.WEEK,
    tiles: ['Orders', 'Refunds'].map((displayName, i) => ({
      displayName,
      position: { x: 0, y: i * 9, w: 36, h: 9 },
      content: { case: 'markdown' as const, value: { body: 'Launch on Monday' } },
    })),
  })
  const { displayName, description, defaultTimeRange, defaultGranularity } = sales
  const untitled = 'Untitled dashboard'
  const start = (
    before?: (editor: ReturnType<typeof useDashboardEditor>) => void,
    { store = createStore(), source = sales, empty = create(DashboardSchema, { displayName: untitled }) } = {},
  ) => {
    const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
    const editor = renderHook(
      () => useDashboardEditor({ dashboardId: 'd1', dashboard: empty, setDashboard: vi.fn(), fresh: !empty.id }),
      { wrapper },
    ).result
    if (empty.id) act(() => editor.current.enterEditMode())
    act(() => before?.(editor.current))
    act(() => editor.current.importDashboard(source, source.tiles))
    return editor
  }

  it('brings all of it to a new dashboard, and goes in one undo', () => {
    const editor = start()
    expect(editor.current.effectiveDashboard).toMatchObject({
      displayName,
      description,
      defaultTimeRange,
      defaultGranularity,
    })
    expect(editor.current.effectiveDashboard?.tiles.map(tile => [tile.displayName, tile.position?.y])).toEqual([
      ['Orders', 0],
      ['Refunds', 9],
    ])
    expect(editor.current.lastChange).toMatchObject({ label: 'Imported Sales' })
    act(() => editor.current.undo())
    expect(editor.current.effectiveDashboard).toMatchObject({ displayName: untitled, tiles: [] })
    expect(editor.current.dirtyCount).toBe(0)
  })

  // The server stores these where none was picked, so nobody can tell them from a choice.
  it('leaves a saved dashboard its own time range', () => {
    const own = { defaultTimeRange: TimeRangePreset.LAST_30_DAYS, defaultGranularity: Granularity.DAY }
    const source = create(DashboardsServiceUpsertRequestSchema, {
      ...sales,
      defaultTimeRange: TimeRangePreset.LAST_90_DAYS,
    })
    const editor = start(undefined, {
      source,
      empty: create(DashboardSchema, { id: 'd1', displayName: untitled, ...own }),
    })
    expect(editor.current.effectiveDashboard).toMatchObject({ displayName, description, ...own })
    expect(editor.current.effectiveDashboard?.tiles).toHaveLength(2)
  })

  it('leaves what someone filled in', () => {
    const own = { displayName: 'Q4 goals', description: 'For Monday', defaultTimeRange: TimeRangePreset.LAST_7_DAYS }
    const editor = start(({ patchDraftMeta }) => patchDraftMeta(own))
    expect(editor.current.effectiveDashboard).toMatchObject({ ...own, defaultGranularity })
    expect(editor.current.effectiveDashboard?.tiles).toHaveLength(2)
  })

  it('takes a description someone emptied again for none', () => {
    const editor = start(({ patchDraftMeta }) => patchDraftMeta({ description: '\n' }))
    expect(editor.current.effectiveDashboard?.description).toBe(description)
  })

  it('brings its name when it has no tiles', () => {
    const editor = start(undefined, { source: create(DashboardsServiceUpsertRequestSchema, { displayName }) })
    expect(editor.current.effectiveDashboard).toMatchObject({ displayName, tiles: [] })
  })

  it('is called a copy where the project has one of its name', async () => {
    const store = createStore()
    list.mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd7', displayName })] })
    await store.set(fetchDashboardsAtom)
    expect(start(undefined, { store }).current.effectiveDashboard?.displayName).toBe('Copy of Sales')
  })

  it('closes a tile picker opened on the empty board', () => {
    expect(start(({ openPicker }) => openPicker()).current.showPicker).toBe(false)
  })
})

describe('adding a tile between rows', () => {
  it('puts it on the line it was asked for, under the rows above and over the rest', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() =>
      result.current.openInsertAt(
        18,
        new Map([
          ['t1', 0],
          ['t2', 18],
        ]),
      ),
    )
    expect(result.current.insertAt).toBe(18)
    act(() => result.current.handleSelectTemplate(textNote))

    const tiles = result.current.effectiveDashboard?.tiles ?? []
    const added = tiles.at(-1)
    const height = added?.position?.h ?? 0
    expect(added?.position?.y).toBe(18)
    expect(tiles.find(tile => tile.id === 't1')?.position?.y ?? 0).toBe(0)
    expect(tiles.find(tile => tile.id === 't2')?.position?.y).toBe(18 + height)
    expect(result.current.insertAt).toBeNull()
    expect(result.current.dirtyCount).toBe(1)
  })

  it('closes the picker on a drag or an undo, whose rows the line was read from', () => {
    const { result } = renderEditor()
    const rows = new Map([
      ['t1', 0],
      ['t2', 18],
    ])
    const swapped = {
      lg: [
        { i: 't1', x: 0, y: 18, w: 36, h: 18 },
        { i: 't2', x: 0, y: 0, w: 36, h: 18 },
      ],
    }
    act(() => result.current.enterEditMode())
    act(() => result.current.openInsertAt(18, rows))
    act(() => result.current.handleLayoutsChange(swapped, { kind: 'move', tileId: 't2' }))
    expect(result.current.insertAt).toBeNull()

    act(() => result.current.openInsertAt(18, rows))
    act(() => result.current.undo())
    expect(result.current.insertAt).toBeNull()
  })

  const rows = new Map([
    ['t1', 0],
    ['t2', 18],
  ])

  it("closes the picker when another tab's edit moves the rows its line was read off", () => {
    const store = createStore()
    const { result } = renderEditor(store)
    act(() => result.current.enterEditMode())
    act(() => result.current.openInsertAt(18, rows))

    const draftAtom = draftAtomFamily(dashboard.id)
    const stored = store.get(draftAtom)
    if (!stored) throw new Error('No draft')
    const moved = stored.draft.tiles.map(tile => ({ ...tile, position: { ...tile.position, y: 40 } }))
    act(() => store.set(draftAtom, { ...stored, draft: { ...stored.draft, tiles: moved } as typeof dashboard }))

    expect(result.current.insertAt).toBeNull()
  })

  it('starts the next session without the picker when another tab ended this one', () => {
    const store = createStore()
    const { result } = renderEditor(store)
    act(() => result.current.enterEditMode())
    act(() => result.current.openInsertAt(18, rows))

    act(() => store.set(draftAtomFamily(dashboard.id), null))
    expect(result.current.mode).toBe('view')
    act(() => result.current.enterEditMode())

    expect(result.current.insertAt).toBeNull()
  })
})

describe('deleting a tile', () => {
  it('removes it at once, and its toast takes it back', () => {
    const message = vi.spyOn(toast, 'message')
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    act(() => result.current.removeTile('t1'))

    expect(result.current.effectiveDashboard?.tiles.map(tile => tile.id)).toEqual(['t2'])
    expect(result.current.selectedTileId).toBeNull()
    expect(message).toHaveBeenCalledWith('Deleted Signups', expect.anything())

    act(() => undoOf(message)())
    expect(result.current.effectiveDashboard?.tiles.map(tile => tile.id)).toEqual(['t1', 't2'])
  })

  it("leaves a later change alone, which the toast's Undo would otherwise take back", () => {
    const message = vi.spyOn(toast, 'message')
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.removeTile('t1'))
    act(() => result.current.handlePatchTile('t2', { displayName: 'Orders' }))

    act(() => undoOf(message)())
    const tiles = result.current.effectiveDashboard?.tiles ?? []
    expect(tiles.map(tile => [tile.id, tile.displayName])).toEqual([['t2', 'Orders']])
  })

  it("leaves another tab's later change alone too", () => {
    const message = vi.spyOn(toast, 'message')
    const store = createStore()
    const { result } = renderEditor(store)
    act(() => result.current.enterEditMode())
    act(() => result.current.removeTile('t1'))

    const draftAtom = draftAtomFamily(dashboard.id)
    const stored = store.get(draftAtom)
    if (!stored) throw new Error('No draft')
    const renamed = stored.draft.tiles.map(tile => ({ ...tile, displayName: 'Orders' }))
    act(() => store.set(draftAtom, { ...stored, draft: { ...stored.draft, tiles: renamed } as typeof dashboard }))

    act(() => undoOf(message)())
    const tiles = result.current.effectiveDashboard?.tiles ?? []
    expect(tiles.map(tile => [tile.id, tile.displayName])).toEqual([['t2', 'Orders']])
  })
})

describe('placing a new tile', () => {
  const position = (result: ReturnType<typeof renderEditor>['result'], id?: string) => {
    const tiles = result.current.effectiveDashboard?.tiles ?? []
    const { x, y, w, h } = (id ? tiles.find(tile => tile.id === id) : tiles.at(-1))?.position ?? {}
    return { x, y, w, h }
  }

  it('puts a duplicate beside the tile it copies', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    const signups = result.current.effectiveDashboard?.tiles[0]
    if (!signups) throw new Error('No tile')
    act(() => result.current.duplicateTile(signups))
    expect(position(result)).toEqual({ x: 36, y: 0, w: 36, h: 18 })
  })

  it('puts a tile from the picker beside the tile selected when it opened, or since', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    act(() => result.current.openPicker())
    expect(result.current.selectedTileId).toBeNull()
    act(() => result.current.handleSelectTemplate(textNote))
    expect(position(result)).toMatchObject({ x: 36, y: 0 })

    act(() => result.current.undo())
    act(() => result.current.selectTile('t2'))
    act(() => result.current.openPicker())
    act(() => result.current.selectTile('t1'))
    act(() => result.current.handleSelectTemplate(textNote))
    expect(position(result)).toMatchObject({ x: 36, y: 0 })
  })

  // The board packs upward, so room beside Purchases would draw the tile beside Signups.
  it('puts it below every tile when the room beside its tile would let it rise', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t2'))
    act(() => result.current.openPicker())
    act(() => result.current.handleSelectTemplate(textNote))
    expect(position(result)).toMatchObject({ x: 0, y: 37 })
  })

  it('sets a preset width, moving the tile in from the edge', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.setTileWidth('t1', 12))
    expect(position(result, 't1')).toEqual({ x: 0, y: 0, w: 72, h: 18 })
    expect(result.current.lastChange).toMatchObject({ label: 'Resized Signups' })
  })
})

describe('pasting tiles', () => {
  const note = (displayName: string, y = 0) =>
    create(DashboardTileInputSchema, {
      displayName,
      position: { x: 0, y, w: 36, h: 9 },
      content: { case: 'markdown', value: { body: 'Launch on Monday' } },
    })
  const tiles = (result: ReturnType<typeof renderEditor>['result']) => result.current.effectiveDashboard?.tiles ?? []
  const placed = (result: ReturnType<typeof renderEditor>['result']) =>
    tiles(result).map(({ displayName, position }) => [displayName, position?.x, position?.y])

  it('starts an edit from view mode, with the tile selected under a name of its own', () => {
    const { result } = renderEditor()
    act(() => result.current.pasteTiles([note('signups')]))
    expect(result.current.mode).toBe('edit')
    const [, , added] = tiles(result)
    expect(added.displayName).toBe('signups (2)')
    expect(result.current.selectedTileId).toBe(added.id)
    expect(result.current.lastChange).toMatchObject({ label: 'Pasted signups (2)' })
    act(() => result.current.undo())
    expect(tiles(result).map(({ id }) => id)).toEqual(['t1', 't2'])
  })

  it('keeps how a tile is drawn', () => {
    const look = {
      viewMode: DashboardTileViewMode.KPI,
      compare: ComparePeriod.PRIOR,
      thresholds: [create(ThresholdRuleSchema, { operator: ThresholdRule_Operator.GTE, value: 10 })],
      header: create(TileHeaderSchema, { icon: '🚀' }),
      visualization: create(VisualizationOptionsSchema, { logScale: true }),
    }
    const { result } = renderEditor()
    act(() => result.current.pasteTiles([{ ...note('Launch'), ...look }]))
    expect(tiles(result).at(-1)).toMatchObject(look)
  })

  it('puts one tile beside the selected one', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode({ tileId: 't1' }))
    act(() => result.current.pasteTiles([note('Launch')]))
    expect(placed(result).at(-1)).toEqual(['Launch', 36, 0])
  })

  it('puts several below the rest as they were arranged, in one step and with none selected', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode({ tileId: 't1' }))
    act(() => result.current.pasteTiles([note('Launch'), note('Purchases', 9)]))
    expect(placed(result).slice(2)).toEqual([
      ['Launch', 0, 37],
      ['Purchases (2)', 0, 46],
    ])
    expect(result.current.selectedTileId).toBeNull()
    expect(result.current.highlightTileId).toBe(tiles(result)[2].id)
    expect(result.current.lastChange).toMatchObject({ label: 'Pasted 2 tiles' })
    act(() => result.current.undo())
    expect(tiles(result)).toHaveLength(2)
  })

  it('takes none that would make more than a dashboard holds', () => {
    const { result } = renderEditor()
    expect(result.current.incomingBlockedReason(98)).toBeUndefined()
    expect(result.current.incomingBlockedReason(99)).toBe('A dashboard holds at most 100 tiles.')
  })

  // An edit keeps a draft from its first moment on. After a reload, that is the board as an older version knew it.
  it('offers no draft without a change, however old it is', () => {
    const store = createStore()
    const newer = create(DashboardSchema, { ...dashboard, updateTime: timestampFromDate(new Date(2)) })
    for (const viewSnapshot of [dashboard, { ...newer, updateTime: timestampFromDate(new Date(1)) }]) {
      act(() => store.set(draftAtomFamily(dashboard.id), { draft: viewSnapshot, viewSnapshot, startedAt: 1 }))
      const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
      const shown = viewSnapshot === dashboard ? dashboard : newer
      const { result } = renderHook(
        () => useDashboardEditor({ dashboardId: dashboard.id, dashboard: shown, setDashboard: vi.fn() }),
        { wrapper },
      )
      expect(result.current.resumeBanner).toBe('none')
      expect(result.current.incomingBlockedReason(1)).toBeUndefined()
    }
  })

  // Starting an edit would throw the kept one away.
  it('takes none while a draft waits to be resumed', () => {
    const store = createStore()
    const draft = create(DashboardSchema, { ...dashboard, displayName: 'Unsaved' })
    store.set(draftAtomFamily(dashboard.id), { draft, viewSnapshot: dashboard, startedAt: 1 })
    const { result } = renderEditor(store)
    expect(result.current.incomingBlockedReason(1)).toBe('Resume or discard your unsaved edits first.')
  })
})

// Another tab's change is in the storage at once, but this one hears of it a moment later.
describe('a draft that another tab has just changed', () => {
  const stored = () => localStorage.getItem(`pug:dashboard-draft:${dashboard.id}`)
  const changeElsewhere = () => {
    const draft = create(DashboardSchema, { ...dashboard, displayName: 'Unsaved' })
    createStore().set(draftAtomFamily(dashboard.id), { draft, viewSnapshot: dashboard, startedAt: 1 })
    expect(stored()).toContain('Unsaved')
    return stored()
  }
  const source = create(DashboardsServiceUpsertRequestSchema, {
    displayName: 'Sales',
    tiles: [{ displayName: 'Orders', content: { case: 'markdown', value: { body: 'Launch on Monday' } } }],
  })

  it.each<[string, (editor: ReturnType<typeof useDashboardEditor>) => void]>([
    ['Edit', editor => editor.enterEditMode()],
    ['a paste', editor => editor.pasteTiles(source.tiles)],
    ['an import', editor => editor.importDashboard(source, source.tiles)],
  ])('is offered on %s, which changes nothing', (_, start) => {
    const { result } = renderEditor()
    const changed = changeElsewhere()
    act(() => start(result.current))
    expect([result.current.mode, result.current.resumeBanner]).toEqual(['view', 'resume'])
    expect(stored()).toBe(changed)
    act(() => result.current.resumeEditing())
    expect(result.current.effectiveDashboard?.displayName).toBe('Unsaved')
  })

  // Opened from the list, a board without tiles goes right into an edit.
  it('is offered on a board that would open in an edit', () => {
    const changed = changeElsewhere()
    const store = createStore()
    store.set(pendingEditDashboardIdAtom, dashboard.id)
    const { result } = renderEditor(store)
    expect([result.current.mode, result.current.resumeBanner]).toEqual(['view', 'resume'])
    expect(stored()).toBe(changed)
    expect(store.get(pendingEditDashboardIdAtom)).toBeNull()
  })
})

describe('editor keys', () => {
  const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }
  const ids = (result: ReturnType<typeof renderEditor>['result']) =>
    (result.current.effectiveDashboard?.tiles ?? []).map(tile => tile.id)

  it('moves the selected tile past its neighbour, one undo step for a burst of presses', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t2'))
    press('ArrowUp')
    const y = (id: string) => result.current.effectiveDashboard?.tiles.find(tile => tile.id === id)?.position?.y
    expect([y('t2'), y('t1')]).toEqual([0, 18])
    expect(result.current.lastChange).toMatchObject({ label: 'Moved Purchases' })
    press('ArrowRight')
    act(() => result.current.undo())
    expect([y('t2'), y('t1')]).toEqual([18, 0])
  })

  it('widens the selected tile with Shift, and leaves the arrows to the page with none selected', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    expect(press('ArrowDown').defaultPrevented).toBe(false)
    act(() => result.current.selectTile('t1'))
    press('ArrowRight', { shiftKey: true })
    expect(result.current.effectiveDashboard?.tiles[0]?.position?.w).toBe(42)
  })

  it('deletes and duplicates the selected tile', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    press('d', { metaKey: true })
    expect(ids(result)).toHaveLength(3)
    act(() => result.current.selectTile('t1'))
    press('Delete')
    expect(ids(result)).not.toContain('t1')
  })

  it('leaves every key to a field that has focus', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    const field = document.createElement('input')
    document.body.append(field)
    expect(press('Backspace', {}, field).defaultPrevented).toBe(false)
    press('ArrowLeft', {}, field)
    press('?', { shiftKey: true }, field)
    expect(ids(result)).toEqual(['t1', 't2'])
    expect(result.current.shortcutsOpen).toBe(false)
    field.remove()
  })

  it('leaves the keys to the page once the selected tile is undone away', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t1'))
    press('d', { metaKey: true })
    press('z', { metaKey: true })
    expect(ids(result)).toEqual(['t1', 't2'])
    expect(press('ArrowDown').defaultPrevented).toBe(false)
    expect(press('Backspace').defaultPrevented).toBe(false)
  })

  it('leaves the keys to an open menu', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode())
    act(() => result.current.selectTile('t2'))
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('div')
    item.setAttribute('role', 'menuitem')
    menu.append(item)
    document.body.append(menu)
    press('ArrowUp', {}, item)
    press('Delete', {}, item)
    expect(result.current.effectiveDashboard?.tiles.map(tile => [tile.id, tile.position?.y])).toEqual([
      ['t1', 0],
      ['t2', 18],
    ])
    menu.remove()
  })

  it('lists the shortcuts on ?, and edits the dashboard on E from view mode', () => {
    const { result } = renderEditor()
    press('e')
    expect(result.current.mode).toBe('edit')
    press('?', { shiftKey: true })
    expect(result.current.shortcutsOpen).toBe(true)
  })

  it('takes no E typed into a field, or while a draft waits to be resumed', () => {
    const field = document.createElement('input')
    document.body.append(field)
    const { result, unmount } = renderEditor()
    press('e', {}, field)
    expect(result.current.mode).toBe('view')
    field.remove()
    unmount()

    const store = createStore()
    const draft = create(DashboardSchema, { ...dashboard, displayName: 'Unsaved' })
    store.set(draftAtomFamily(dashboard.id), { draft, viewSnapshot: dashboard, startedAt: 1 })
    const waiting = renderEditor(store).result
    expect(waiting.current.resumeBanner).toBe('resume')
    press('e')
    expect(waiting.current.mode).toBe('view')
    expect(store.get(draftAtomFamily(dashboard.id))?.draft.displayName).toBe('Unsaved')
  })

  it('opens edit mode on a tile, selected', () => {
    const { result } = renderEditor()
    act(() => result.current.enterEditMode({ tileId: 't2' }))
    expect(result.current.mode).toBe('edit')
    expect(result.current.selectedTileId).toBe('t2')
  })
})
