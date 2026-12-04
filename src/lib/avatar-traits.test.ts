import { describe, expect, it } from 'vitest'
import { resolveAvatarUrl } from './avatar-traits'

// A customer can send their own snake_case trait beside the camelCase one: the camelCase one is the picture.
describe('resolveAvatarUrl', () => {
  it.each([
    ['avatar_url', 'avatarUrl'],
    ['profile_image_uri', 'profileImageUri'],
    ['photo_url', 'photoUrl'],
  ])('reads %s by its camelCase spelling, %s, when both arrive', (snake, camel) => {
    const traits = { [snake]: 'https://img.example/old.png', [camel]: 'https://img.example/new.png' }

    expect(resolveAvatarUrl(traits)).toBe('https://img.example/new.png')
  })
})
