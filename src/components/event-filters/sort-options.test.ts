import { describe, expect, it } from 'vitest'
import { PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { sortDirections, sortFlip, sortOffer, sortValueKind } from './sort-options'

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
    ['text', ['Sort A to Z', 'Sort Z to A']],
    ['number', ['Sort Highest first', 'Sort Lowest first']],
    ['date', ['Sort Newest first', 'Sort Oldest first']],
  ] as const)('words the %s pair in order', (kind, phrases) =>
    expect(sortDirections(kind).map(direction => sortOffer(kind, direction))).toEqual(phrases),
  )

  it.each(['text', 'number', 'date'] as const)('says how a %s sort runs, and the other way it can', kind => {
    const [first, second] = sortDirections(kind)
    const said = (direction: typeof first) => sortOffer(kind, direction).replace('Sort ', '')
    expect(sortFlip(kind, first)).toBe(`${said(first)}, sort ${said(second)} instead`)
    expect(sortFlip(kind, second)).toBe(`${said(second)}, sort ${said(first)} instead`)
  })

  it('puts ascending first for text, descending first for numbers and dates', () => {
    expect(sortDirections('text')).toEqual(['asc', 'desc'])
    expect(sortDirections('number')).toEqual(['desc', 'asc'])
    expect(sortDirections('date')).toEqual(['desc', 'asc'])
  })
})
