import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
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

const specOf = (patch?: Partial<DashboardTile>) =>
  patch?.content?.case === 'insight' ? patch.content.value.spec : undefined

const renderTile = (tile: DashboardTile) => {
  const patches: Partial<DashboardTile>[] = []
  render(<DataTab tile={tile} onPatch={patch => patches.push(patch)} />)
  return Object.assign(() => specOf(patches[patches.length - 1]), { patches })
}

const renderTab = (aggregation: AggregationType) => renderTile(tileWith(aggregation))

const tileOn = (kind: string, includeBots: boolean, aggregation = AggregationType.TOTAL) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind }, aggregation }],
          includeBots,
        }),
      }),
    },
  })

describe('dashboard tile editor on open', () => {
  // Written by hand or over MCP: a limit the editor has no control for, and no flags set.
  const splitTile = () =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.UNIQUE_USERS }],
            breakdowns: [{ property: 'category' }],
            breakdownLimit: 4,
          }),
        }),
      },
    })

  it('writes nothing when a tile is only opened', () => {
    const spec = renderTile(splitTile())
    expect(spec.patches).toEqual([])
  })

  // The server counts an unset measure as total events, and a tile written over MCP often leaves it unset.
  it('names an unset measure as the total it counts', () => {
    renderTab(AggregationType.UNSPECIFIED)
    expect(screen.getByText('Total events')).toBeTruthy()
  })

  it("keeps the tile's own category limit through an edit", () => {
    const spec = renderTile(splitTile())
    fireEvent.click(screen.getByText('Cookieless excluded'))
    expect(spec()?.breakdownLimit).toBe(4)
  })

  it("keeps a funnel's own conversion window through an edit", () => {
    const spec = renderTile(
      create(DashboardTileSchema, {
        id: 'tile-1',
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.FUNNEL,
              events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }],
              conversionWindow: { seconds: 3600n },
            }),
          }),
        },
      }),
    )
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.conversionWindow?.seconds).toBe(3600n)
  })

  it('writes nothing when a tile holding more rows than its type takes is only opened', () => {
    const spec = renderTile(
      create(DashboardTileSchema, {
        id: 'tile-1',
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.RETENTION,
              events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }, { event: { kind: 'refund' } }],
            }),
          }),
        },
      }),
    )
    expect(spec.patches).toEqual([])
    expect(screen.queryByText('refund')).toBeNull()
  })

  // Saved over MCP without bots, a crawler tile reads nothing, so opening it is enough to write them in.
  it('writes bots into a crawler tile saved without them', () => {
    const spec = renderTile(tileOn('crawler_request', false, AggregationType.UNIQUE_USERS))
    expect(spec.patches).toHaveLength(1)
    expect(spec()?.includeBots).toBe(true)
  })
})

describe('dashboard tile editor cookieless opt-in', () => {
  // The editor rebuilds the spec in an effect whose deps are hand-maintained under a
  // useExhaustiveDependencies suppression, so a flag missing from that list flips the chip and
  // saves the old spec, silently and with nothing for lint to catch.
  it('re-patches the tile spec when the toggle is flipped', () => {
    const spec = renderTab(AggregationType.UNIQUE_USERS)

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

    fireEvent.click(screen.getByText('Bots shown'))
    expect(spec()?.includeBots).toBe(false)

    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.includeBots).toBe(true)
  })

  // With bots excluded a crawler tile reads nothing, so it saves them included and locks the chip.
  it('includes bots on a crawler tile whatever the chip said', () => {
    const spec = renderTile(tileOn('crawler_request', false, AggregationType.UNIQUE_USERS))
    expect(screen.getByText('Bots shown').closest('button')?.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(screen.getByText('Cookieless excluded'))
    expect(spec()?.includeBots).toBe(true)
  })
})

describe('dashboard tile editor compare', () => {
  const tileDrawn = (
    viewMode: DashboardTileViewMode,
    {
      breakdowns = [],
      aggregations = [AggregationType.TOTAL],
    }: { breakdowns?: { property: string }[]; aggregations?: AggregationType[] } = {},
  ) =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      viewMode,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            events: aggregations.map(aggregation => ({
              event: { kind: 'page_view' },
              aggregation,
              aggregationProperty: aggregation === AggregationType.AVG ? 'duration' : '',
            })),
            breakdowns,
          }),
        }),
      },
    })
  const priorOffered = (tile: DashboardTile) => {
    const { unmount } = render(<DataTab tile={tile} onPatch={() => {}} />)
    const offered = priorPeriod().getAttribute('aria-disabled') !== 'true'
    unmount()
    return offered
  }

  const priorPeriod = () => screen.getByRole('checkbox', { name: 'Compare to prior period' })

  it('offers the previous period on a line tile', () => {
    const patches: Partial<DashboardTile>[] = []
    render(<DataTab tile={tileDrawn(DashboardTileViewMode.LINE)} onPatch={patch => patches.push(patch)} />)
    fireEvent.click(priorPeriod())
    expect(patches).toContainEqual({ compare: ComparePeriod.PRIOR })
  })

  it('reads unchecked while a stored comparison is blocked', () => {
    const tile = tileDrawn(DashboardTileViewMode.LINE, { breakdowns: [{ property: '$os' }] })
    tile.compare = ComparePeriod.PRIOR
    render(<DataTab tile={tile} onPatch={() => {}} />)
    expect(priorPeriod().getAttribute('aria-checked')).toBe('false')
  })

  it('holds it back from a line tile with more than one series, or an average', () => {
    const split = { breakdowns: [{ property: '$os' }] }
    expect(priorOffered(tileDrawn(DashboardTileViewMode.LINE, split))).toBe(false)
    expect(
      priorOffered(
        tileDrawn(DashboardTileViewMode.LINE, { aggregations: [AggregationType.TOTAL, AggregationType.TOTAL] }),
      ),
    ).toBe(false)
    expect(priorOffered(tileDrawn(DashboardTileViewMode.LINE, { aggregations: [AggregationType.AVG] }))).toBe(false)
  })

  it('offers it to a KPI, whatever makes up its figure', () => {
    const tile = tileDrawn(DashboardTileViewMode.KPI, {
      breakdowns: [{ property: '$os' }],
      aggregations: [AggregationType.AVG],
    })
    expect(priorOffered(tile)).toBe(true)
  })

  it('has nothing to compare on a bar tile', () => {
    render(<DataTab tile={tileDrawn(DashboardTileViewMode.BAR_GROUPED)} onPatch={() => {}} />)
    expect(screen.queryByRole('checkbox', { name: 'Compare to prior period' })).toBeNull()
  })
})

describe('dashboard tile formulas', () => {
  const rateTile = (...expressions: string[]) =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            events: ['visit', 'signup'].map(kind => ({ event: { kind }, hidden: expressions.length > 0 })),
            formulas: expressions.map(expression => ({ expression, name: 'Rate' })),
          }),
        }),
      },
    })

  it('writes a formula as it is typed, hiding every event', () => {
    const spec = renderTile(rateTile())
    fireEvent.click(screen.getByRole('button', { name: 'Formula' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Formula' }), { target: { value: 'B / A' } })
    expect(spec()?.formulas.map(formula => formula.expression)).toEqual(['B / A'])
    expect(spec()?.events.map(entry => entry.hidden)).toEqual([true, true])
  })

  it('writes nothing when a tile with a formula is only opened, and shows an event again from its eye', () => {
    const spec = renderTile(rateTile('B / A'))
    expect(spec.patches).toEqual([])
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide from the chart', pressed: true })[0])
    expect(spec()?.events.map(entry => entry.hidden)).toEqual([false, true])
    expect(spec()?.formulas).toMatchObject([{ expression: 'B / A', name: 'Rate' }])
  })
})

const tileOf = (insightType: InsightType, count: number) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType,
          events: Array.from({ length: count }, (_, i) => ({
            event: { kind: `event_${i}` },
            aggregation: AggregationType.TOTAL,
          })),
        }),
      }),
    },
  })

const kindsOf = (patch: Partial<DashboardTile>) => specOf(patch)?.events.map(row => row.event?.kind)
const rowsShown = () => screen.getAllByText(/^event_\d+$/).length

const pickType = (type: string) => {
  fireEvent.click(screen.getByText('insight'))
  fireEvent.click(screen.getByRole('button', { name: type }))
}

// Written over MCP, or saved before the limits. The server refuses to draw it, and the board to be saved with it, so
// the tile names the limit, and whoever opens it picks which events to remove.
describe('a tile opened with more events than its chart takes', () => {
  // Neither of a row's remove buttons has a name.
  const removeFirstRow = () => fireEvent.click(document.querySelectorAll('.lucide-x')[0])

  it.each([
    ['chart', InsightType.TRENDS, 51],
    ['funnel', InsightType.FUNNEL, 22],
  ])('shows every event of a %s, and writes nothing', (_, insightType, count) => {
    const warning = vi.spyOn(toast, 'warning')
    const spec = renderTile(tileOf(insightType, count))
    expect(rowsShown()).toBe(count)
    expect(spec.patches).toEqual([])
    expect(warning).not.toHaveBeenCalled()
  })

  it('offers another event only once enough are removed', () => {
    renderTile(tileOf(InsightType.TRENDS, 51))
    const full = () => screen.queryByText('Up to 50 events') !== null
    expect(full()).toBe(true)
    removeFirstRow()
    expect(full()).toBe(true)
    removeFirstRow()
    expect(full()).toBe(false)
  })

  // Unmarked, so it takes a step Undo can take back. Two over, so the list written is still past the limit.
  it('writes the rest when an event is removed, as any edit', () => {
    const onPatch = vi.fn()
    render(<DataTab tile={tileOf(InsightType.FUNNEL, 22)} onPatch={onPatch} />)
    removeFirstRow()
    expect(onPatch).toHaveBeenCalledTimes(1)
    const [patch, opening] = onPatch.mock.calls[0]
    expect(kindsOf(patch)).toEqual(Array.from({ length: 21 }, (_, i) => `event_${i + 1}`))
    expect(opening).toBe(false)
  })

  it('keeps every event when its own type is picked again', () => {
    const spec = renderTile(tileOf(InsightType.FUNNEL, 22))
    pickType('Funnel')
    expect(rowsShown()).toBe(22)
    expect(spec.patches).toEqual([])
  })
})

// One write, or a step back could land on the new type still holding every event.
describe('a tile switched to a type that takes fewer events', () => {
  it('keeps the first 20 steps of a funnel, and says so', () => {
    const warning = vi.spyOn(toast, 'warning')
    const spec = renderTile(tileOf(InsightType.TRENDS, 22))
    pickType('Funnel')
    expect(spec.patches.map(kindsOf)).toEqual([Array.from({ length: 20 }, (_, i) => `event_${i}`)])
    expect(warning).toHaveBeenCalledWith('A funnel can have at most 20 steps. Kept the first 20.', expect.anything())
  })

  it('keeps the two events of a retention chart, and says nothing', () => {
    const warning = vi.spyOn(toast, 'warning')
    const spec = renderTile(tileOf(InsightType.TRENDS, 3))
    pickType('Retention')
    expect(spec.patches.map(kindsOf)).toEqual([['event_0', 'event_1']])
    expect(warning).not.toHaveBeenCalled()
  })
})
