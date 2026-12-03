import { describe, expect, it } from 'vitest'
import { PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { sortDirectionLabel, sortDirections, sortValueKind } from './sort-options'

// The wording a sort is offered in follows the kind of value it orders: letters for text, size for numbers,
// age for dates. A property with no schema entry is treated as text.
describe('sort wording', () => {
  it.each([
    [PropertyValueType.STRING, 'text'],
    [PropertyValueType.BOOLEAN, 'text'],
    [PropertyValueType.UNSPECIFIED, 'text'],
    [undefined, 'text'],
    [PropertyValueType.INTEGER, 'number'],
    [PropertyValueType.FLOAT, 'number'],
    [PropertyValueType.DATETIME, 'date'],
  ])('reads value type %s as %s', (type, kind) => expect(sortValueKind(type)).toBe(kind))

  it.each([
    ['text', ['A to Z', 'Z to A']],
    ['number', ['Highest first', 'Lowest first']],
    ['date', ['Newest first', 'Oldest first']],
  ] as const)('words the %s pair in order', (kind, phrases) =>
    expect(sortDirections(kind).map(direction => sortDirectionLabel(kind, direction))).toEqual(phrases),
  )

  it('puts ascending first for text, descending first for numbers and dates', () => {
    expect(sortDirections('text')).toEqual(['asc', 'desc'])
    expect(sortDirections('number')).toEqual(['desc', 'asc'])
    expect(sortDirections('date')).toEqual(['desc', 'asc'])
  })
})
