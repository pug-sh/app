import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'

const { getPropertyValues, lacksVisits } = vi.hoisted(() => ({ getPropertyValues: vi.fn(), lacksVisits: vi.fn() }))
const { lacksVisitsAtom, testHeaders, testProject } = await vi.hoisted(async () => {
  const { atom } = await import('jotai')
  return {
    lacksVisitsAtom: atom(false),
    testHeaders: atom({ 'x-project-id': 'p1' }),
    testProject: atom({ id: 'p1' }),
  }
})
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getPropertyValues }) }
})
vi.mock('@/data/workspace.atoms', () => ({ activeProjectAtom: testProject, projectHeaderAtom: testHeaders }))
vi.mock('@/network/transport', () => ({ lacksVisits, lacksVisitsAtom }))

const { FilterBuilder } = await import('./filter-builder')
const { FilterChip } = await import('./filter-chip')
const { createFilter } = await import('./filter-model')

const { AUTO, CUSTOM, SESSION_ENTRY, SESSION_EXIT } = PropertySource
const { STRING } = PropertyValueType
const { EQUALS, IN } = FilterOperator

const SOURCES = ['$referrerDomain', '$channel', '$utmSource', '$utmMedium', '$utmCampaign']

// The server lists pug's own properties in every project, with a count of 0 where no event has them.
const project = (kinds: string[], sent: string[]) =>
  create(GetFilterSchemaResponseSchema, {
    events: kinds.map(name => ({ name, count: 9n })),
    autoPropertyKeys: ['$country', '$pathname', ...SOURCES].map(name => ({
      name,
      valueType: STRING,
      count: sent.includes(name) ? 9n : 0n,
    })),
    customPropertyKeys: sent
      .filter(name => !name.startsWith('$'))
      .map(name => ({ name, valueType: STRING, count: 9n })),
  })

const WEBSITE = project(['purchase', 'page_view'], ['$country', '$pathname', ...SOURCES])
// What a chart of purchases can be filtered by: they have no page.
const OF_PURCHASES = create(GetFilterSchemaResponseSchema, {
  autoPropertyKeys: [{ name: '$country', valueType: STRING, count: 9n }],
})

let store = createStore()

// The server's answer once it is asked, which then holds for the whole page.
const answer = (lacks: boolean) =>
  lacksVisits.mockImplementation(async () => {
    store.set(lacksVisitsAtom, lacks)
    return lacks
  })

beforeEach(() => {
  store = createStore()
  getPropertyValues.mockReset()
  getPropertyValues.mockResolvedValue({ values: ['/', '/search'] })
  lacksVisits.mockReset()
  answer(false)
})

const openBuilder = (props: Partial<Parameters<typeof FilterBuilder>[0]> = {}) => {
  const onAdd = vi.fn()
  render(
    <Provider store={store}>
      <FilterBuilder schema={OF_PURCHASES} schemaError={null} onAdd={onAdd} {...props} />
    </Provider>,
  )
  fireEvent.click(screen.getByText('Filter'))
  return onAdd
}

// The picker's groups in their order, each with what it lists.
const groups = async () => {
  await screen.findByText('$country')
  return [...document.querySelectorAll('[cmdk-group]')].map(group => [
    group.querySelector('[cmdk-group-heading]')?.textContent,
    ...[...group.querySelectorAll('[cmdk-item]')].map(item => item.firstElementChild?.textContent),
  ])
}

describe('the group Visit in + Filter', () => {
  it('comes first on a website, whatever its chart counts', async () => {
    openBuilder({ visitsOf: WEBSITE })
    expect(await groups()).toEqual([
      ['Visit', 'Entry page', 'Exit page', 'Referrer', 'Channel', 'Source', 'Medium', 'Campaign'],
      ['System', '$country'],
    ])
  })

  it.each([
    [
      'screens in an app',
      project(['screen_view'], ['screenName', '$channel']),
      ['Visit', 'Entry screen', 'Exit screen', 'Channel'],
    ],
    [
      'both in a project with a website and an app',
      project(['page_view', 'screen_view'], ['$pathname', 'screenName', '$referrerDomain']),
      ['Visit', 'Entry page', 'Exit page', 'Entry screen', 'Exit screen', 'Referrer'],
    ],
    // The server finds where a visit began by these two events alone.
    ['nothing where page views have another name', project(['pageview'], ['$pathname', '$referrerDomain']), undefined],
    ['nothing where no page view says anything', project(['page_view'], ['$country']), undefined],
    ['nothing until the project is known', null, undefined],
  ])('has %s', async (_, visitsOf, group) => {
    openBuilder({ visitsOf })
    expect(await groups()).toEqual([group, ['System', '$country']].filter(Boolean))
  })

  // There is no scrollbar, so the next group has to show that more follow.
  it('makes the list taller where its rows would fill it', () => {
    const list = () => document.querySelector('[data-slot="command-list"]')?.className
    const both = project(['page_view', 'screen_view'], ['$pathname', 'screenName', ...SOURCES])
    openBuilder({ visitsOf: both })
    expect(list()).toContain('max-h-[min(21rem,')
    cleanup()
    openBuilder({ visitsOf: WEBSITE })
    expect(list()).toContain('max-h-72')
  })

  const headings = async () => (await groups()).map(([heading]) => heading)

  it('is only there where a whole chart is filtered', async () => {
    openBuilder({ schema: WEBSITE })
    expect(await headings()).toEqual(['System'])
  })

  it('goes where the server is from before filters by visits', async () => {
    answer(true)
    openBuilder({ visitsOf: WEBSITE })
    await waitFor(async () => expect(await headings()).toEqual(['System']))
  })

  it('stays where the server leaves that open, since no filter reaches one that is', async () => {
    lacksVisits.mockRejectedValue(new Error('down'))
    openBuilder({ visitsOf: WEBSITE })
    await act(async () => {})
    expect(await headings()).toEqual(['Visit', 'System'])
  })

  it('asks the server for that once it is open, and only with such filters to offer', async () => {
    openBuilder({ visitsOf: project(['signup'], ['$country']) })
    await act(async () => {})
    cleanup()
    render(
      <Provider store={store}>
        <FilterBuilder schema={OF_PURCHASES} schemaError={null} onAdd={vi.fn()} visitsOf={WEBSITE} />
      </Provider>,
    )
    await act(async () => {})
    expect(lacksVisits).not.toHaveBeenCalled()

    await act(async () => void fireEvent.click(screen.getByText('Filter')))
    expect(lacksVisits).toHaveBeenCalledTimes(1)
  })

  it('adds a filter by where visits began, with the values that pages have', async () => {
    const onAdd = openBuilder({ visitsOf: WEBSITE })
    fireEvent.click(await screen.findByText('Entry page'))

    expect(screen.getByRole('button', { name: 'Visit' })).toBeTruthy()
    expect(screen.getByText('Entry page').className).not.toContain('font-mono')
    expect(screen.queryByText('greater than')).toBeNull()

    fireEvent.click(screen.getByText('equals'))
    await waitFor(() => expect(getPropertyValues).toHaveBeenCalledTimes(1))
    expect(getPropertyValues.mock.calls[0][0]).toEqual({ propertyKey: '$pathname', source: AUTO, eventKind: '' })
    fireEvent.click(await screen.findByText('/search'))
    fireEvent.click(screen.getByText('Apply'))
    expect(onAdd.mock.calls).toEqual([[createFilter('$pathname', SESSION_ENTRY, EQUALS, '/search')]])
  })

  it('finds them by what they are called', async () => {
    const onAdd = openBuilder({ visitsOf: project(['screen_view'], ['screenName']) })
    fireEvent.change(await screen.findByPlaceholderText('Filter by property...'), { target: { value: 'exit' } })
    fireEvent.click(await screen.findByText('Exit screen'))
    fireEvent.click(screen.getByText('is set'))
    expect(onAdd.mock.calls).toEqual([[createFilter('screenName', SESSION_EXIT, FilterOperator.IS_SET)]])
  })
})

describe('the chip of a filter by visits', () => {
  const chip = (filter: ReturnType<typeof createFilter>) => {
    const onUpdate = vi.fn()
    const { container } = render(
      <Provider>
        <FilterChip filter={filter} onRemove={vi.fn()} onUpdate={onUpdate} />
      </Provider>,
    )
    return { onUpdate, parts: [...(container.firstElementChild?.children ?? [])].map(part => part.textContent) }
  }

  it.each([
    ['$pathname', SESSION_ENTRY, '/search', ['Visit', 'Entry page', '=', '/search']],
    ['$pathname', SESSION_EXIT, '/cart', ['Visit', 'Exit page', '=', '/cart']],
    ['screenName', SESSION_ENTRY, 'Home', ['Visit', 'Entry screen', '=', 'Home']],
    ['$referrerDomain', SESSION_ENTRY, 'google.com', ['Visit', 'Referrer', '=', 'google.com']],
    ['$utmCampaign', SESSION_ENTRY, 'spring', ['Visit', 'Campaign', '=', 'spring']],
    // An assistant can ask for any property of a visit's first page or its last.
    ['$country', SESSION_ENTRY, 'IN', ['Visit', '$country at the start', '=', 'India']],
    ['$referrerDomain', SESSION_EXIT, 'google.com', ['Visit', '$referrerDomain at the end', '=', 'google.com']],
    ['$pathname', AUTO, '/search', ['$pathname', '=', '/search']],
  ])('says what %s from %i is about', (property, source, value, parts) => {
    expect(chip(createFilter(property, source, EQUALS, value)).parts.slice(0, -1)).toEqual(parts)
  })

  it('keeps a name of the project in its own letters', () => {
    chip(createFilter('plan', SESSION_ENTRY, EQUALS, 'pro'))
    const name = screen.getByText('plan')
    expect([name.getAttribute('translate'), name.className]).toEqual(['no', expect.stringContaining('font-mono')])
  })

  it.each([
    ['$pathname', AUTO],
    ['screenName', CUSTOM],
  ])('offers the values that %s has on events, and stays about visits', async (property, source) => {
    const { onUpdate } = chip(createFilter(property, SESSION_ENTRY, IN, ['/search']))
    fireEvent.click(screen.getByRole('button', { name: '/search' }))
    await waitFor(() => expect(getPropertyValues).toHaveBeenCalledTimes(1))
    expect(getPropertyValues.mock.calls[0][0]).toEqual({ propertyKey: property, source, eventKind: '' })

    const input = await screen.findByPlaceholderText('Type value, Enter/comma to add')
    fireEvent.change(input, { target: { value: '/cart' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onUpdate.mock.calls).toEqual([[createFilter(property, SESSION_ENTRY, IN, ['/search', '/cart'])]])
  })
})
