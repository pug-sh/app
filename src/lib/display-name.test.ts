import { describe, expect, it } from 'vitest'
import { CreateRequestSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { cleanName, cutName } from './display-name'

const { displayName: NAME } = CreateRequestSchema.field

describe('a name that somebody types', () => {
  it('is cut where the server would refuse it, which counts an emoji as one character', () => {
    expect(cutName('a'.repeat(41), NAME)).toBe('a'.repeat(40))
    expect(cutName('🎉'.repeat(41), NAME)).toBe('🎉'.repeat(40))
    expect(cutName('  as it is typed  ', NAME)).toBe('  as it is typed  ')
  })

  it('is sent on one line, without spare spaces and without what nobody can see', () => {
    expect(cleanName('  Signed\n\tup \u0007 ', NAME)).toBe('Signed up')
    expect(cleanName(' \n ', NAME)).toBe('')
  })

  it('never ends in the space that it was cut at', () => {
    expect(cleanName(`${'a'.repeat(39)} b`, NAME)).toBe('a'.repeat(39))
  })
})
