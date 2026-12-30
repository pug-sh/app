import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/color/contrast'
import { fromHex } from '../lib/color/oklch'
import { parseColor } from '../lib/color/parse'
import { ANCHORS, CHART_DEFAULTS, compileDataPalette, EVENT_COLORS, groupOf, seriesInk } from './data-palette'
import { bandShift, PUG_CANVAS } from './fit'
import { GROUPS } from './tokens'

const color = (s: string) => parseColor(s) as NonNullable<ReturnType<typeof parseColor>>
const spec = (over: Partial<Parameters<typeof compileDataPalette>[0] & object> = {}) => ({
  groups: {},
  events: {},
  adapt: true,
  ...over,
})

describe('event groups', () => {
  it('puts every named event in exactly one group', () => {
    for (const event of Object.keys(EVENT_COLORS)) expect(GROUPS).toContain(groupOf(event))
  })

  it('files crossovers under failure/success, not their domain', () => {
    expect(groupOf('payment_failed')).toBe('failure')
    expect(groupOf('invoice_paid')).toBe('success')
    expect(groupOf('subscription_started')).toBe('billing')
    expect(groupOf('coupon_applied')).toBe('commerce')
    expect(groupOf('feature_used')).toBe('lifecycle')
    expect(groupOf('ad_spend')).toBe('sharing')
    expect(groupOf('add_to_cart')).toBe('commerce')
  })

  it('files what an assistant does on an MCP server with the integrations', () => {
    const events = Object.keys(EVENT_COLORS).filter(event => event.startsWith('mcp_'))
    expect(events.map(groupOf)).toEqual(Array(5).fill('integrations'))
  })
})

describe('compileDataPalette', () => {
  it('places the fit exactly on Pug canvases', () => {
    expect(bandShift('light', PUG_CANVAS.light)).toBe(0)
    expect(bandShift('dark', PUG_CANVAS.dark)).toBe(0)
  })

  // Every group, not just a vivid one: the near-grey workspace and files anchors once had their
  // chroma scaled through a floor, so neither promise held for them.
  it.each(GROUPS)('treats %s set to its own anchor as no change', group => {
    const anchor = EVENT_COLORS[ANCHORS[group]]
    const moved = compileDataPalette(
      spec({ groups: { [group]: fromHex(anchor) } }),
      'light',
      'standard',
      PUG_CANVAS.light,
    )
    const base = compileDataPalette(undefined, 'light', 'standard', PUG_CANVAS.light)
    const members = Object.keys(EVENT_COLORS).filter(event => groupOf(event) === group)
    for (const event of members) expect(moved.events[event]).toEqual(base.events[event])
    expect(moved.families).toEqual(base.families)
  })

  it.each(GROUPS)("lands %s's anchor exactly on the theme's value", group => {
    const data = spec({ groups: { [group]: color('#2563eb') }, adapt: false })
    expect(compileDataPalette(data, 'light', 'standard', PUG_CANVAS.light).events[ANCHORS[group]].line).toBe('#2563eb')
  })

  it('moves every member of a group and nothing outside it', () => {
    const data = spec({ groups: { failure: color('#d55e00') }, adapt: false })
    const moved = compileDataPalette(data, 'light', 'standard', PUG_CANVAS.light)
    expect(moved.events.payment_failed.line).toBe('#d55e00')
    expect(moved.events.rage_click.line).not.toBe(EVENT_COLORS.rage_click)
    expect(moved.events.subscription_started.line).toBe(EVENT_COLORS.subscription_started)
  })

  it('lets an event override beat its group', () => {
    const data = spec({
      groups: { failure: color('#d55e00') },
      events: { payment_failed: color('#123456') },
      adapt: false,
    })
    expect(compileDataPalette(data, 'dark', 'standard', PUG_CANVAS.dark).events.payment_failed.line).toBe('#123456')
  })

  // A plain object answers "constructor" from its prototype, which hid the theme's own colour for it.
  it('keeps a colour for an event named after an Object.prototype key', () => {
    const data = spec({ events: { constructor: color('#123456') }, adapt: false })
    expect(Object.hasOwn(compileDataPalette(data, 'dark', 'standard', PUG_CANVAS.dark).events, 'constructor')).toBe(
      true,
    )
  })

  // Every visitor without a photo wears one of these, so they're part of Pug's look like any token.
  it.each(['light', 'dark'] as const)("keeps Pug's avatar discs exactly in %s", polarity => {
    expect(compileDataPalette(undefined, polarity, 'standard', PUG_CANVAS[polarity]).avatars).toEqual([
      '#da8282',
      '#d38b59',
      '#b99b46',
      '#86ac62',
      '#51b48d',
      '#2cb2bf',
      '#73a0e2',
      '#a68fdb',
      '#cc83b4',
    ])
  })

  it('uses categorical colours exactly as given', () => {
    const data = spec({ categorical: [color('#005181'), color('#9e6c00'), color('#007eb1')] })
    const palette = compileDataPalette(data, 'light', 'standard', PUG_CANVAS.light)
    expect(palette.categorical.map(c => c.line)).toEqual(['#005181', '#9e6c00', '#007eb1'])
    expect(palette.fallback.map(c => c.line)).toEqual(['#005181', '#9e6c00', '#007eb1'])
  })

  it('draws the chart defaults as given on any canvas, and re-fits the unmapped-event list', () => {
    const pug = compileDataPalette(undefined, 'dark', 'standard', PUG_CANVAS.dark)
    const lighter = compileDataPalette(undefined, 'dark', 'standard', color('oklch(0.32 0.01 265)'))
    expect(lighter.categorical.map(c => c.line)).toEqual(CHART_DEFAULTS.dark)
    expect(lighter.fallback[0].line).not.toBe(pug.fallback[0].line)
  })
})

describe('brighter chart colours', () => {
  const CATEGORICAL = ['#ca4800', '#096af7', '#8149f5']
  const BRIGHT = ['#ff7a1f', '#2b7dff', '#9468ff']
  const compiled = (polarity: 'light' | 'dark', bright?: string[]) =>
    compileDataPalette(
      spec({ categorical: CATEGORICAL.map(color), ...(bright && { bright: bright.map(color) }) }),
      polarity,
      'standard',
      PUG_CANVAS[polarity],
    )

  it('draws each chart colour in its brighter one, and keeps the darker for its text', () => {
    const { categorical, fallback } = compiled('light', BRIGHT)
    expect(categorical).toEqual([
      { line: '#ff7a1f', fill: '#ff7a1f1a', dot: '#ff7a1f', ink: '#ca4800' },
      { line: '#2b7dff', fill: '#2b7dff1a', dot: '#2b7dff', ink: '#096af7' },
      { line: '#9468ff', fill: '#9468ff1a', dot: '#9468ff', ink: '#8149f5' },
    ])
    expect(fallback).toEqual(categorical)
  })

  it('draws an event as written, and keeps the fitted shade for its text', () => {
    const fitted = compiled('light').events.page_view.line
    expect(fitted).not.toBe(EVENT_COLORS.page_view)
    expect(compiled('light', BRIGHT).events.page_view).toMatchObject({ line: EVENT_COLORS.page_view, ink: fitted })
  })

  it.each(['light', 'dark'] as const)('moves an event only where it would all but vanish on %s', polarity => {
    const { events } = compiled(polarity, BRIGHT)
    const canvas = PUG_CANVAS[polarity]
    const faint = Object.entries(EVENT_COLORS).filter(([, hex]) => contrast(fromHex(hex), canvas) < 1.8)
    expect(faint.length).toBeGreaterThan(0)
    for (const [event, hex] of Object.entries(EVENT_COLORS)) {
      const drawn = contrast(fromHex(events[event].line), canvas)
      if (faint.some(([name]) => name === event)) expect(drawn, event).toBeGreaterThanOrEqual(1.8)
      else expect(events[event].line, event).toBe(hex)
    }
  })

  // The second is on the wrong side: a card darker than its page, on light.
  it.each([
    ['dark', '#101011', '#334155'],
    ['light', '#ffffff', '#a8a29e'],
  ] as const)('holds every event to a %s card as well as the page', (polarity, page, card) => {
    const palette = (tile?: ReturnType<typeof color>) =>
      compileDataPalette(
        spec({ categorical: CATEGORICAL.map(color), bright: BRIGHT.map(color) }),
        polarity,
        'standard',
        color(page),
        tile,
      )
    const drawn = ({ events, families }: ReturnType<typeof palette>) => [
      ...Object.values(events),
      ...families.flatMap(f => f.palette),
    ]
    const on = (ground: string) => (c: { line: string }) => contrast(fromHex(c.line), color(ground)) < 1.8
    expect(drawn(palette()).some(on(card))).toBe(true)
    const held = drawn(palette(color(card)))
    expect([...held.filter(on(card)), ...held.filter(on(page))]).toEqual([])
    // Only what's drawn moves. The text's shade is fitted as it was.
    expect(held.map(seriesInk)).toEqual(drawn(palette()).map(seriesInk))
  })

  it('gives custom events a brighter colour too', () => {
    const [family] = compiled('light', BRIGHT).families
    expect(family.palette.some(c => c.ink !== undefined)).toBe(true)
  })

  // Pug's pinned palettes compare whole colours, and a theme without the list must stay byte for byte what it was.
  it('adds no text shade to a theme without the list', () => {
    const { events, families, categorical, fallback } = compiled('light')
    const all = [...Object.values(events), ...families.flatMap(f => f.palette), ...categorical, ...fallback]
    expect(all.filter(c => 'ink' in c)).toEqual([])
  })
})
