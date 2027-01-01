import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import type { SortActivityOption } from './sort-options'

const { getPropertyValues } = vi.hoisted(() => ({ getPropertyValues: vi.fn() }))
const { testHeaders, testProject } = await vi.hoisted(async () => {
  const { atom } = await import('jotai')
  return { testHeaders: atom({ 'x-project-id': 'p1' }), testProject: atom({ id: 'p1' }) }
})
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getPropertyValues }) }
})
vi.mock('@/data/workspace.atoms', () => ({ activeProjectAtom: testProject, projectHeaderAtom: testHeaders }))

const { FilterBuilder } = await import('./filter-builder')

const schema = create(GetFilterSchemaResponseSchema, {
  autoPropertyKeys: [{ name: '$country', valueType: PropertyValueType.STRING }],
  profilePropertyKeys: [
    { name: 'plan', valueType: PropertyValueType.STRING },
    { name: 'seats', valueType: PropertyValueType.INTEGER },
    { name: 'renews', valueType: PropertyValueType.DATETIME },
    { name: 'beta', valueType: PropertyValueType.BOOLEAN },
    { name: 'first_name', valueType: PropertyValueType.STRING },
  ],
})

const activity: SortActivityOption[] = [
  { id: 'lastSeen', label: 'Last seen', valueKind: 'date' },
  { id: 'views', label: 'Views', valueKind: 'number' },
]

// Renders the builder and opens it. `fail` swaps in a schema that failed to load. `full` renders it over a full
// filter list, and `userId` with the User ID step.
const mount = ({
  sorting = true,
  initial = schema,
  activitySorts = activity,
  sortDisabledReason,
  full = false,
  userId = false,
}: {
  sorting?: boolean
  initial?: GetFilterSchemaResponse | null
  activitySorts?: SortActivityOption[]
  sortDisabledReason?: (property: string, source: PropertySource) => string | null
  full?: boolean
  userId?: boolean
} = {}) => {
  const onAdd = vi.fn()
  const onSort = vi.fn()
  const onUserIdSet = vi.fn()
  const sort = sorting
    ? {
        activity: activitySorts,
        canSortProperty: (property: string) => property !== 'first_name',
        sortDisabledReason,
        onSort,
      }
    : undefined
  const view = (current: GetFilterSchemaResponse | null, schemaError: string | null) => (
    <Provider>
      <FilterBuilder
        schema={current}
        schemaError={schemaError}
        onAdd={onAdd}
        sort={sort}
        onUserIdSet={userId ? onUserIdSet : undefined}
        disabled={full ? { reason: 'Up to 20 filters' } : undefined}
      />
    </Provider>
  )
  const { rerender } = render(view(initial, null))
  fireEvent.click(screen.getByText('Filter'))
  return { onAdd, onSort, onUserIdSet, fail: (message: string) => rerender(view(null, message)) }
}

const inDocumentOrder = (...elements: Element[]) =>
  elements.every(
    (element, i) =>
      i === 0 || (elements[i - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  )

beforeEach(() => {
  getPropertyValues.mockResolvedValue({ values: [] })
})

describe('the sort step in + Filter', () => {
  // Every other page that mounts the builder passes no sort prop, and must see exactly what it saw before.
  it('offers no sort without the sort prop', async () => {
    mount({ sorting: false })
    fireEvent.click(await screen.findByRole('option', { name: 'plan' }))

    expect(screen.queryByText('Activity')).toBeNull()
    expect(screen.getByText('equals')).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: /^Sort / })).toHaveLength(0)
  })

  // A sort the page offers but can't run over its current range stays in the list, greyed, with the reason
  // under it: hiding it would leave the member wondering why this property has none.
  it('greys the sorts out with the reason the page gives', async () => {
    const { onSort } = mount({ sortDisabledReason: () => 'Needs a time range of at most 14 days' })
    fireEvent.click(await screen.findByRole('option', { name: 'plan' }))

    const sorts = screen.getAllByRole('button', { name: /^Sort / })
    expect(sorts.map(button => button.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    expect(screen.getByText('Needs a time range of at most 14 days')).toBeTruthy()
    fireEvent.click(sorts[0])
    expect(onSort).not.toHaveBeenCalled()
  })

  it.each([
    ['plan', 'Sort A to Z', 'Sort Z to A'],
    ['seats', 'Sort Highest first', 'Sort Lowest first'],
    ['renews', 'Sort Newest first', 'Sort Oldest first'],
    ['beta', 'Sort A to Z', 'Sort Z to A'],
  ])('words the sort options for %s by its type, after its operators', async (property, first, second) => {
    mount()
    fireEvent.click(await screen.findByRole('option', { name: property }))

    expect(
      inDocumentOrder(
        screen.getByText('equals'),
        screen.getByRole('separator'),
        screen.getByRole('button', { name: first }),
        screen.getByRole('button', { name: second }),
      ),
    ).toBe(true)
  })

  // A number or date property lists twelve operators, more than the list's box shows. Inside that box the
  // sorts sat below the fold, and macOS draws no scrollbar to say there is more.
  it('keeps the sorts outside the scrolling operator list', async () => {
    mount()
    fireEvent.click(await screen.findByRole('option', { name: 'seats' }))

    const operators = screen.getByText('equals').closest('button')?.parentElement as HTMLElement
    expect(operators.className).toContain('overflow-auto')
    expect(operators.contains(screen.getByRole('button', { name: 'Sort Highest first' }))).toBe(false)
    expect(operators.contains(screen.getByRole('button', { name: 'Sort Lowest first' }))).toBe(false)
  })

  it('sorts by the picked property and closes', async () => {
    const { onAdd, onSort } = mount()
    fireEvent.click(await screen.findByRole('option', { name: 'plan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sort Z to A' }))

    expect(onSort).toHaveBeenCalledTimes(1)
    expect(onSort).toHaveBeenCalledWith({ kind: 'property', property: 'plan', source: PropertySource.PROFILE }, 'desc')
    expect(onAdd).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sort A to Z' })).toBeNull())
    expect(screen.getByText('Filter').closest('button')?.getAttribute('aria-expanded')).toBe('false')
  })

  // The server refuses a trait name outside its pattern, so offering the sort would only fail the list.
  it("offers no sort for a property the page can't sort by", async () => {
    mount()
    fireEvent.click(await screen.findByRole('option', { name: 'first_name' }))

    expect(screen.getByText('equals')).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: /^Sort / })).toHaveLength(0)
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('lists Activity after the properties, with only its sorts', async () => {
    const { onSort } = mount()
    await screen.findByRole('option', { name: 'Views' })
    expect(inDocumentOrder(screen.getByText('Profile'), screen.getByText('Activity'))).toBe(true)

    fireEvent.click(screen.getByRole('option', { name: 'Views' }))
    expect(screen.queryByText('equals')).toBeNull()
    expect(screen.getByRole('button', { name: 'Activity' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Sort / }).map(button => button.textContent)).toEqual([
      'Sort Highest first',
      'Sort Lowest first',
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Sort Lowest first' }))
    expect(onSort).toHaveBeenCalledWith({ kind: 'activity', id: 'views' }, 'asc')
  })

  // The Activity group is always listed, which hides the picker's own empty line, so the builder still has
  // to say the properties are on their way, or that they never came.
  it('says the properties are loading or failed beside Activity', async () => {
    const { fail } = mount({ initial: null })
    expect(await screen.findByRole('option', { name: 'Views' })).toBeTruthy()
    expect(screen.getByText('Loading...')).toBeTruthy()

    fail('boom')
    expect(screen.getByText('Failed to load')).toBeTruthy()
  })

  // Events sorts by properties alone, and a heading over an empty group reads as a list that failed to load.
  it('draws no Activity group when the page lists no activity sorts', async () => {
    mount({ activitySorts: [] })
    await screen.findByRole('option', { name: 'plan' })
    expect(screen.queryByText('Activity')).toBeNull()
  })
})

// A full list takes no more filters, but a sort or the user adds none, so + Filter stays open for them where the page
// offers them.
describe('+ Filter over a full filter list', () => {
  it('offers the sorts, with the limit in place of the operators', async () => {
    const { onAdd, onSort } = mount({ full: true })
    fireEvent.click(await screen.findByRole('option', { name: 'plan' }))

    expect(screen.getByText('Up to 20 filters')).toBeTruthy()
    expect(screen.queryByText('equals')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sort Z to A' }))
    expect(onSort).toHaveBeenCalledWith({ kind: 'property', property: 'plan', source: PropertySource.PROFILE }, 'desc')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it("says only the limit for a property it can't sort by", async () => {
    mount({ full: true })
    fireEvent.click(await screen.findByRole('option', { name: 'first_name' }))

    expect(screen.getByText('Up to 20 filters')).toBeTruthy()
    expect(screen.queryByText('equals')).toBeNull()
    expect(screen.queryAllByRole('button', { name: /^Sort / })).toHaveLength(0)
  })

  it('still sorts by activity', async () => {
    const { onSort } = mount({ full: true })
    fireEvent.click(await screen.findByRole('option', { name: 'Views' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sort Lowest first' }))

    expect(onSort).toHaveBeenCalledWith({ kind: 'activity', id: 'views' }, 'asc')
  })

  it('still picks the user', async () => {
    const { onAdd, onUserIdSet } = mount({ full: true, sorting: false, userId: true })
    fireEvent.click(await screen.findByRole('option', { name: 'User ID' }))
    fireEvent.change(screen.getByPlaceholderText('Type a value...'), { target: { value: 'user-42' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    expect(onUserIdSet).toHaveBeenCalledWith('user-42')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('turns faint and names the limit where it only adds filters', () => {
    mount({ full: true, sorting: false })

    const button = screen.getByRole('button', { name: 'Filter', description: 'Up to 20 filters' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(screen.queryByRole('option')).toBeNull()
  })
})
