import { describe, expect, it } from 'vitest'
import { resolveTraitName } from './identity-traits'

// A customer can send their own snake_case trait beside the camelCase one: the camelCase one names the person.
describe('resolveTraitName', () => {
  it.each([
    ['a full name', { full_name: 'Augusta King', fullName: 'Ada Lovelace' }, 'Ada Lovelace'],
    ['a display name', { display_name: 'augusta', displayName: 'Ada' }, 'Ada'],
    [
      'a first and last name',
      { first_name: 'Augusta', firstName: 'Ada', last_name: 'King', lastName: 'Lovelace' },
      'Ada Lovelace',
    ],
  ])('reads %s by its camelCase spelling when both arrive', (_, traits, name) => {
    expect(resolveTraitName(traits)).toBe(name)
  })
})
