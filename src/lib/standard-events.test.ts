import { describe, expect, it } from 'vitest'
import { KINDS } from '@/test/event-kinds'
import { i18n } from './language'
import { STANDARD_EVENTS } from './standard-events'

const kinds = KINDS.map(([name]) => name)

describe('what each standard event means', () => {
  it('is said of every kind in the protos, and of no other', () => {
    expect(STANDARD_EVENTS.map(({ name }) => name).toSorted()).toEqual(kinds.toSorted())
  })

  it('is one short line, a sentence', () => {
    const lines = STANDARD_EVENTS.map(({ meaning }) => i18n._(meaning))
    expect(lines.filter(line => !/^[A-Z][^.]*\.$/.test(line) || line.length > 75)).toEqual([])
  })

  it('is said of no two alike', () => {
    const lines = STANDARD_EVENTS.map(({ meaning }) => i18n._(meaning))
    expect(new Set(lines).size).toBe(kinds.length)
  })
})
