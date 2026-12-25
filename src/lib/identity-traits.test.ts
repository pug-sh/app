import { describe, expect, it } from 'vitest'
import { namesOnePerson, resolveTraitName } from './identity-traits'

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

describe('namesOnePerson', () => {
  it.each([
    'email',
    '$email',
    'name',
    'full_name',
    'firstName',
    '$last_name',
    'avatarUrl',
    'profile_image_uri',
    'phone',
    'phoneNumber',
    'mobile_no',
    'whatsapp_number',
    'id',
    'user_id',
    'customerId',
    'deviceUUID',
    'crm.contact-id',
  ])('is so for %s', key => {
    expect(namesOnePerson(key)).toBe(true)
  })

  it.each(['plan', 'company', 'paid', 'grid', 'phone_model', 'mobile_app_version', 'idea', 'valid', 'plan_name'])(
    "isn't for %s",
    key => {
      expect(namesOnePerson(key)).toBe(false)
    },
  )
})
