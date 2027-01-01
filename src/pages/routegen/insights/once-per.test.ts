import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { FunnelResultSchema, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { byTry } from '@/test/tries'
import { ignoresProperty, looksLikeId, missingId, oncePerOf, sharedProperties } from './once-per'

describe('looksLikeId', () => {
  it.each([
    'id',
    'ID',
    'attempt_id',
    'attempt-id',
    'attempt.id',
    'ORDER_ID',
    'attemptId',
    'orderID',
    'try2Id',
    'jobUuid',
  ])('takes %s for an ID', name => {
    expect(looksLikeId(name)).toBe(true)
  })

  it.each(['paid', 'PAID', 'grid', 'android', 'idea', 'id_type', 'level', 'fluid_oz'])(
    'takes %s for something else',
    name => {
      expect(looksLikeId(name)).toBe(false)
    },
  )
})

describe('sharedProperties', () => {
  const sent = (own: string[], system: string[] = []) =>
    create(GetFilterSchemaResponseSchema, {
      customPropertyKeys: own.map(name => ({ name, count: 5n })),
      autoPropertyKeys: system.map(name => ({ name, count: 5n })),
    })

  it('has what the events of every step were sent with, and names like an ID first', () => {
    const steps = [
      sent(['level', 'attempt_id', 'difficulty', 'tier', 'seed'], ['$pathname', '$os']),
      sent(['difficulty', 'attempt_id', 'tier', 'level'], ['$os', '$city', '$pathname']),
      sent(['attempt_id', 'level', 'difficulty', 'reason'], ['$pathname', '$os']),
    ]
    expect(sharedProperties(steps)).toEqual({
      own: ['attempt_id', 'level', 'difficulty'],
      system: ['$pathname', '$os'],
      hasId: true,
    })
  })

  // The server lists Pug's own for every event, and people's beside them.
  it('leaves out what a step never had, what is known of people alone and what no query takes', () => {
    const steps = ['level_started', 'level_completed'].map((_, step) =>
      create(GetFilterSchemaResponseSchema, {
        customPropertyKeys: ['level', 'my id', 'x'.repeat(1025)].map(name => ({ name, count: 5n })),
        autoPropertyKeys: [
          { name: '$os', count: 5n },
          { name: '$pathname', count: step === 0 ? 5n : 0n },
        ],
        profilePropertyKeys: [{ name: 'team_id', count: 5n }],
      }),
    )
    expect(sharedProperties(steps)).toEqual({ own: ['level'], system: ['$os'], hasId: false })
  })

  it('has none before there is a step', () => {
    expect(sharedProperties([])).toEqual({ own: [], system: [], hasId: false })
  })

  describe('with an event that has not come in yet', () => {
    // The server lists Pug's own for it too, with a count of 0.
    const unseen = (...known: string[]) => ({
      ...create(GetFilterSchemaResponseSchema, {
        customPropertyKeys: known.map(name => ({ name })),
        autoPropertyKeys: [{ name: '$os' }, { name: '$pathname' }],
      }),
      unseen: true,
    })

    it('goes by the others, since it can still bring what they have', () => {
      const steps = [
        sent(['level', 'attempt_id'], ['$os']),
        unseen('score'),
        sent(['attempt_id', 'seed'], ['$os', '$city']),
      ]
      expect(sharedProperties(steps)).toEqual({ own: ['attempt_id'], system: ['$os'], hasId: true })
    })

    it('goes by what Pug knows of them while none has', () => {
      const steps = [unseen('price', 'productId', 'my id'), unseen('productId', 'my id', 'amount', 'price')]
      expect(sharedProperties(steps)).toEqual({ own: ['productId', 'price'], system: [], hasId: true })
    })
  })
})

const ofPeople = create(FunnelResultSchema, { series: [{ steps: [{ eventKind: 'level_started', total: 200 }] }] })

describe('oncePerOf', () => {
  it('has the property a funnel went by, and the events of each step', () => {
    const answer = byTry({ level_started: 780, level_completed: 203 }, [
      [780, 0],
      [210, 7],
    ])
    expect(oncePerOf(answer)).toEqual({
      property: 'attempt_id',
      steps: [
        { events: 780, skipped: 0 },
        { events: 210, skipped: 7 },
      ],
    })
  })

  it('has nothing of a funnel that counted people, and of no answer', () => {
    expect(oncePerOf(ofPeople)).toBeUndefined()
    expect(oncePerOf(undefined)).toBeUndefined()
  })
})

// An older server drops what it doesn't know and counts people.
it('knows an answer that went by no property although it was asked to', () => {
  const asked = (...sameProperties: string[]) =>
    create(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL, sameProperties })
  expect(ignoresProperty(asked('attempt_id'), ofPeople)).toBe(true)
  expect(ignoresProperty(asked('attempt_id'), byTry({}, []))).toBe(false)
  expect(ignoresProperty(asked(), ofPeople)).toBe(false)
  expect(ignoresProperty(undefined, ofPeople)).toBe(false)
})

describe('missingId', () => {
  const why = (events: [all: number, without: number][], ...parts: number[][]) => {
    const steps = events.map(([events, skipped]) => ({ events, skipped }))
    const series = parts.map(tries => ({ steps: tries.map(count => ({ count })) }))
    return missingId({ property: 'attempt_id', steps }, series)
  }

  it('takes the steps before a part that starts later for steps they got past', () => {
    const steps = [780, 421, 203, 90].map(events => ({ events, skipped: 0 }))
    const countsOf = (...tries: number[]) => tries.map(count => ({ count }))
    const parts = [{ firstStep: 3, steps: countsOf(203, 90) }]
    expect(missingId({ property: 'attempt_id', steps }, [...parts, { steps: countsOf(577, 0) }])).toBeUndefined()
    const nobody = [{ firstStep: 3, steps: countsOf(203, 0) }, { steps: countsOf(577, 218) }]
    expect(missingId({ property: 'attempt_id', steps }, nobody)).toEqual({ case: 'never', step: 3 })
  })

  it.each<[string, [number, number][], number[]]>([
    [
      'every event has it',
      [
        [780, 0],
        [421, 0],
        [203, 0],
      ],
      [780, 421, 203],
    ],
    [
      'less than one in twenty lacks it',
      [
        [780, 0],
        [1000, 49],
      ],
      [780, 421],
    ],
    [
      'a step has no events, which says nothing of the ID',
      [
        [780, 0],
        [421, 0],
        [0, 0],
      ],
      [780, 421, 0],
    ],
    [
      'the step that nobody gets to has no events',
      [
        [780, 0],
        [0, 0],
        [203, 0],
      ],
      [780, 0, 0],
    ],
    [
      'there are no events at all',
      [
        [0, 0],
        [0, 0],
      ],
      [0, 0],
    ],
  ])('is nothing where %s', (_, events, tries) => {
    expect(why(events, tries)).toBeUndefined()
  })

  it('is the first step, where none of its events has it, before anything else', () => {
    const events: [number, number][] = [
      [780, 780],
      [421, 421],
      [203, 100],
    ]
    expect(why(events, [0, 0, 0])).toEqual({ case: 'start', step: 0 })
    expect(why(events)).toEqual({ case: 'start', step: 0 })
  })

  it('is a later step where none has it', () => {
    expect(
      why(
        [
          [780, 700],
          [421, 0],
          [203, 203],
        ],
        [80, 40, 0],
      ),
    ).toEqual({ case: 'later', step: 2 })
  })

  it('is the first step that nobody gets to with the same one', () => {
    expect(
      why(
        [
          [780, 0],
          [421, 100],
          [203, 0],
        ],
        [780, 0, 0],
      ),
    ).toEqual({ case: 'never', step: 1 })
  })

  it('counts a step as reached if one part of a split gets there', () => {
    const events: [number, number][] = [
      [780, 0],
      [421, 0],
      [203, 0],
    ]
    expect(why(events, [500, 0, 0], [280, 3, 1])).toBeUndefined()
    expect(why(events, [500, 0, 0], [280, 3, 0])).toEqual({ case: 'never', step: 2 })
  })

  it('is the step with the largest share of events without it, not the one with the most', () => {
    expect(
      why(
        [
          [7800, 700],
          [421, 0],
          [203, 83],
        ],
        [7100, 421, 120],
      ),
    ).toEqual({ case: 'some', step: 2, percent: 40 })
  })

  it('says so of a step whatever another one lacks', () => {
    expect(
      why(
        [
          [780, 0],
          [421, 210],
          [0, 0],
        ],
        [780, 211, 0],
      ),
    ).toEqual({ case: 'some', step: 1, percent: 49 })
  })

  // Rounded up, it could read 100% of events of which some have it.
  it.each([
    [50, 1000, 5],
    [29, 100, 29],
    [999, 1000, 99],
  ])('rounds %i of %i down to %i percent', (without, all, percent) => {
    expect(
      why(
        [
          [780, 0],
          [all, without],
        ],
        [780, 1],
      ),
    ).toEqual({ case: 'some', step: 1, percent })
  })
})
