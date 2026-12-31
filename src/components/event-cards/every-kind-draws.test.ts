import { type DescField, type DescMessage, ScalarType } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { KINDS } from '@/test/event-kinds'
import { propertyHero } from './heroes'
import { propertiesCard } from './sections'

// Any value of a field's type: a drawing reads what its schema promises, so a value of the right shape draws.
const sampleOf = (field: DescField) => {
  if (field.fieldKind === 'message' && field.message.typeName === 'google.protobuf.Duration') return '75s'
  if (field.fieldKind !== 'scalar') return 'sample'
  switch (field.scalar) {
    case ScalarType.STRING:
      return 'sample'
    case ScalarType.BOOL:
      return true
    case ScalarType.DOUBLE:
    case ScalarType.FLOAT:
      return 2.5
    default:
      return 3
  }
}

const sample = (message: DescMessage) => Object.fromEntries(message.fields.map(field => [field.name, sampleOf(field)]))

// What the SDKs send that a drawing reads: a page view's page, and the screen a click's spot is placed on.
const AUTO = { $url: 'https://pug.sh/pricing', $pageTitle: 'Pricing', $screenWidth: '1440', $screenHeight: '900' }

describe('every well-known event kind', () => {
  it('reads the kinds from the generated protos', () => {
    expect(KINDS.length).toBeGreaterThanOrEqual(127)
    expect(KINDS.map(([name]) => name)).toEqual(
      expect.arrayContaining(['page_view', 'signin', 'chat_call_recording_started']),
    )
  })

  it.each(KINDS)('draws %s', (name, message) => {
    expect(propertyHero(name, sample(message), AUTO)?.hero).toBeDefined()
  })

  // An event that sends none of what its drawing reads still opens to a picture: its family's icon, if nothing else.
  it.each(KINDS)('opens %s to a picture when it sends nothing', name => {
    expect(propertiesCard(name, {}, {}).hero).toBeDefined()
  })
})
