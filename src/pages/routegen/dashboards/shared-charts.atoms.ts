import type { MessageInitShape } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { atom, type Getter } from 'jotai'
import { trackEvent, trackFeature } from '@/analytics/pug'
import type { CreateRequestSchema, InsightShare } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { insightSharesRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'

type SharedCharts = {
  projectId: string
  // Null until the server has answered.
  charts: InsightShare[] | null
  // Whether the last request for them failed. The ones from before it stay.
  failed: boolean
}

const resultAtom = atom<SharedCharts | null>(null)
// Bumped by every read, so an answer asked for earlier can't land over a later one.
const generationAtom = atom(0)

// Paired with their project, so the next one never shows the last one's.
export const sharedChartsAtom = atom(get => {
  const result = get(resultAtom)
  return result?.projectId === get(activeProjectAtom)?.id ? result : null
})

const caller = (get: Getter) => {
  const headers = get(projectHeaderAtom)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!headers) throw new Error('No active project')
  return { rpc: get(insightSharesRPCAtom), options: { headers }, projectId: get(activeProjectAtom)?.id }
}

export const fetchSharedChartsAtom = atom(null, async (get, set) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return
  const { rpc, options } = caller(get)
  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  const land = (charts: InsightShare[] | null, failed = false) => {
    if (get(generationAtom) === generation) set(resultAtom, { projectId, charts, failed })
  }
  try {
    land((await rpc.list({}, options)).insightShares)
  } catch (err) {
    // A server from before these links has none.
    if (err instanceof ConnectError && err.code === Code.Unimplemented) return land([])
    console.error('Loading the links to charts failed', err)
    const result = get(resultAtom)
    land(result?.projectId === projectId ? result.charts : null, true)
  }
})

const changeListAtom = atom(
  null,
  (get, set, projectId: string | undefined, change: (charts: InsightShare[]) => InsightShare[]) => {
    const now = get(sharedChartsAtom)
    if (now?.projectId !== projectId || !now?.charts) return
    set(resultAtom, { ...now, charts: change(now.charts) })
    // Behind the change, since a list asked for before it would undo it.
    void set(fetchSharedChartsAtom)
  },
)

export type NewSharedChart = MessageInitShape<typeof CreateRequestSchema>

export const createSharedChartAtom = atom(null, async (get, set, chart: NewSharedChart) => {
  const { rpc, options, projectId } = caller(get)
  const { insightShare: made } = await rpc.create(chart, options)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!made) throw new Error('create returned no link')
  trackFeature(
    { featureId: 'insights.share_link', featureName: 'Link to a chart' },
    {
      password: chart.password ? 'yes' : 'no',
      dates: chart.dates?.case === 'timeRange' ? 'fixed' : 'rolling',
      dateChanges: chart.allowDateChanges ? 'yes' : 'no',
    },
  )
  // Never its shareId, which opens the chart.
  trackEvent('share', { contentType: 'chart', method: 'link', itemId: made.id })
  set(changeListAtom, projectId, charts => [made, ...charts.filter(({ id }) => id !== made.id)])
  return made
})

// What it leaves out stays as it is, and an empty password takes the password away.
export type SharedChartChange = { displayName?: string; password?: string; allowDateChanges?: boolean }

export const updateSharedChartAtom = atom(
  null,
  async (get, set, { id, ...change }: { id: string } & SharedChartChange) => {
    const { rpc, options, projectId } = caller(get)
    try {
      const { insightShare: changed } = await rpc.update({ id, ...change }, options)
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      if (!changed) throw new Error('update returned no link')
      const { displayName, password, allowDateChanges } = change
      if (displayName !== undefined) {
        trackFeature({ featureId: 'shared_chart.title', featureName: 'Title of a shared chart' })
      }
      if (password !== undefined) {
        trackFeature(
          { featureId: 'shared_chart.password', featureName: 'Password of a shared chart' },
          { change: password ? 'set' : 'remove' },
        )
      }
      if (allowDateChanges !== undefined) {
        trackFeature(
          { featureId: 'shared_chart.date_changes', featureName: 'Date changes on a shared chart' },
          { change: allowDateChanges ? 'allow' : 'stop' },
        )
      }
      set(changeListAtom, projectId, charts => charts.map(chart => (chart.id === id ? changed : chart)))
      return changed
    } catch (err) {
      // Somebody else deleted it, so the list is behind.
      if (err instanceof ConnectError && err.code === Code.NotFound) set(changeListAtom, projectId, charts => charts)
      throw err
    }
  },
)

export const deleteSharedChartAtom = atom(null, async (get, set, id: string) => {
  const { rpc, options, projectId } = caller(get)
  try {
    await rpc.delete({ id }, options)
  } catch (err) {
    // Somebody else was faster, and it is gone as asked.
    if (!(err instanceof ConnectError && err.code === Code.NotFound)) throw err
  }
  trackFeature({ featureId: 'shared_chart.delete', featureName: 'Delete a shared chart' })
  set(changeListAtom, projectId, charts => charts.filter(chart => chart.id !== id))
})
