import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  type Goal,
  GoalCountsSchema,
  GoalSchema,
  type GoalSuggestionSchema,
  GoalView,
  ListResponseSchema,
  SuggestResponseSchema,
} from '@/api/genproto/shared/goals/v1/goals_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import Goals from '@/pages/routegen/settings/project/goals/goals'
import { buttonEvent, pageEvent } from './goal-events'
import { goalsRPC } from './goals-rpc'

// Draws a project's goals, for the tests of the section. Each test file mocks '@/api/rpc' and '@/analytics/pug' with
// goals-rpc.ts, since vi.mock only works from a test file.

// How many did it, and how many of them after arriving.
export const counts = (visitorCount: bigint, afterArrivingVisitorCount = visitorCount) =>
  create(GoalCountsSchema, { visitorCount, afterArrivingVisitorCount })

export const goal = (init: MessageInitShape<typeof GoalSchema>) => create(GoalSchema, init)
export const PRICING = goal({
  id: 'g1',
  displayName: 'Pricing',
  etag: '1',
  event: pageEvent('/pricing', '/pricing/'),
  counts: counts(50n, 33n),
})
export const CALL = goal({
  id: 'g2',
  displayName: 'Call us',
  etag: '4',
  event: buttonEvent('Book a call'),
  counts: counts(16n),
})
// Set by an assistant: the form's ready-made kinds can't say it.
export const PAID = goal({
  id: 'g3',
  displayName: 'Paid',
  etag: '2',
  event: {
    kind: 'signup',
    filters: [
      { property: 'plan', source: PropertySource.CUSTOM, operator: FilterOperator.NOT_EQUALS, value: 'free' },
      { property: '$country', source: PropertySource.AUTO, operator: FilterOperator.IN, values: ['IN', 'NP'] },
    ],
  },
  counts: counts(1n),
})

export const answer = (goals: Goal[]) => create(ListResponseSchema, { goals })
export const uncounted = (goals: Goal[]) => answer(goals.map(each => ({ ...each, counts: undefined })))

// What the project has: its goals at once, and their counts only when they are asked for.
export const have = (...goals: Goal[]) =>
  goalsRPC.list.mockImplementation(async ({ view }: { view: GoalView }) =>
    view === GoalView.BASIC ? uncounted(goals) : answer(goals),
  )

export const suggest = (...suggestions: MessageInitShape<typeof GoalSuggestionSchema>[]) =>
  goalsRPC.suggest.mockResolvedValue(create(SuggestResponseSchema, { suggestions }))

// A call that stays open until the test lands its answer.
export const held = () => {
  let resolve = (_: unknown) => {}
  let reject = (_: unknown) => {}
  const call = new Promise((done, fail) => {
    resolve = done
    reject = fail
  })
  return {
    call,
    land: (response: unknown) => act(async () => resolve(response)),
    fail: (err: unknown) => act(async () => reject(err)),
  }
}

export const HEADERS = { headers: { 'x-project-id': 'p1' } }
export const acme = create(ProjectSchema, { id: 'p1', displayName: 'Acme' })
export const globex = create(ProjectSchema, { id: 'p2', displayName: 'Globex' })

export const inAcme = (role = OrgRole.MEMBER) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A', role }))
  store.set(activeProjectAtom, acme)
  return store
}

export const mount = async (store = inAcme()) => {
  await act(async () =>
    render(
      <Provider store={store}>
        <TooltipProvider>
          <Goals />
        </TooltipProvider>
      </Provider>,
    ),
  )
  return store
}
