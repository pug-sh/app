import type { JsonObject } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { traitValueText } from './_trait-value'

type Case = { name: string; properties: JsonObject | undefined; path: string }

describe('traitValueText', () => {
  it.each<Case & { expected: string }>([
    { name: 'a string', properties: { plan: 'pro' }, path: 'plan', expected: 'pro' },
    { name: 'a number', properties: { seats: 42 }, path: 'seats', expected: '42' },
    { name: 'a boolean', properties: { beta: false }, path: 'beta', expected: 'false' },
    { name: 'a nested value', properties: { address: { city: 'Pune' } }, path: 'address.city', expected: 'Pune' },
    { name: 'a list', properties: { tags: ['a', 'b'] }, path: 'tags', expected: '["a","b"]' },
    { name: 'an object', properties: { meta: { a: 1 } }, path: 'meta', expected: '{"a":1}' },
  ])('shows $name', ({ properties, path, expected }) => {
    expect(traitValueText(properties, path)).toBe(expected)
  })

  // The server sorts an empty value as no value, so the cell shows none either.
  it.each<Case>([
    { name: 'an empty string', properties: { plan: '' }, path: 'plan' },
    { name: 'null', properties: { plan: null }, path: 'plan' },
    { name: 'a missing key', properties: {}, path: 'plan' },
    { name: 'no properties', properties: undefined, path: 'plan' },
    { name: 'a step into a string', properties: { address: 'x' }, path: 'address.city' },
    // The server reads every dot as a step, so a key with a dot in it is never what a dotted name sorts by.
    { name: 'a key with a dot in it', properties: { 'a.b': 1 }, path: 'a.b' },
  ])('shows nothing for $name', ({ properties, path }) => {
    expect(traitValueText(properties, path)).toBeUndefined()
  })
})
