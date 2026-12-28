import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { WeekdayHourResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { EIGHT_WEEKS, type WeekdayHourAnswer, weekOf } from '@/test/weekday-hour-answers'
import { weekdayHour } from './weekday-hour'

const read = (answer: WeekdayHourAnswer) => weekdayHour(create(WeekdayHourResultSchema, answer))

describe('the squares of a week', () => {
  it('are seven rows from Monday, each from midnight', () => {
    const { rows } = read(EIGHT_WEEKS)
    expect(rows.map(({ day }) => day)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(rows.map(({ squares }) => squares.length)).toEqual([24, 24, 24, 24, 24, 24, 24])
    expect(rows[5].squares[18].title).toBe('Saturday, 18:00 to 19:00')
    expect(rows[6].squares[23].title).toBe('Sunday, 23:00 to 24:00')
  })

  it('are shaded from the lowest average up to the highest', () => {
    const { rows } = read(weekOf((weekday, hour) => (weekday - 1) * 24 + hour))
    const shades = rows.flatMap(({ squares }) => squares.map(({ shade }) => shade as number))
    expect(shades[0]).toBe(6)
    expect(shades[167]).toBe(100)
    expect(shades.every((shade, i) => i === 0 || shade >= shades[i - 1])).toBe(true)
  })

  it('are all shaded in full when every hour is alike', () => {
    const { rows } = read(weekOf(() => 12))
    expect(new Set(rows.flatMap(({ squares }) => squares.map(({ shade }) => shade)))).toEqual(new Set([100]))
  })

  it('have no shade and no value for an hour the time range does not have', () => {
    const { rows } = read(weekOf(weekday => (weekday === 1 ? 0 : undefined)))
    expect(rows[0].squares[0]).toMatchObject({ value: 0, hours: 8, shade: 100 })
    expect(rows[1].squares[0]).toMatchObject({ value: undefined, hours: 0, shade: undefined })
  })
})

describe('the figures of a week', () => {
  it('head the grid with an average hour, and name the busiest and the quietest', () => {
    expect(read(EIGHT_WEEKS).figures).toEqual({
      headline: '116',
      unit: 'per hour',
      stats: [
        { label: 'busiest', value: 'Sunday, 01:00 (199)' },
        { label: 'quietest', value: 'Tuesday, 11:00 (59)' },
      ],
    })
  })

  it('weigh each hour by how often the time range has it', () => {
    // Nine Mondays at 10 an hour, and one of every other day at 100.
    const { figures } = read(
      weekOf(
        weekday => (weekday === 1 ? 10 : 100),
        weekday => (weekday === 1 ? 9 : 1),
      ),
    )
    expect(figures.headline).toBe('46')
  })

  it('name no hour that shares its place with another', () => {
    const { figures } = read(weekOf((weekday, hour) => (weekday === 3 && hour === 4 ? 2 : 0)))
    expect(figures.stats).toEqual([{ label: 'busiest', value: 'Wednesday, 04:00 (2)' }])
    expect(read(weekOf(() => 5)).figures.stats).toEqual([])
  })

  it('leave out the hours the time range does not have', () => {
    const { figures } = read(weekOf((weekday, hour) => (weekday === 2 ? hour + 1 : undefined)))
    expect(figures.headline).toBe('13')
    expect(figures.stats).toEqual([
      { label: 'busiest', value: 'Tuesday, 23:00 (24)' },
      { label: 'quietest', value: 'Tuesday, 00:00 (1)' },
    ])
  })

  it('keep the decimals of an average under 10', () => {
    const { figures } = read(weekOf((weekday, hour) => (weekday === 1 && hour === 0 ? 1.5 : 0.375)))
    expect(figures.headline).toBe('0.38')
    expect(figures.stats).toEqual([{ label: 'busiest', value: 'Monday, 00:00 (1.5)' }])
  })

  it('are written as the tile writes its values', () => {
    const format = { kind: VisualizationOptions_YAxisFormat.UNSPECIFIED, suffix: ' visits' }
    const { figures } = weekdayHour(create(WeekdayHourResultSchema, EIGHT_WEEKS), format)
    expect(figures.headline).toBe('116 visits')
  })
})

it('has nothing to draw while no hour of the time range is over', () => {
  expect(read(weekOf(() => undefined))).toMatchObject({ rows: [], figures: { stats: [] } })
})
