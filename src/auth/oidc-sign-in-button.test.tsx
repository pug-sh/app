import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { AuthProviderConfigSchema, AuthProviderType } from '@/api/genproto/public/auth/v1/auth_pb'
import { OIDCSignInButton } from './oidc-sign-in-button'

// Our analytics records only a clicked element's own text, so a label in a <span> would leave the click without words.
it('holds its label itself', () => {
  const provider = create(AuthProviderConfigSchema, {
    id: 'google',
    type: AuthProviderType.OIDC,
    displayName: 'Google',
  })
  render(
    <OIDCSignInButton provider={provider} disabled={false} loading={false} onBegin={() => {}} onError={() => {}} />,
  )

  const button = screen.getByRole('button', { name: 'Continue with Google' })
  const own = [...button.childNodes].filter(node => node instanceof Text).map(node => node.data)
  expect(own.join('')).toBe('Continue with Google')
})
