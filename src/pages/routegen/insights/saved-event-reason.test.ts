import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventReason } from './saved-event-reason'
import { sessionQuery } from './sessions'

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>

const { TRENDS, WEEKDAY_HOUR, SEGMENTATION, FUNNEL } = InsightType
const { RETENTION, HOW_OFTEN, NEW_AND_LOST, USER_FLOW } = InsightType
const LISTED = [SIGNED_UP, OLD_TRIAL]

const about = (insightType: InsightType, ...kinds: string[]): Spec => ({
  insightType,
  events: kinds.map(kind => ({ event: { kind } })),
})
const reasonFor = (spec: Spec, saved: typeof LISTED | null = LISTED) =>
  savedEventReason(create(InsightQuerySpecSchema, spec), saved)

describe('why a chart with a saved event is not asked for', () => {
  it.each([TRENDS, WEEKDAY_HOUR, SEGMENTATION, FUNNEL])('is nothing where its kind takes one: %s', insightType => {
    expect(reasonFor(about(insightType, SIGNED_UP_KIND))).toBeUndefined()
  })

  it.each<[string, Spec]>([
    ['a retention', about(RETENTION, 'purchase', SIGNED_UP_KIND)],
    ['how often', about(HOW_OFTEN, SIGNED_UP_KIND)],
    ['new and lost', about(NEW_AND_LOST, SIGNED_UP_KIND)],
    ['what people did after one', { insightType: USER_FLOW, userFlow: { after: { kind: SIGNED_UP_KIND } } }],
    ['sessions, which are asked for as a trend', sessionQuery(createEntry(SIGNED_UP_KIND))],
    ['a retention with a deleted one', about(RETENTION, OLD_TRIAL_KIND, 'purchase')],
  ])('is its kind where that takes none, whether or not the list is there: %s', (_, spec) => {
    for (const saved of [LISTED, null]) {
      expect(reasonFor(spec, saved)).toEqual({
        reason: 'Saved events work in Trends and Funnel',
        hint: 'Pick another event for this chart',
      })
    }
  })

  it('is that somebody deleted it, by its name', () => {
    expect(reasonFor(about(FUNNEL, 'page_view', SIGNED_UP_KIND, OLD_TRIAL_KIND))).toEqual({
      reason: '“Trial started” was deleted',
      hint: 'Pick another event for this chart',
    })
  })

  // Somebody can have made it a moment ago.
  it('is for the server to say while the list is not there, and of one that the list lacks', () => {
    expect(reasonFor(about(TRENDS, OLD_TRIAL_KIND), null)).toBeUndefined()
    expect(reasonFor(about(TRENDS, OLD_TRIAL_KIND), [SIGNED_UP])).toBeUndefined()
  })

  it('is nothing in a chart without one', () => {
    expect(reasonFor(about(RETENTION, 'purchase', 'purchase'))).toBeUndefined()
    expect(savedEventReason(undefined, LISTED)).toBeUndefined()
  })
})
