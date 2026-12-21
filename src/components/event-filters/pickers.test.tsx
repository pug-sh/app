import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertyPickerList } from './pickers'

// Ingest takes property names of any length, but no query takes one past 1,024 characters.
const TOO_LONG = 'p'.repeat(1025)
// 1,024 characters in 2,048 UTF-16 units: the limit counts characters.
const LONGEST = String.fromCodePoint(0x1f600).repeat(1024)

it('does not offer a property name too long for any query to use', () => {
  const schema = create(GetFilterSchemaResponseSchema, {
    autoPropertyKeys: [{ name: `$${TOO_LONG}` }, { name: '$os' }],
    customPropertyKeys: [{ name: TOO_LONG }, { name: LONGEST }, { name: 'plan' }],
    profilePropertyKeys: [{ name: TOO_LONG }],
  })
  render(
    <PropertyPickerList
      schema={schema}
      schemaError={null}
      placeholder="Search properties..."
      mode={{ kind: 'pick' }}
      onSelect={vi.fn()}
    />,
  )

  expect(screen.getByText('$os')).toBeTruthy()
  expect(screen.getByText('plan')).toBeTruthy()
  expect(screen.getByText(LONGEST)).toBeTruthy()
  // Listed as a custom key and as a profile key.
  expect(screen.queryAllByText(TOO_LONG)).toEqual([])
  expect(screen.queryAllByText(`$${TOO_LONG}`)).toEqual([])
  // Its one key is gone, so the group goes with it.
  expect(screen.queryByText('Profile')).toBeNull()
})
