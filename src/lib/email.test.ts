import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { describe, expect, it } from 'vitest'
import { InviteMemberRequestSchema, OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  DiscoverSignInRequestSchema,
  RequestMagicLinkRequestSchema,
  SignInWithEmailRequestSchema,
} from '@/api/genproto/public/auth/v1/auth_pb'
import { EMAIL_PATTERN, holdsEmail } from './email'

const validator = createValidator()

// Every request a form's address goes out in, under the backend's own rules, with the other fields valid.
const backendAccepts = (email: string) =>
  [
    validator.validate(DiscoverSignInRequestSchema, create(DiscoverSignInRequestSchema, { email })),
    validator.validate(RequestMagicLinkRequestSchema, create(RequestMagicLinkRequestSchema, { email })),
    validator.validate(
      SignInWithEmailRequestSchema,
      create(SignInWithEmailRequestSchema, { email, password: 'hunter22' }),
    ),
    validator.validate(
      InviteMemberRequestSchema,
      create(InviteMemberRequestSchema, { email, orgId: 'org-a', role: OrgRole.MEMBER }),
    ),
  ].every(result => result.kind === 'valid')

const dotAfterAt = (email: string) => email.slice(email.lastIndexOf('@') + 1).includes('.')

describe('EMAIL_PATTERN', () => {
  it.each([
    'bo@acme.com',
    // The characters the HTML standard allows before the @. Zod's own check took ' and +, and refused the rest.
    'bo&co@acme.com',
    "o'neil+pug@acme.com",
    'j!m#1$%*/=?^_`{|}~@corp.example',
    // The standard allows a dot anywhere before the @.
    '.bo@acme.com',
    'b..o@acme.com',
    'bo.@acme.com',
    'bo@sub.acme.co.uk',
    'bo@acme.c',
    'bo@example.xn--p1ai',
    'bo@127.0.0.1',
    // A domain's labels hold letters, digits and inner hyphens, at most 63 of them.
    'bo@acme-.com',
    'bo@-acme.com',
    'bo@acme..com',
    'bo@acme.com.',
    `bo@${'a'.repeat(63)}.com`,
    `bo@${'a'.repeat(64)}.com`,
    // ASCII only, and no quoted or bracketed forms.
    'bö@acme.com',
    'bo@äcme.com',
    'bo @acme.com',
    '"bo"@acme.com',
    'bo@[127.0.0.1]',
    'bo',
    'bo@',
    '@acme.com',
    '',
    // The pattern's one rule of its own.
    'bo@localhost',
    'you@gmail',
  ])('takes %j only where the backend does, with a dot after the @', email => {
    expect(EMAIL_PATTERN.test(email)).toBe(backendAccepts(email) && dotAfterAt(email))
  })

  // Pins that the dot is a rule of the pattern's own, not one the backend already has.
  it('refuses a dotless address the backend takes', () => {
    expect(backendAccepts('bo@localhost')).toBe(true)
    expect(EMAIL_PATTERN.test('bo@localhost')).toBe(false)
  })
})

describe('holdsEmail', () => {
  it.each([
    'bo@acme.com',
    "o'neil+pug@sub.acme.co.uk",
    'bo@example.xn--p1ai',
    'bö@äcme.рф',
    'Signed in as bo@acme.com.',
    'Bo <bo@acme.com>',
    'https://acme.com/?for=bo@acme.com',
    '/users/bo@acme.com/orders',
    // As encodeURIComponent writes it.
    '/users/bo%40acme.com',
  ])('is so for %j', text => {
    expect(holdsEmail(text)).toBe(true)
  })

  it.each(['', 'Acme', 'bo@home', 'Lunch @ Acme. Join us', '/@acme/pricing.html', '/react@19.1.0/docs', '40%40'])(
    "isn't for %j",
    text => {
      expect(holdsEmail(text)).toBe(false)
    },
  )
})
