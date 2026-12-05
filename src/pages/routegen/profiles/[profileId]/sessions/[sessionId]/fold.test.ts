import { describe, expect, it } from 'vitest'
import { foldSteps } from './fold'
import { ev, T0 } from './test-events'

const click = (s: number, x: number, y: number, text?: string) =>
  ev(s, 'click', {}, { x, y, ...(text ? { text } : {}) })
const burst = (text: string) => [0, 0.2, 0.4, 0.6].map(s => click(s, 100, 50, text))

describe('foldSteps', () => {
  it('folds a run of scrolls into its deepest, counting each', () => {
    const deep = ev(3, 'scroll', {}, { percent: 76 })
    const steps = foldSteps([ev(1, 'scroll', {}, { percent: 20 }), deep, ev(5, 'scroll', {}, { percent: 40 })], T0)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ event: deep, count: 3, at: 1000 })
  })

  it('keeps anything between scrolls as a step of its own', () => {
    const events = [ev(1, 'scroll', {}, { percent: 20 }), click(2, 10, 10, 'Go'), ev(3, 'scroll', {}, { percent: 30 })]
    expect(foldSteps(events, T0).map(step => step.count)).toEqual([1, 1, 1])
  })

  it('folds clicks on one spot with the same text, showing the last', () => {
    const last = click(9, 104, 52, 'Next')
    const steps = foldSteps([click(0, 100, 50, 'Next'), click(5, 101, 50, 'Next'), last], T0)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ event: last, count: 3, at: 0 })
  })

  it('keeps clicks 40px apart, or with other text, apart', () => {
    expect(foldSteps([click(0, 100, 50, 'Next'), click(1, 140, 50, 'Next')], T0)).toHaveLength(2)
    expect(foldSteps([click(0, 100, 50, 'Next'), click(1, 100, 50, 'Back')], T0)).toHaveLength(2)
    expect(foldSteps([click(0, 100, 50), click(1, 100, 50, 'Back')], T0)).toHaveLength(2)
  })

  it('shows a rage click in place of the burst around it, counted in clicks', () => {
    const rage = ev(0.6, 'rage_click', {}, { x: 100, y: 50, clickCount: 4, element: 'BUTTON' })
    const steps = foldSteps([...burst('Pay'), rage, click(0.8, 102, 51, 'Pay'), click(0.9, 102, 51, 'Pay')], T0)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ event: rage, count: 6 })
  })

  it('joins a dead click to its click, comparing text only as far as the shorter', () => {
    const dead = ev(0.5, 'dead_click', {}, { x: 100, y: 50, text: 'Download the annual', element: 'A' })
    const steps = foldSteps([click(0, 100, 50, 'Download the annual report'), dead], T0)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ event: dead, count: 1 })
  })

  it('ranks a rage click above a dead click', () => {
    const rage = ev(0.6, 'rage_click', {}, { x: 100, y: 50, clickCount: 4 })
    const dead = ev(1.1, 'dead_click', {}, { x: 100, y: 50, text: 'Pay' })
    expect(foldSteps([...burst('Pay'), rage, dead], T0)[0]).toMatchObject({ event: rage, count: 4 })
  })

  it('counts a lone rage click by its clickCount, in either spelling', () => {
    expect(foldSteps([ev(0, 'rage_click', {}, { x: 1, y: 1, clickCount: 5 })], T0)[0].count).toBe(5)
    expect(foldSteps([ev(0, 'rage_click', {}, { x: 1, y: 1, click_count: 6 })], T0)[0].count).toBe(6)
  })
})
