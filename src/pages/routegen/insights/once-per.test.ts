import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { looksLikeId, sharedProperties } from './once-per'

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
})
