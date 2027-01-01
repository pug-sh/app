import { create } from '@bufbuild/protobuf'
import { describe, expect, it, vi } from 'vitest'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  DashboardSchema,
  DashboardTileInputSchema,
  DashboardTileSchema,
  DashboardTileViewMode,
  MarkdownTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND, TRACKED } from '@/test/saved-events'
import { copyOfDashboard, copyOfTile, readCopied, savedNamesIn, withFreeNames, writeCopied } from './copied'

const board = () =>
  create(DashboardSchema, {
    id: 'd1',
    projectId: 'p1',
    shareId: 'share-secret',
    displayName: 'Sales',
    description: 'How the shop does',
    defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
    defaultGranularity: Granularity.DAY,
    tiles: [
      {
        id: 't1',
        dashboardId: 'd1',
        displayName: 'Revenue',
        viewMode: DashboardTileViewMode.LINE,
        position: { x: 0, y: 40, w: 36, h: 18 },
        content: {
          case: 'insight',
          value: {
            spec: {
              insightType: InsightType.TRENDS,
              events: [
                { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
              ],
            },
          },
        },
      },
      {
        id: 't2',
        dashboardId: 'd1',
        displayName: 'Notes',
        position: { x: 36, y: 40, w: 36, h: 18 },
        content: { case: 'markdown', value: { body: '# Notes' } },
      },
    ],
  })

const written = () => writeCopied({ dashboard: copyOfDashboard(board()), projectId: 'p1' })

const edited = (edit: (stored: { version: number; dashboard: Record<string, unknown> }) => void) => {
  const stored = JSON.parse(written())
  edit(stored)
  return JSON.stringify(stored)
}

const read = async (text: string) => {
  const copied = await readCopied(text)
  if (typeof copied === 'string') throw new Error(copied)
  return copied
}

describe('a copied dashboard', () => {
  it('reads as it was written', async () => {
    const { dashboard, projectId } = await read(written())
    expect(dashboard).toEqual(copyOfDashboard(board()))
    expect(projectId).toBe('p1')
  })

  it('holds no ID and no share link', () => {
    const text = written()
    for (const secret of ['share-secret', 'd1', 't1', 't2']) expect(text).not.toContain(secret)
  })

  it('names the project only where it is told to', () => {
    expect(writeCopied({ dashboard: copyOfDashboard(board()) })).not.toContain('projectId')
  })

  it('drops the IDs that somebody wrote into a file', async () => {
    const text = edited(({ dashboard }) => {
      Object.assign(dashboard, { id: 'd9', expectedUpdateTime: '2026-01-01T00:00:00Z' })
      Object.assign((dashboard.tiles as object[])[0], { id: 't9' })
    })
    const { dashboard } = await read(text)
    expect(dashboard.id).toBe('')
    expect(dashboard.expectedUpdateTime).toBeUndefined()
    expect(dashboard.tiles[0]?.id).toBe('')
  })

  it.each(['', 'hello', '[]', 'null', '5', '{"tiles":[]}', '{"type":"other"}'])('is not the text %j', async text => {
    expect(await readCopied(text)).toBe('foreign')
  })

  it.each([
    ['another version', edited(stored => Object.assign(stored, { version: 2 }))],
    ['no dashboard', JSON.stringify({ type: 'pug-dashboard', version: 1 })],
    ['a setting this build has no field for', edited(({ dashboard }) => Object.assign(dashboard, { mood: 'good' }))],
    ['a value it has no name for', edited(({ dashboard }) => Object.assign(dashboard, { defaultGranularity: 'EON' }))],
    ['a number for such a value', edited(({ dashboard }) => Object.assign(dashboard, { defaultGranularity: 99 }))],
    ['what the server would refuse', written().replace('"purchase"', '"two words"')],
  ])('is refused whole with %s, and the console says why', async (_, text) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await readCopied(text)).toBe('unreadable')
    expect(logged.mock.calls).toEqual([[expect.any(String), expect.any(Error)]])
  })

  // It would be copied, and refused wherever it is pasted.
  it("isn't written while a tile in it is unfinished", () => {
    const [chart, note] = board().tiles
    note.content = { case: 'markdown', value: create(MarkdownTileContentSchema) }
    expect(() => copyOfTile(note)).toThrow('Write something in Notes')
    expect(() => copyOfDashboard({ ...board(), tiles: [chart, note] })).toThrow('Write something in Notes')
  })
})

describe('the saved events in a copy', () => {
  const counting = (...kinds: string[]) => {
    const spec = { insightType: InsightType.TRENDS, events: kinds.map(kind => ({ event: { kind } })) }
    const content = { case: 'insight', value: { spec } } as const
    return copyOfTile(
      create(DashboardTileSchema, { displayName: 'Sign-ups', viewMode: DashboardTileViewMode.LINE, content }),
    )
  }
  const LISTED = [SIGNED_UP, TRACKED, OLD_TRIAL]

  it('go along by name, a deleted one too', async () => {
    const dashboard = counting('page_view', SIGNED_UP_KIND, OLD_TRIAL_KIND)
    const { savedNames } = await read(writeCopied({ dashboard, savedNames: savedNamesIn(dashboard, LISTED) }))
    expect(savedNames).toEqual({ [SIGNED_UP_KIND]: 'Signed up', [OLD_TRIAL_KIND]: 'Trial started' })
  })

  it('are no part of a copy without any, or whose names nobody knows', () => {
    expect(savedNamesIn(counting('page_view'), LISTED)).toBeUndefined()
    expect(savedNamesIn(counting(SIGNED_UP_KIND), null)).toBeUndefined()
    expect(written()).not.toContain('savedEvents')
  })

  it.each([
    ['nothing', null],
    ['a list', ['Signed up']],
    ['a text', 'Signed up'],
    ['names of something else', { purchase: 'Bought', [SIGNED_UP_KIND]: 5 }],
  ])('have no names where somebody wrote %s', async (_, savedEvents) => {
    const text = JSON.stringify({ ...JSON.parse(written()), savedEvents })
    expect((await read(text)).savedNames).toBeUndefined()
  })
})

it('copies a tile as a dashboard of one, at its top left and under its name', () => {
  const [, tile] = board().tiles
  const copy = copyOfTile(tile)
  expect(copy.displayName).toBe('Notes')
  expect(copy.tiles).toHaveLength(1)
  expect(copy.tiles[0]).toMatchObject({ id: '', displayName: 'Notes', position: { x: 0, y: 0, w: 36, h: 18 } })
  expect(copyOfTile({ ...tile, displayName: ' ' }).displayName).toBe('Untitled dashboard')
})

describe('withFreeNames', () => {
  const names = (tiles: string[], taken?: string[]) =>
    withFreeNames(
      tiles.map(displayName => create(DashboardTileInputSchema, { displayName })),
      taken,
    ).map(({ displayName }) => displayName)

  it('numbers a name that is taken, whatever its case', () => {
    expect(names(['Signups', 'Revenue'], ['signups', 'Signups (2)'])).toEqual(['Signups (3)', 'Revenue'])
    expect(names(['Signups', 'SIGNUPS'])).toEqual(['Signups', 'SIGNUPS (2)'])
  })

  it('lets any number of tiles go without a name', () => {
    expect(names(['', ''], [''])).toEqual(['', ''])
  })

  it('keeps a numbered name within the length the server takes', () => {
    const long = '😀'.repeat(150)
    expect(names([long], [long])).toEqual([`${'😀'.repeat(146)} (2)`])
  })
})
