import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { EventNameMetaSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { isMissed, whatIsKnown } from './missed-events'

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>

const NAME = 'wishlist_added'
const at = (time: string) => new Date(`2026-12-31T${time}:00Z`)
const event = { kind: NAME }
const filters = [{ property: 'city', value: 'Berlin' }]
const other = { event: { kind: 'purchase' } }

const TREND = { insightType: InsightType.TRENDS, events: [{ event }] }
const SUM = { event, aggregation: AggregationType.SUM, aggregationProperty: 'price' }
const FUNNEL = { insightType: InsightType.FUNNEL }
const RETENTION = { insightType: InsightType.RETENTION }
const SPEND = { ...RETENTION, events: [other, other], retentionSpend: { event } }
const FILTERED = { filterGroups: [{ filters }] }

// By default a board kept the answer, which was made at 11:20, and the event last came in at 11:40.
interface Case {
  lastSeen?: Date
  // When it last came in for sure. A saved event counts some only by a filter, which can have left out the last one.
  counted?: Date
  goesOn?: boolean
  // Whether the answer was asked for just now, and not one that the board kept.
  isNew?: boolean
  // Whether the tile has said that the event wasn't in.
  awaited?: boolean
  // Whether the tile knew that it was in before, though the list of names lacked it.
  wasIn?: boolean
  // Whether the tile was run again because of it.
  ran?: boolean
}

describe('an answer that has nothing of an event', () => {
  it.each<[string, Spec, Case, boolean]>([
    // Its last time tells, where nothing else can have kept it out.
    ['misses one that came in after it was made', TREND, {}, true],
    ['has all there was of one that last came in before', TREND, { lastSeen: at('11:00') }, false],
    ['can’t tell without a time', TREND, { lastSeen: undefined }, false],
    ['can’t tell of a period that is over', TREND, { goesOn: false }, false],
    ['misses one beside another event', { ...TREND, events: [other, { event }] }, {}, true],
    ['misses the amounts of one that is alone', { ...TREND, events: [SUM] }, {}, true],
    ['can’t tell of amounts beside another event', { ...TREND, events: [other, SUM] }, {}, false],
    ['can’t tell where the event has a filter', { ...TREND, events: [{ event: { ...event, filters } }] }, {}, false],
    ['can’t tell where the chart has a filter', { ...TREND, ...FILTERED }, {}, false],
    ['misses the first step of a funnel', { ...FUNNEL, events: [{ event }, other] }, {}, true],
    ['can’t tell of a later step, which nobody may have got to', { ...FUNNEL, events: [other, { event }] }, {}, false],
    ['misses what a retention begins with', { ...RETENTION, events: [{ event }, other] }, {}, true],
    ['can’t tell of what people come back for', { ...RETENTION, events: [other, { event }] }, {}, false],
    // The server adds spend up by itself.
    ['misses spend', SPEND, {}, true],
    ['misses spend where the chart has a filter', { ...SPEND, ...FILTERED }, {}, true],
    [
      'can’t tell of spend with a filter of its own',
      { ...SPEND, retentionSpend: { event: { ...event, filters } } },
      {},
      false,
    ],

    // A tile that said so knows that the event has come in since, whenever it happened.
    ['misses one that the tile waited for', TREND, { awaited: true }, true],
    ['misses it where a phone sent it late', TREND, { awaited: true, lastSeen: at('11:00') }, true],
    ['misses it in a period that is over', TREND, { awaited: true, goesOn: false }, true],
    ['misses it whatever the filters', { ...TREND, ...FILTERED }, { awaited: true }, true],
    ['misses it as a later step', { ...FUNNEL, events: [other, { event }] }, { awaited: true }, true],

    // It can have stopped before the period, so there its last time tells.
    ['misses one from before that a phone sent late', TREND, { wasIn: true, lastSeen: at('00:00') }, true],
    ['misses it whatever the filters too', { ...TREND, ...FILTERED }, { wasIn: true, lastSeen: at('11:00') }, true],
    ['misses it in a period that is over too', TREND, { wasIn: true, lastSeen: at('11:00'), goesOn: false }, true],
    ['misses none that was only in before', TREND, { wasIn: true, lastSeen: new Date('2026-12-30T23:59:59Z') }, false],
    ['can’t tell of one from before without a time', TREND, { wasIn: true, lastSeen: undefined }, false],

    // As of any event with a filter, its last time tells only of one from before.
    ['can’t tell of a saved one that counts it by a filter', TREND, { counted: undefined }, false],
    ['has all there was of a saved one that last counted one before', TREND, { counted: at('11:00') }, false],
    ['misses a saved one from before whatever its filters', TREND, { counted: undefined, wasIn: true }, true],

    // Or it would be asked for again and again, as for an event that a wrong clock dates years ahead.
    ['misses one that came in just as it was made anew', TREND, { isNew: true }, true],
    ['misses none that it was made anew for', TREND, { isNew: true, ran: true }, false],
    [
      'misses none that it was made anew for, waited for or not',
      TREND,
      { isNew: true, ran: true, awaited: true },
      false,
    ],
    ['misses none from before that it was made anew for', TREND, { isNew: true, ran: true, wasIn: true }, false],
    ['misses it for another period, whose answer the board kept too', TREND, { ran: true, awaited: true }, true],
  ])('%s', (_, spec, { goesOn = true, isNew, awaited, wasIn, ran, ...when }, missed) => {
    const lastSeen = 'lastSeen' in when ? when.lastSeen : at('11:40')
    const [lastSeenAt, countedAt] = [lastSeen, 'counted' in when ? when.counted : lastSeen].map(
      time => time && timestampFromDate(time),
    )
    const known = { name: NAME, lastSeenAt, countedAt }
    const answer = {
      spec: create(InsightQuerySpecSchema, spec),
      coveredRange: { from: at('00:00'), to: at('11:20') },
      goesOn,
      isNew,
    }
    const names = (isIn = false) => new Set(isIn ? [NAME] : [])
    const told = { awaited: names(awaited), wasIn: names(wasIn), ranFor: names(ran) }
    expect(isMissed(known, answer, told)).toBe(missed)
  })
})

describe("what the project's names tell of a chart's event", () => {
  const named = (name: string, seen?: string) =>
    create(EventNameMetaSchema, { name, lastSeenAt: seen ? timestampFromDate(at(seen)) : undefined })
  const tellOf = (name: string, ...known: ReturnType<typeof named>[]) => {
    const told = whatIsKnown(name, known, [SIGNED_UP, OLD_TRIAL])
    const [lastSeen, counted] = [told?.lastSeenAt, told?.countedAt].map(time => time && timestampDate(time))
    return { name: told?.name, lastSeen, counted }
  }
  const NOTHING = { name: undefined, lastSeen: undefined, counted: undefined }

  it('is when it last came in, or nothing of one that never did', () => {
    expect(tellOf('purchase', named('page_view', '11:50'), named('purchase', '11:40'))).toEqual({
      name: 'purchase',
      lastSeen: at('11:40'),
      counted: at('11:40'),
    })
    expect(tellOf('refund', named('purchase', '11:40'))).toEqual(NOTHING)
  })

  // It counts views of one page alone, and nobody can tell when the last of those was.
  it.each<[string, ReturnType<typeof named>[], ReturnType<typeof tellOf>]>([
    ['nothing while none of its events has come in', [named('purchase', '11:50')], NOTHING],
    [
      'when one of them last did, and when one did that it counts whatever it holds',
      [named('page_view', '11:50'), named('account_created', '11:40')],
      { name: SIGNED_UP_KIND, lastSeen: at('11:50'), counted: at('11:40') },
    ],
    [
      'only the first of these, where that is one that it counts by a filter',
      [named('page_view', '11:50')],
      { name: SIGNED_UP_KIND, lastSeen: at('11:50'), counted: undefined },
    ],
  ])('is of a saved one %s', (_, known, told) => {
    expect(tellOf(SIGNED_UP_KIND, ...known)).toEqual(told)
  })

  it('is nothing of a deleted one, or while the saved ones are not known', () => {
    expect(tellOf(OLD_TRIAL_KIND, named('purchase', '11:50'))).toEqual(NOTHING)
    expect(whatIsKnown(SIGNED_UP_KIND, [named('account_created', '11:40')], null)).toBeUndefined()
  })
})
