import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  ComparePeriod,
  DashboardSchema,
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  SessionMetric,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { RETURN_BY_CAMPAIGN } from '@/test/retention-answers'
import { tileOverQueryLimit } from '../upsert-dashboard'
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

const tileOn = (kind: string, includeBots: boolean, aggregation = AggregationType.TOTAL, combineKinds = false) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, {
          insightType: InsightType.TRENDS,
          events: [{ event: { kind }, aggregation, combineKinds }],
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

  it.each([
    ['one line', true],
    ['its line for each kind', false],
  ])('keeps a saved Any event row with %s when editing its tile', (_, combineKinds) => {
    const spec = renderTile(tileOn('', false, AggregationType.TOTAL, combineKinds))
    expect(screen.getByRole('button', { name: 'Any event' })).toBeTruthy()
    expect(spec.patches).toEqual([])

    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()).toMatchObject({ includeBots: true, events: [{ event: { kind: '' }, combineKinds }] })
  })

  it('has one line once Any event is picked anew', async () => {
    const spec = renderTile(tileOn('', false))
    fireEvent.click(screen.getByRole('button', { name: 'Any event' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Any event' }))
    expect(spec()?.events).toMatchObject([{ event: { kind: '' }, combineKinds: true }])
  })

  it.each([
    ['Any event', []],
    [
      'what only a filter picks',
      [{ property: 'plan', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'pro' }],
    ],
  ])('still asks about %s after a look at a funnel', (_, filters) => {
    const events = [{ event: { filters }, combineKinds: true }]
    const spec = renderTile(
      create(DashboardTileSchema, {
        id: 'tile-1',
        content: { case: 'insight', value: { spec: { insightType: InsightType.TRENDS, events } } },
      }),
    )
    pickType('Funnel')
    expect(spec()).toMatchObject({ insightType: InsightType.FUNNEL, events: [] })
    pickType('Trends')
    expect(spec()).toMatchObject({ insightType: InsightType.TRENDS, events })
  })

  it("keeps the tile's own category limit through an edit", () => {
    const spec = renderTile(splitTile())
    fireEvent.click(screen.getByText('Cookieless excluded'))
    expect(spec()?.breakdownLimit).toBe(4)
  })

  it("keeps a funnel's options, and edits its conversion window and step timing", () => {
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
              includeStepTiming: true,
              sameProperties: ['attempt_id'],
            }),
          }),
        },
      }),
    )
    expect(spec.patches).toEqual([])
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()).toMatchObject({
      conversionWindow: { seconds: 3600n },
      includeStepTiming: true,
      sameProperties: ['attempt_id'],
    })
    fireEvent.click(screen.getByRole('button', { name: /conversion window/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Full date range' }))
    expect(spec()?.conversionWindow).toBeUndefined()
    expect(spec()?.includeStepTiming).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /step timing/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Off' }))
    expect(spec()?.includeStepTiming).toBe(false)
    expect(spec()?.sameProperties).toEqual(['attempt_id'])
  })

  describe('of a funnel', () => {
    const funnel = (kinds: string[], more: MessageInitShape<typeof InsightQuerySpecSchema> = {}) =>
      create(DashboardTileSchema, {
        id: 'tile-1',
        viewMode: DashboardTileViewMode.BAR_GROUPED,
        content: {
          case: 'insight',
          value: {
            spec: { insightType: InsightType.FUNNEL, events: kinds.map(kind => ({ event: { kind } })), ...more },
          },
        },
      })
    const button = (name: string | RegExp) => screen.queryByRole('button', { name })
    const pick = (chip: string, option: string) => {
      for (const name of [chip, option]) fireEvent.click(screen.getByRole('button', { name }))
    }

    it('has it over time too, and keeps its step timing for the way back', () => {
      const spec = renderTile(funnel(['signup', 'purchase'], { includeStepTiming: true }))
      expect(spec.patches).toEqual([])
      pick('view Conversion', 'Over time')
      expect(spec()).toMatchObject({ includePoints: true, includeStepTiming: false })
      expect(spec()?.conversionWindow).toBeUndefined()
      expect(button('Conversion window Auto')).toBeTruthy()
      expect(button(/^Step timing/)).toBeNull()

      pick('view Over time', 'Conversion')
      expect(spec()).toMatchObject({ includePoints: false, includeStepTiming: true })
      expect(button('Conversion window Full date range')).toBeTruthy()
    })

    it('needs a second step for that', () => {
      renderTile(funnel(['signup']))
      expect(button(/^view/)).toBeNull()
    })

    it.each([
      ['compares it over time', {}, undefined],
      ['compares no parts of it', { breakdowns: [{ property: 'plan' }] }, 'true'],
    ])('%s', (_, more, disabled) => {
      renderTile(funnel(['signup', 'purchase'], { includePoints: true, ...more }))
      const compare = screen.getByRole('checkbox', { name: 'Compare to prior period' })
      expect(compare.getAttribute('aria-disabled') ?? undefined).toBe(disabled)
    })
  })

  it('says what a funnel by a property loses of the visitors it can count', () => {
    const spec = {
      insightType: InsightType.FUNNEL,
      events: ['level_started', 'level_completed'].map(kind => ({ event: { kind } })),
      sameProperties: ['attempt_id'],
      includeCookieless: true,
    }
    renderTile(create(DashboardTileSchema, { id: 'tile-1', content: { case: 'insight', value: { spec } } }))
    expect(screen.getByRole('button', { name: 'Cookieless counted' }).title).toContain('a try that runs past midnight')
  })

  it("shows a user flow's own number of steps, and keeps it until another is picked", () => {
    const spec = renderTile(
      create(DashboardTileSchema, {
        id: 'tile-1',
        content: {
          case: 'insight',
          value: create(InsightTileContentSchema, {
            spec: create(InsightQuerySpecSchema, {
              insightType: InsightType.USER_FLOW,
              userFlow: {
                nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
                groupBy: UserFlowQuery_GroupBy.SESSION,
                maxHops: 4,
              },
            }),
          }),
        },
      }),
    )
    const chip = () => screen.getByRole('button', { name: /^steps/ })
    expect(chip().textContent).toBe('steps5')
    expect(spec.patches).toEqual([])
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.userFlow?.maxHops).toBe(4)

    fireEvent.click(chip())
    const offered = screen.getAllByRole('button', { name: /^\d+$/ })
    expect(offered.map(({ textContent }) => Number(textContent))).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    fireEvent.click(offered[9])
    expect(chip().textContent).toBe('steps11')
    expect(spec()?.userFlow?.maxHops).toBe(10)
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

describe('dashboard tile editor on sessions', () => {
  const { AVG_DURATION, BOUNCE_RATE, SESSIONS } = SessionMetric
  const bounces = () =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType: InsightType.TRENDS,
            session: { metric: BOUNCE_RATE, scope: { kind: 'page_view' } },
          }),
        }),
      },
    })

  it('writes nothing when a tile is only opened, and shows what it measures', () => {
    const spec = renderTile(bounces())
    expect(spec.patches).toEqual([])
    expect(screen.getByRole('button', { name: 'insight Sessions' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'measure Bounce rate' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Formula' })).toBeNull()
  })

  it('keeps the sessions through an edit, and takes another measure', () => {
    const spec = renderTile(bounces())
    const kept = { insightType: InsightType.TRENDS, events: [], includeBots: true }
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()).toMatchObject({ ...kept, session: { metric: BOUNCE_RATE, scope: { kind: 'page_view' } } })

    fireEvent.click(screen.getByRole('button', { name: 'measure Bounce rate' }))
    fireEvent.click(screen.getByRole('button', { name: 'Session duration' }))
    expect(spec()).toMatchObject({ ...kept, session: { metric: AVG_DURATION, scope: { kind: 'page_view' } } })
  })

  it('asks about any event once its own is cleared, and still measures the same', () => {
    const spec = renderTile(bounces())
    fireEvent.click(screen.getByText('page_view').closest('button')?.nextElementSibling as Element)
    expect(spec()?.session).toMatchObject({ metric: BOUNCE_RATE, scope: { kind: '' } })
  })

  it('says what a filter does in each of its two places', async () => {
    renderTile(bounces())
    expect(screen.getByText('The filters below pick whole visits.')).toBeTruthy()
    fireEvent.focus(document.querySelector('.cursor-help') as HTMLElement)
    expect(await screen.findByText("To count only some of a visit's pages, filter the event's own row.")).toBeTruthy()
  })

  it('makes a chart of sessions of a trend, and a trend of it again', () => {
    const spec = renderTab(AggregationType.UNIQUE_USERS)
    fireEvent.click(screen.getByRole('button', { name: 'insight Trends' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(spec()).toMatchObject({ events: [], session: { metric: SESSIONS, scope: { kind: 'page_view' } } })

    fireEvent.click(screen.getByRole('button', { name: 'insight Sessions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Trends' }))
    expect(spec()?.session).toBeUndefined()
    expect(spec()?.events).toMatchObject([{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }])
  })

  it('compares its averages as a line, whose days without a session are gaps in both periods', () => {
    render(<DataTab tile={{ ...bounces(), viewMode: DashboardTileViewMode.LINE }} onPatch={() => {}} />)
    const offered = screen.getByRole('checkbox', { name: 'Compare to prior period' })
    expect(offered.getAttribute('aria-disabled')).not.toBe('true')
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

describe('the limits a query has', () => {
  const tileHolding = (insightType: InsightType, events: number, filters = 0) =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, {
            insightType,
            events: Array.from({ length: events }, (_, i) => ({ event: { kind: `event_${i}` } })),
            filterGroups: filters
              ? [
                  {
                    filters: Array.from({ length: filters }, (_, i) => ({
                      property: `key_${i}`,
                      operator: FilterOperator.IS_SET,
                    })),
                  },
                ]
              : [],
          }),
        }),
      },
    })
  const offered = (tile: DashboardTile) => {
    const { unmount } = render(<DataTab tile={tile} onPatch={() => {}} />)
    // At its limit a control stays, faint, to say why it is off.
    const usable = (label: string) =>
      screen.queryAllByText(label).filter(text => !text.closest('[aria-disabled="true"]')).length
    const shown = {
      event: usable('Event') > 0,
      formula: usable('Formula') > 0,
      // Each event row has a Filter button of its own.
      filters: usable('Filter'),
    }
    unmount()
    return shown
  }

  it('takes 50 events on a trend, and a formula past them', () => {
    expect(offered(tileHolding(InsightType.TRENDS, 49))).toMatchObject({ event: true, formula: true })
    expect(offered(tileHolding(InsightType.TRENDS, 50))).toMatchObject({ event: false, formula: true })
  })

  it('takes 20 steps in a funnel', () => {
    expect(offered(tileHolding(InsightType.FUNNEL, 19)).event).toBe(true)
    expect(offered(tileHolding(InsightType.FUNNEL, 20)).event).toBe(false)
  })

  it('takes 50 filters', () => {
    expect(offered(tileHolding(InsightType.TRENDS, 1, 49)).filters).toBe(2)
    expect(offered(tileHolding(InsightType.TRENDS, 1, 50)).filters).toBe(1)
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

// Written over the view, the type's own would leave the bars of a funnel on a trend that was a number or a line.
it("leaves a tile the view it has as a trend when it's switched to a funnel", () => {
  const spec = renderTile({ ...tileOf(InsightType.TRENDS, 2), viewMode: DashboardTileViewMode.KPI })
  pickType('Funnel')
  expect(spec()?.insightType).toBe(InsightType.FUNNEL)
  expect(spec.patches.filter(patch => 'viewMode' in patch)).toEqual([])
})

describe('a retention tile that adds up', () => {
  const { TRENDS, RETENTION } = InsightType
  const { UNSPECIFIED, CAME_BACK_ON_OR_AFTER, PER_PERSON, PER_CONVERTED_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const signUp = { event: { kind: 'signup' }, aggregation: TOTAL }
  const amount = { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' }
  const tileIn = (events: (typeof signUp)[], insightType = RETENTION, retentionMeasure = PER_PERSON) =>
    create(DashboardTileSchema, {
      id: 'tile-1',
      viewMode: insightType === TRENDS ? DashboardTileViewMode.LINE : DashboardTileViewMode.TABLE,
      content: { case: 'insight', value: { spec: { insightType, retentionMeasure, events } } },
    })
  const trend = (...events: (typeof signUp)[]) => tileIn(events, TRENDS, UNSPECIFIED)
  const asks = (patch: Partial<DashboardTile>) =>
    specOf(patch)?.events.map(row => [row.event?.kind, row.aggregation, row.aggregationProperty])
  const inRow = (name: string) => within(screen.getByText(name).closest('div') as HTMLElement)
  const measureTo = (name: string) => {
    fireEvent.click(screen.getByText('measure'))
    fireEvent.click(screen.getByRole('button', { name }))
  }

  it('writes nothing when it is only opened, whichever event it lacks', () => {
    for (const events of [[signUp, amount], [signUp], [amount], []]) {
      const spec = renderTile(tileIn(events))
      expect(screen.getByText('First')).toBeTruthy()
      expect(screen.getByText('Then')).toBeTruthy()
      expect(spec.patches).toEqual([])
      cleanup()
    }
  })

  // As it does after another tab of the editor.
  it.each([
    ['First', 'signup', 'Then', 'purchase'],
    ['Then', 'purchase', 'First', 'signup'],
  ])('opens again with its %s row still empty', (cleared, event, kept, other) => {
    const tile = tileIn([signUp, { event: { kind: 'purchase' }, aggregation: TOTAL }])
    const spec = renderTile(tile)
    fireEvent.click(inRow(cleared).getByText(event).closest('button')?.nextElementSibling as Element)
    cleanup()

    renderTile({ ...tile, ...spec.patches[0] })
    expect(inRow(cleared).getByRole('button', { name: 'Event' })).toBeTruthy()
    expect(inRow(kept).getByText(other)).toBeTruthy()
  })

  // An assistant can leave out how an event is counted too.
  it('names a count that is saved without its aggregation', () => {
    renderTile(tileIn([signUp, { event: { kind: 'purchase' }, aggregation: AggregationType.UNSPECIFIED }]))
    expect(inRow('Then').getByText('Times per person')).toBeTruthy()
  })

  it('changes how the second event counts, and has no such choice for the first', () => {
    const spec = renderTile(tileIn([signUp, amount]))
    expect(inRow('First').queryByText('measure')).toBeNull()
    measureTo('Share of people so far')
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', UNIQUE_USERS, ''],
    ])
    expect(inRow('Then').queryByText('sum of')).toBeNull()
  })

  // The server refuses that of any other chart.
  it('counts the second event in total, which another chart leaves behind', () => {
    const spec = renderTile(tileIn([signUp, amount]))
    measureTo('Total events')
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', TOTAL, ''],
    ])
    expect(spec()?.retentionMeasure).toBe(IN_TOTAL)
    expect(inRow('Then').getByText('Total events')).toBeTruthy()

    measureTo('Sum')
    expect(spec()?.retentionMeasure).toBe(IN_TOTAL)
    expect(spec()?.events[1].aggregation).toBe(SUM)
    expect(inRow('Then').getByText('Sum')).toBeTruthy()

    pickType('Trends')
    expect(spec()?.insightType).toBe(TRENDS)
    expect(spec()?.retentionMeasure).toBe(UNSPECIFIED)
  })

  it('leaves out those who never do the second event', () => {
    const spec = renderTile(tileIn([signUp, amount]))
    measureTo('Sum per person who did it')
    expect(spec()?.retentionMeasure).toBe(PER_CONVERTED_PERSON)
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', SUM, 'amount'],
    ])
    cleanup()

    renderTile(tileIn([signUp, amount], RETENTION, PER_CONVERTED_PERSON))
    expect(inRow('Then').getByText('Sum per person who did it')).toBeTruthy()
  })

  // As a retention has always been saved, whatever its events were measured by before.
  it('says who came back once it has that for a measure', () => {
    const spec = renderTile(tileIn([signUp, amount]))
    measureTo('Came back')
    expect(spec.patches).toHaveLength(1)
    expect(spec()?.retentionMeasure).toBe(UNSPECIFIED)
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', TOTAL, ''],
    ])
    expect(inRow('B').getByText('Came back')).toBeTruthy()
  })

  // An assistant can save such an event.
  it('keeps an event that is only a filter through an edit, and shows it', () => {
    const { CUSTOM: source } = PropertySource
    const filters = [{ property: 'plan', source, operator: FilterOperator.EQUALS, value: 'pro' }]
    const onlyPro = { event: { kind: '', filters }, aggregation: TOTAL }
    for (const measure of [PER_PERSON, UNSPECIFIED]) {
      const spec = renderTile(tileIn([onlyPro, amount], RETENTION, measure))
      expect(screen.getByText('Any event')).toBeTruthy()
      expect(screen.getByText('pro')).toBeTruthy()
      measureTo('Came back on or after')
      expect(spec()?.events).toMatchObject([{ event: { kind: '', filters } }, { event: { kind: 'purchase' } }])
      cleanup()
    }
  })

  it('counts who came back later too, on two events and on one', () => {
    const spec = renderTile(tileIn([signUp, amount]))
    measureTo('Came back on or after')
    expect(spec()?.retentionMeasure).toBe(CAME_BACK_ON_OR_AFTER)
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', TOTAL, ''],
    ])
    expect(inRow('B').getByText('Came back on or after')).toBeTruthy()
    cleanup()

    const ofOne = renderTile(tileIn([signUp], RETENTION, CAME_BACK_ON_OR_AFTER))
    expect(ofOne.patches).toEqual([])
    expect(inRow('A').getByText('Came back on or after')).toBeTruthy()
    measureTo('Came back')
    expect(ofOne()?.retentionMeasure).toBe(UNSPECIFIED)
  })

  it('starts with the first time ever once that is chosen, on the first row alone', () => {
    const ever = () => {
      fireEvent.click(screen.getByText('start'))
      fireEvent.click(screen.getByRole('button', { name: 'First time ever' }))
    }
    const spec = renderTile(tileIn([signUp, amount]))
    expect(inRow('First').getByText('First time in these dates')).toBeTruthy()
    expect(inRow('Then').queryByText('start')).toBeNull()
    ever()
    expect(spec()).toMatchObject({ retentionMeasure: PER_PERSON, retentionJoin: RetentionJoin.FIRST_EVER })
    expect(screen.getByText(/^People start the first time they ever do the first event\./)).toBeTruthy()
    cleanup()

    const ofOne = renderTile(tileIn([signUp], RETENTION, UNSPECIFIED))
    expect(screen.getByText('Retention supports up to 2 events.')).toBeTruthy()
    ever()
    expect(ofOne()?.retentionJoin).toBe(RetentionJoin.FIRST_EVER)
    expect(inRow('A').getByText('First time ever')).toBeTruthy()
    expect(screen.getByText(/^People start the first time they ever do the first event\./)).toBeTruthy()
  })

  it('has columns of its own once they are chosen, and names the usual ones by its board', () => {
    const columns = () => screen.getByText('columns').closest('button') as HTMLElement
    const spec = renderTile(tileIn([signUp, amount]))
    expect(columns().textContent).toBe('columnsEach day')
    fireEvent.click(columns())
    fireEvent.click(screen.getByRole('button', { name: '24 hours' }))
    fireEvent.click(screen.getByRole('button', { name: 'First 7, 30 and 90 days' }))
    expect(spec()).toMatchObject({
      retentionMeasure: PER_PERSON,
      retentionRollingDays: true,
      retentionDayRanges: [6, 29, 89].map(lastDay => ({ firstDay: 0, lastDay })),
    })
    expect(columns().textContent).toBe('columns24-hour days, 3 ranges')
    expect(screen.getByText(/Each column counts only its own days\./)).toBeTruthy()
    cleanup()

    render(<DataTab tile={tileIn([signUp])} onPatch={() => {}} granularity={Granularity.WEEK} />)
    expect(columns().textContent).toBe('columnsEach week')
  })

  // Of who came back the filters look at both events, and of who came back later at the first alone.
  it.each([
    [UNSPECIFIED, /come back with B\.$/],
    [CAME_BACK_ON_OR_AFTER, /come back with B\. The filters and the breakdown below look at A\./],
  ])('says what the filters look at, for measure %s', async (measure, text) => {
    renderTile(tileIn([signUp, amount], RETENTION, measure))
    fireEvent.focus(document.querySelector('.cursor-help') as HTMLElement)
    expect((await screen.findByText(/^Use up to two events/)).textContent).toMatch(text)
  })

  describe('and divides that by another event', () => {
    const { CUSTOM } = PropertySource
    const filters = [{ property: 'source', source: CUSTOM, operator: FilterOperator.EQUALS, value: 'google' }]
    const { retentionSpend } = RETURN_BY_CAMPAIGN.spec
    const saved = create(InsightQuerySpecSchema, {
      ...RETURN_BY_CAMPAIGN.spec,
      breakdownLimit: 25,
      retentionJoin: RetentionJoin.FIRST_EVER,
      retentionSpend: {
        ...retentionSpend,
        event: { ...retentionSpend.event, filters },
        breakdownProperties: ['campaign_name'],
      },
    })
    const tile = create(DashboardTileSchema, { id: 'tile-1', content: { case: 'insight', value: { spec: saved } } })

    it('keeps that event, and who starts, through an edit', () => {
      const spec = renderTile(tile)
      expect(spec.patches).toEqual([])
      expect(inRow('Divided by').getByText('ad_spend')).toBeTruthy()
      expect(
        screen.getByText(/The event you divide by counts on the dates people start, whoever did it\.$/),
      ).toBeTruthy()

      fireEvent.click(screen.getByText('Bots hidden'))
      expect(spec()?.includeBots).toBe(true)
      expect(spec()?.retentionSpend).toEqual(saved.retentionSpend)
      expect(spec()?.retentionJoin).toBe(RetentionJoin.FIRST_EVER)
    })

    it('writes none beside another measure', () => {
      const spec = renderTile(tile)
      measureTo('Sum')
      expect(spec()?.retentionMeasure).toBe(IN_TOTAL)
      expect(spec()?.retentionSpend).toBeUndefined()
      expect(screen.queryByText('Divided by')).toBeNull()
      expect(screen.queryByText(/The event you divide by/)).toBeNull()
    })
  })

  it('is not what a trend becomes, whatever it measured', () => {
    const spec = renderTile(trend(signUp, amount))
    pickType('Retention')
    expect(spec.patches).toHaveLength(1)
    expect(spec()?.retentionMeasure).toBe(UNSPECIFIED)
    expect(asks(spec.patches[0])).toEqual([
      ['signup', TOTAL, ''],
      ['purchase', TOTAL, ''],
    ])
  })

  it("leaves a trend's formula and hidden events behind", () => {
    const events = [signUp, amount].map(row => ({ ...row, hidden: true }))
    const spec = renderTile(
      create(DashboardTileSchema, {
        id: 'tile-1',
        content: {
          case: 'insight',
          value: { spec: { insightType: TRENDS, events, formulas: [{ expression: 'B / A' }] } },
        },
      }),
    )
    expect(screen.getAllByRole('button', { name: 'Hide from the chart' })).toHaveLength(2)
    pickType('Retention')
    expect(screen.queryByRole('button', { name: 'Hide from the chart' })).toBeNull()
    expect(spec()?.formulas).toEqual([])
    expect(spec()?.events.map(({ hidden }) => hidden)).toEqual([false, false])
  })

  it('says who starts when, and what the visitors it can count are missing', () => {
    renderTile(tileIn([signUp, amount]))
    // In place of the letters, and of what they stand for.
    for (const text of ['A', 'B', /^Retention supports up to 2 events/]) expect(screen.queryByText(text)).toBeNull()
    expect(screen.getByText(/^People start when they do the first event/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Cookieless excluded' }))
    expect(screen.getByRole('button', { name: 'Cookieless counted' }).title).toContain('what they do later is missing')
  })
})

// Written over MCP: the editor lists every filter, and has no control for the groups they are in.
describe('a tile saved with its filters in groups', () => {
  const { AND, OR } = LogicalOperator
  const is = (property: string, value: string) => ({
    property,
    source: PropertySource.CUSTOM,
    operator: FilterOperator.EQUALS,
    value,
  })
  const some = (property: string, count: number) => Array.from({ length: count }, (_, i) => is(`${property}_${i}`, 'v'))

  const grouped = (init: MessageInitShape<typeof InsightQuerySpecSchema>) => {
    const saved = create(InsightQuerySpecSchema, init)
    const tile = create(DashboardTileSchema, {
      id: 'tile-1',
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec: saved }) },
    })
    return { saved, tile, spec: renderTile(tile) }
  }

  const SIGNUPS = { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }] }
  // Either country, or a paid plan.
  const EITHER = {
    filterGroups: [
      { operator: OR, filters: [is('country', 'india'), is('country', 'nepal')] },
      { operator: AND, filters: [is('plan', 'pro')] },
    ],
    filterGroupsOperator: OR,
  }
  const FLAT = [is('country', 'india'), is('country', 'nepal'), is('plan', 'pro')]

  const chip = (value: string) => screen.getByText(value).closest('button') as HTMLElement
  const setValue = (from: string, to: string) => {
    fireEvent.click(chip(from))
    fireEvent.change(screen.getByPlaceholderText('Type a value...'), { target: { value: to } })
    fireEvent.click(screen.getByText('Apply'))
  }

  it('can still be saved after another edit, where the filters fit only apart', () => {
    const filterGroups = [some('a', 30), some('b', 30)].map(filters => ({ operator: AND, filters }))
    const { saved, tile, spec } = grouped({ ...SIGNUPS, filterGroups, filterGroupsOperator: AND })
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.includeBots).toBe(true)
    expect(spec()?.filterGroups).toEqual(saved.filterGroups)
    const board = create(DashboardSchema, { tiles: [{ ...tile, ...spec.patches[0] }] })
    expect(tileOverQueryLimit(board)).toBeUndefined()
  })

  it('can still be saved after one of its filters is changed, where they fit only apart', () => {
    const filterGroups = [[is('plan', 'pro'), ...some('a', 29)], some('b', 30)].map(filters => ({
      operator: AND,
      filters,
    }))
    const { tile, spec } = grouped({ ...SIGNUPS, filterGroups, filterGroupsOperator: AND })
    setValue('pro', 'team')
    const written = spec()?.filterGroups ?? []
    expect(written.flatMap(group => group.filters)).toMatchObject([
      is('plan', 'team'),
      ...some('a', 29),
      ...some('b', 30),
    ])
    expect(new Set([spec()?.filterGroupsOperator, ...written.map(group => group.operator)])).toEqual(new Set([AND]))
    const board = create(DashboardSchema, { tiles: [{ ...tile, ...spec.patches.at(-1) }] })
    expect(tileOverQueryLimit(board)).toBeUndefined()
  })

  it.each([
    ['trends', SIGNUPS],
    ['a user flow', { insightType: InsightType.USER_FLOW }],
    ['a ranking', { insightType: InsightType.TOP_K }],
    ['a map', { insightType: InsightType.MAP }],
  ])('keeps either of its groups through another edit, on %s', (_, chart) => {
    const { saved, spec } = grouped({ ...chart, ...EITHER })
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(spec()?.insightType).toBe(chart.insightType)
    expect(spec()?.includeBots).toBe(true)
    expect(spec()?.filterGroups).toEqual(saved.filterGroups)
    expect(spec()?.filterGroupsOperator).toBe(OR)
  })

  it('joins every filter in one group once one is removed', () => {
    const { spec } = grouped({ ...SIGNUPS, ...EITHER })
    fireEvent.click(chip('nepal').nextElementSibling as HTMLElement)
    expect(spec()?.filterGroups).toMatchObject([{ operator: AND, filters: [FLAT[0], FLAT[2]] }])
    expect(spec()?.filterGroupsOperator).toBe(AND)
  })

  // The server refuses a group without a filter.
  it('has no group once its last filter is removed', () => {
    const { spec } = grouped({ ...SIGNUPS, filterGroups: [{ operator: AND, filters: [is('plan', 'pro')] }] })
    fireEvent.click(chip('pro').nextElementSibling as HTMLElement)
    expect(spec()?.filterGroups).toEqual([])
  })

  it('has its own groups again once a changed filter is put back', () => {
    const { saved, spec } = grouped({ ...SIGNUPS, ...EITHER })
    setValue('pro', 'team')
    expect(spec()?.filterGroups).toMatchObject([{ operator: AND, filters: [FLAT[0], FLAT[1], is('plan', 'team')] }])
    setValue('team', 'pro')
    expect(spec()?.filterGroups).toEqual(saved.filterGroups)
    expect(spec()?.filterGroupsOperator).toBe(OR)
  })
})
