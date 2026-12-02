import { describe, expect, it } from 'vitest'
import { affiliateReferral } from './affiliate'

describe('affiliateReferral', () => {
  it('reads the referral among other cookies', () => {
    expect(affiliateReferral('sidebar_state=true; endorsely_referral=9b2f6c1e-4d7a-4f0e-8c3b-1a2d3e4f5a6b; x=y')).toBe(
      '9b2f6c1e-4d7a-4f0e-8c3b-1a2d3e4f5a6b',
    )
  })

  it.each([
    ['no cookie', ''],
    ['another cookie of a similar name', 'my_endorsely_referral=abc'],
    ['an empty value', 'endorsely_referral='],
    ['a value past the server cap', `endorsely_referral=${'a'.repeat(65)}`],
    ['a value of another shape', 'endorsely_referral=a%20b'],
    ['a value the script reads as none', 'endorsely_referral=null'],
  ])('sends nothing for %s', (_case, cookie) => {
    expect(affiliateReferral(cookie)).toBeUndefined()
  })
})
