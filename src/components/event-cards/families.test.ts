import { describe, expect, it } from 'vitest'
import { EVENT_FAMILY_FILES, familyOf } from './families'

describe('familyOf', () => {
  it('names a well-known kind by the proto file it is defined in', () => {
    expect([familyOf('add_to_cart'), familyOf('page_view'), familyOf('api_key_created')]).toEqual([
      'commerce',
      'navigation',
      'api',
    ])
  })

  it('reads a kind sent under another name as the kind it stands for', () => {
    expect([familyOf('addToCart'), familyOf('refund')]).toEqual(['commerce', 'commerce'])
  })

  it("has no family for the customer's own kinds", () => {
    expect(familyOf('tab_selected')).toBeUndefined()
  })

  // A family is named twice, as its key and in its file's name: a key on the wrong file misnames every kind in it.
  it.each(Object.entries(EVENT_FAMILY_FILES))('keys %s by its own file', (family, file) => {
    expect(file.name).toBe(`common/events/v1/${family}_events`)
  })
})
