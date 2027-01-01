import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'

const { testHeaders, testProject } = await vi.hoisted(async () => {
  const { atom } = await import('jotai')
  return { testHeaders: atom({ 'x-project-id': 'p1' }), testProject: atom({ id: 'p1' }) }
})
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({}) }
})
vi.mock('@/data/workspace.atoms', () => ({ activeProjectAtom: testProject, projectHeaderAtom: testHeaders }))

const { FilterBuilder } = await import('./filter-builder')

const schema = create(GetFilterSchemaResponseSchema, {
  autoPropertyKeys: [{ name: '$country', valueType: PropertyValueType.STRING }],
  customPropertyKeys: [{ name: 'amount', valueType: PropertyValueType.INTEGER }],
  profilePropertyKeys: [
    { name: 'plan', valueType: PropertyValueType.STRING },
    { name: 'seats', valueType: PropertyValueType.INTEGER },
  ],
})

// Whether plan is pro can only be known of somebody with a profile. That it isn't holds for everybody else.
it.each([
  ['plan', ['not equals', 'not contains', 'not in', 'is not set']],
  ['seats', ['not equals', 'not in', 'is not set']],
  ['$country', []],
  ['amount', []],
])('says which conditions on %s match people without a profile too', async (property, conditions) => {
  render(
    <Provider>
      <FilterBuilder schema={schema} schemaError={null} onAdd={() => {}} />
    </Provider>,
  )
  fireEvent.click(screen.getByText('Filter'))
  fireEvent.click(await screen.findByText(property))

  expect(screen.getByText('not equals')).toBeTruthy()
  expect(screen.queryAllByText('or no profile').map(word => word.previousElementSibling?.textContent)).toEqual(
    conditions,
  )
})
