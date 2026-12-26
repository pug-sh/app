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
    // However it is written.
    'FirstName',
    'firstname',
    'FIRST_NAME',
    'last-name',
    'Full Name',
    'AvatarUrl',
    'avatarURL',
    'Photo_Url',
    // Names and pictures that Pug shows nobody by.
    'username',
    'user_name',
    'nickname',
    'surname',
    'given_name',
    'familyName',
    'billingFirstName',
    'profile_picture',
    'user_avatar',
    'photo',
  ])('is so under %s', key => {
    expect(namesOnePerson(key, 'pro')).toBe(true)
  })

  it.each([
    'plan',
    'company',
    'paid',
    'grid',
    'phone_model',
    'mobile_app_version',
    'idea',
    'valid',
    'plan_name',
    'company_name',
    'screen_name',
    'last_campaign_name',
    'blast_name',
    'photo_count',
  ])("isn't under %s", key => {
    expect(namesOnePerson(key, 'pro')).toBe(false)
  })

  it.each([
    ['an email address', 'ana@example.com'],
    ['an email address in a text', 'Ana <ana@example.com>'],
    ['a phone number', '+1 (555) 010-0199'],
    ['a phone number with dots', '555.010.0199'],
    ['a phone number without anything', '15550100199'],
    ['an account number', '1234567890123456789'],
    ['a UUID', '3f2a8c1e-0000-4000-8000-00000000000a'],
    ['an ID in one piece', '64b7f0c2e4b0a1a2b3c4d5e6'],
    ['an ID behind a prefix', 'user_2AbCdEfGhIjKlMnOpQrStUvWxYz'],
  ])('is so for %s, under any key', (_name, value) => {
    expect(namesOnePerson('contact', value)).toBe(true)
  })

  it.each([
    'Acme',
    'Harbour Lights',
    '250',
    '4.5',
    '10.15.7',
    '2026-12-26',
    '2026-12-26T10:30:00.000Z',
    'summer-sale-2026-retargeting',
    'https://example.com/pricing?plan=pro',
    'https://example.com/p/64b7f0c2e4b0a1a2b3c4d5e6',
    'internationalization',
  ])("isn't for %s", value => {
    expect(namesOnePerson('source', value)).toBe(false)
  })
})
