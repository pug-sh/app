import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { SortChip } from '@/components/sort-controls'
import { expectToGiveWay } from '@/test/long-name'
import { FilterChip } from './filter-chip'
import { createFilter } from './filter-model'
import { BreakdownChip, EventChip } from './pickers'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({}) }
})

const NAME = 'subscription_renewal_payment_method_declined'
const none = () => {}
const filter = (property: string, value: string) => (
  <FilterChip
    filter={createFilter(property, PropertySource.PROFILE, FilterOperator.EQUALS, value)}
    onRemove={none}
    onUpdate={none}
  />
)

it.each<[string, ReactElement]>([
  ['an event', <EventChip value={NAME} onChange={none} clearable events={[]} eventsLoaded schemaError={null} />],
  ["a filter's property", filter(NAME, 'IN')],
  ["a filter's value", filter('$country', NAME)],
  ['a breakdown', <BreakdownChip property={NAME} onRemove={none} />],
  ['a sort', <SortChip label={NAME} mono direction="desc" valueKind="text" onFlip={none} onRemove={none} />],
])('cuts the long name of %s short, never its ×', (_, chip) => {
  render(chip)
  expectToGiveWay(screen.getByText(NAME))
})
