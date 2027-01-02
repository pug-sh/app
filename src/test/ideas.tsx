import { create, type JsonObject, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, render, screen, within } from '@testing-library/react'
import { Provider } from 'jotai'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import type { EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  ComparisonSchema,
  type Idea,
  IdeaSchema,
  IdeaTestSchema,
  type Journey,
  JourneySchema,
  ListJourneysResponseSchema,
  ListResponseSchema,
  ListSearchesResponseSchema,
  OutcomeSchema,
  type Search,
  SearchSchema,
  type Try,
  TrySchema,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { type QueryRequest, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ProfileActivitySummarySchema, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import IdeasPage from '@/pages/routegen/ideas/index.page'
import { inAcme } from './goals'
import { insightsRPC } from './goals-rpc'
import { ideasRPC } from './ideas-rpc'

// Ideas for the tests of their page. Each test file mocks '@/api/rpc' and '@/analytics/pug' with ideas-rpc.ts and
// goals-rpc.ts, since vi.mock only works from a test file.

export const at = (day: string) => timestampFromDate(new Date(`${day}T12:00:00Z`))

export const BACK = create(OutcomeSchema, { kind: { case: 'secondWeekReturn', value: {} } })
export const reaching = (event: EventFilter | MessageInitShape<typeof EventFilterSchema>) =>
  create(OutcomeSchema, { kind: { case: 'sameDayEvent', value: { event } } })

// Without the type's name that a spread idea brings along, by which plain parts of it would stay as they are. The same
// goes for a try.
type IdeaInit = Omit<Exclude<MessageInitShape<typeof IdeaSchema>, Idea>, '$typeName'> & { $typeName?: string }
export const idea = ({ $typeName: _, ...init }: IdeaInit) =>
  create(IdeaSchema, { createTime: at('2026-08-01'), outcome: BACK, ...init })

export const comparison = (init: MessageInitShape<typeof ComparisonSchema>) => create(ComparisonSchema, init)

// Among 1,000 people of whom 220 reached the outcome, unless it says otherwise.
export const test = (verdict: Verdict, init: MessageInitShape<typeof IdeaTestSchema> = {}) =>
  create(IdeaTestSchema, {
    verdict,
    testTime: at('2026-09-20'),
    comparisonTime: at('2026-09-20'),
    arrivalCount: 1000n,
    reachedCount: 220n,
    firstArrivalTime: at('2026-06-22'),
    heldUp: verdict === Verdict.HOLDS_UP || verdict === Verdict.STOPPED_HOLDING_UP,
    ...init,
  })

// One that began on September 1. Of 2,000 people who came before it 60 did what the idea is about, and of 2,000 who came
// since 140 do, unless it says otherwise.
type TryInit = Omit<Exclude<MessageInitShape<typeof TrySchema>, Try>, '$typeName'> & { $typeName?: string }
export const attempt = ({ $typeName: _, ...init }: TryInit = {}) =>
  create(TrySchema, {
    id: 't1',
    startTime: at('2026-09-01'),
    before: { arrivalCount: 2000n, didCount: 60n },
    since: { arrivalCount: 2000n, didCount: 140n },
    verdict: Verdict.NEEDS_MORE_PEOPLE,
    ...init,
  })

export const SHARES = {
  didCount: 450n,
  reachedShare: 0.34,
  othersReachedShare: 0.27,
  didReachedShare: 0.36,
  restReachedShare: 0.19,
}

export const INVITED = idea({
  id: 'i1',
  event: { kind: 'friend_invited' },
  test: test(Verdict.HOLDS_UP, { comparison: SHARES }),
})
export const EXPORTED = idea({
  id: 'i2',
  event: { kind: 'report_exported' },
  test: test(Verdict.ONLY_KEEN, {
    comparison: {
      didCount: 600n,
      reachedShare: 0.4,
      othersReachedShare: 0.38,
      didReachedShare: 0.42,
      restReachedShare: 0.21,
    },
  }),
})
export const WAITING = idea({
  id: 'i3',
  event: { kind: 'theme_changed' },
  test: test(Verdict.NEEDS_MORE_PEOPLE, { comparison: { didCount: 120n, neededCount: 400n } }),
})
export const UNTESTED = idea({ id: 'i4', event: { kind: 'tour_finished' } })

export const ideasAnswer = (ideas: Idea[], init: MessageInitShape<typeof ListResponseSchema> = {}) =>
  create(ListResponseSchema, { nightlyTestTime: at('2026-09-20'), ...init, ideas })

export const haveIdeas = (...ideas: Idea[]) => ideasRPC.list.mockImplementation(async () => ideasAnswer(ideas))

// What pug tried by itself for coming back, unless it says otherwise, on as many people as an idea is tested on here.
export const search = (init: MessageInitShape<typeof SearchSchema> = {}) =>
  create(SearchSchema, {
    outcome: BACK,
    searchTime: at('2026-09-18'),
    arrivalCount: 1000n,
    triedCount: BigInt(init.finds?.length ?? 0),
    ...init,
  })
export const searchesAnswer = (searches: Search[], searching = true) =>
  create(ListSearchesResponseSchema, { searches, searching })
export const haveSearches = (...searches: Search[]) =>
  ideasRPC.listSearches.mockImplementation(async () => searchesAnswer(searches))

// Somebody whom pug knows by an id alone, unless there is more to say.
export const person = (
  id: string,
  properties: JsonObject = {},
  activity: MessageInitShape<typeof ProfileActivitySummarySchema> = {},
) => create(ProfileSchema, { id, properties, activity })

export const journey = (init: MessageInitShape<typeof JourneySchema>) => create(JourneySchema, init)
export const MIRA = journey({
  profile: person('mira', { name: 'Mira Lund' }),
  sessionId: 'first-of-mira',
  startTime: at('2026-09-10'),
  returnDayCount: 4,
  arrival: { channel: 'Organic Search', referrerDomain: 'google.com' },
  steps: [
    { event: { kind: 'product_viewed' }, count: 6 },
    { event: { kind: 'wishlist_added' }, count: 1 },
  ],
})
export const JONAS = journey({
  profile: person('jonas', { name: 'Jonas Beck' }),
  sessionId: 'first-of-jonas',
  startTime: at('2026-09-08'),
  returnDayCount: 1,
})

export const journeysAnswer = (journeys: Journey[], nextPageToken = '') =>
  create(ListJourneysResponseSchema, { journeys, nextPageToken })
export const haveJourneys = (...journeys: Journey[]) =>
  ideasRPC.listJourneys.mockImplementation(async () => journeysAnswer(journeys))

// What the project sends, by which the page picks how a new idea starts.
export const eventsAnswer = (...names: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 9n })) })

export const haveEvents = (...names: string[]) =>
  insightsRPC.getFilterSchema.mockImplementation(async () => eventsAnswer(...names))

const counted = (total: number) => create(QueryResponseSchema, { result: { case: 'segmentation', value: { total } } })

// How many of the last 30 days' visitors pug would know again, and how many there were. Nobody asks where the project's
// events say that it is an app. A test can hold the answer back.
export const haveVisitors = (recognized: number, all = recognized, until?: Promise<unknown>) =>
  insightsRPC.query.mockImplementation(async ({ spec }: QueryRequest) => {
    await until
    return counted(spec?.includeCookieless ? all : recognized)
  })

/** Lets requests go out that wait for a timer, each after the answer to the one before. */
export const settle = async () => {
  for (let round = 0; round < 4; round++) await act(() => new Promise<void>(done => setTimeout(done)))
}

export const mount = async (store = inAcme()) => {
  await act(async () =>
    render(
      <Provider store={store}>
        <TooltipProvider>
          <IdeasPage />
        </TooltipProvider>
      </Provider>,
    ),
  )
  await settle()
  return store
}

/** The address that shows one idea large, or with what pug knows about it open. */
export const shown = (id: string, param: 'idea' | 'open' = 'idea') =>
  window.history.replaceState(null, '', `/p/p1/ideas?${param}=${id}`)

/** What somebody can want more of, and what of it is chosen. */
const inChoices = () => within(screen.getByRole('group', { name: 'What do you want more of?' }))
export const choices = () =>
  inChoices()
    .getAllByRole('button')
    .map(({ textContent }) => textContent)
export const chosen = () => inChoices().queryByRole('button', { pressed: true })?.textContent

/** What stands large on the page: its name, and everything around that. */
export const large = () => screen.getByRole('heading', { level: 2 })
export const inLarge = () => within(large().parentElement as HTMLElement)

/** The same as its lines, from top to bottom. */
export const lines = () =>
  [...(large().parentElement?.querySelectorAll('h2, p') ?? [])].flatMap(
    ({ textContent }) => textContent?.replace(/\s+/g, ' ').trim() || [],
  )

/** How many are in colour in each crowd. */
export const crowds = () =>
  [...document.querySelectorAll('svg path[fill]')].map(path => path.getAttribute('d')?.match(/M/g)?.length)

/** The names in one of the lists beside it, in their order. */
export const inList = (name: string) => within(screen.getByRole('region', { name }))
export const namesIn = (name: string) =>
  screen.queryByRole('region', { name })
    ? inList(name)
        .queryAllByRole('listitem')
        .map(({ textContent }) => textContent)
    : undefined
