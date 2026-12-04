import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Hero } from './hero-views'
import type { CardHero, DeviceKind } from './heroes'

const draw = (hero: CardHero) => render(<Hero hero={hero} accent="#2563eb" />).container

describe('Hero: screens', () => {
  it('draws each device in a frame of its own', () => {
    const devices: DeviceKind[] = ['phone', 'tv', 'desktop', 'screen']
    const frames = devices.map(device =>
      draw({ type: 'screen', name: 'Home', device }).querySelector('svg')?.getAttribute('viewBox'),
    )
    expect(new Set(frames).size).toBe(4)
  })

  it('breaks a screen name written in code after its underscores and dots', () => {
    const drawn = draw({ type: 'screen', name: 'spotlight_hero_source.settings', device: 'tv' })
    expect(drawn.querySelectorAll('wbr')).toHaveLength(3)
    expect(drawn.textContent).toContain('spotlight_hero_source.settings')
  })
})
