import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EVENT_FAMILY_FILES, type EventFamily } from './families'
import { Hero } from './hero-views'
import type { AppState, CardHero, DeviceKind } from './heroes'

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

describe('Hero: pages', () => {
  const page = { type: 'page', title: 'Pricing', scheme: 'https://', host: 'pug.sh', path: '/pricing' } as const

  // Beside the laptop, an ordinary host no longer fits a line and breaks inside a word, so the address sits under it.
  it("draws a page view's own page on a laptop beside its title, with the address under both", () => {
    const drawn = draw({ ...page, device: 'desktop' })
    const laptop = drawn.querySelector('svg')
    expect(laptop?.getAttribute('viewBox')).toBe('0 0 56 36')
    expect(laptop?.closest('div')?.textContent).toBe('Pricing')
    expect(drawn.textContent).toBe('Pricinghttps://pug.sh/pricing')
  })

  it('names an untitled page by its host beside the laptop, as a browser tab does', () => {
    const drawn = draw({ type: 'page', scheme: 'https://', host: 'pug.sh', path: '/pricing', device: 'desktop' })
    expect(drawn.querySelector('svg')?.closest('div')?.textContent).toBe('pug.sh')
    expect(drawn.textContent).toBe('pug.shhttps://pug.sh/pricing')
  })

  // The other card leads with the page any web event came from, as its words, like the app an app event came from.
  it('leaves the page a card leads with as its words alone', () => {
    const drawn = draw(page)
    expect(drawn.querySelector('svg')).toBeNull()
    expect(drawn.textContent).toBe('Pricinghttps://pug.sh/pricing')
  })
})

describe('Hero: app lifecycle', () => {
  it.each([
    ['open', 'Opened the app'],
    ['close', 'Closed the app'],
    ['background', 'The app went to the background'],
    ['foreground', 'The app came back'],
  ] as const)('calls an app that sent no name "the app" (%s)', (state, title) => {
    expect(draw({ type: 'app-state', state, device: 'screen' }).textContent).toBe(title)
  })

  it('puts the version and build under the title', () => {
    const drawn = draw({
      type: 'app-state',
      state: 'open',
      name: 'Pug TV',
      version: '2.4.0',
      build: '112',
      device: 'tv',
    })
    expect(drawn.textContent).toBe('Opened Pug TV2.4.0 · build 112')
  })

  it('marks the app leaving with a down arrow and coming back with an up arrow', () => {
    const marks = (state: AppState) => {
      const drawn = draw({ type: 'app-state', state, device: 'tv' })
      return [!!drawn.querySelector('.lucide-arrow-down'), !!drawn.querySelector('.lucide-arrow-up')]
    }
    expect(marks('background')).toEqual([true, false])
    expect(marks('foreground')).toEqual([false, true])
    expect(marks('open')).toEqual([false, false])
    expect(marks('close')).toEqual([false, false])
  })
})

describe('Hero: the app an event came from', () => {
  it("sets the package where a page's address goes, breaking after its dots", () => {
    const drawn = draw({ type: 'app', name: 'Acme', id: 'com.example.android.tv', device: 'tv' })
    expect(drawn.querySelectorAll('wbr')).toHaveLength(3)
    expect(drawn.textContent).toBe('Acmecom.example.android.tvTV')
  })
})

describe('Hero: accounts and sharing', () => {
  it.each([
    ['signup', 'lucide-plus', 'Signed up'],
    ['signin', 'lucide-log-in', 'Signed in'],
    ['signout', 'lucide-log-out', 'Signed out'],
    ['verified', 'lucide-check', 'Email verified'],
    ['reset-requested', 'lucide-rotate-ccw', 'Password resetRequested'],
    ['reset-done', 'lucide-check', 'Password resetDone'],
  ] as const)('marks %s with its badge', (action, mark, words) => {
    const drawn = draw({ type: 'account', action })
    expect(drawn.querySelector(`.${mark}`)).not.toBeNull()
    expect(drawn.textContent).toBe(words)
  })

  it('says how someone signed in under the title', () => {
    expect(draw({ type: 'account', action: 'signin', method: 'magic link' }).textContent).toBe(
      'Signed inWith magic link',
    )
  })

  it('draws a person for signing in, the envelope for an address and a masked field for a password', () => {
    const box = (action: 'signin' | 'verified' | 'reset-done') =>
      draw({ type: 'account', action }).querySelector('svg')?.getAttribute('viewBox')
    expect([box('signin'), box('verified'), box('reset-done')]).toEqual(['0 0 30 30', '0 0 40 32', '0 0 40 22'])
  })

  it('says what was shared and how, beside the share icon', () => {
    const drawn = draw({ type: 'share', content: 'an article', method: 'WhatsApp' })
    expect(drawn.textContent).toBe('Shared an articleVia WhatsApp')
    expect(drawn.querySelector('.lucide-share-2')).not.toBeNull()
    expect(draw({ type: 'share' }).textContent).toBe('Shared')
  })
})

describe('Hero: blocks and recordings', () => {
  it("sets a blocked user's id in mono beside a barred person, and no id line without one", () => {
    const drawn = draw({ type: 'blocked', user: 'u-1' })
    expect(drawn.textContent).toBe('Blocked a useru-1')
    expect(drawn.querySelector('.lucide-ban')).not.toBeNull()
    expect(drawn.querySelector('.font-mono')?.textContent).toBe('u-1')
    expect(draw({ type: 'blocked' }).querySelector('.font-mono')).toBeNull()
  })

  it('lights a recording with a red dot', () => {
    const drawn = draw({ type: 'recording' })
    expect(drawn.textContent).toBe('RecordingStarted')
    expect(drawn.querySelector('.bg-negative')).not.toBeNull()
  })
})

describe('Hero: ads', () => {
  it('says what a campaign cost, then how often its ads were shown and clicked', () => {
    const drawn = draw({ type: 'ad-spend', cost: '$20.00', campaign: 'spring', shown: 12400, clicks: 310 })
    expect(drawn.querySelector('.lucide-megaphone')).not.toBeNull()
    expect(drawn.textContent).toBe('$20.00spring12,400 shown · 310 clicks')
  })

  it('leaves out how often where the event has neither', () => {
    expect(draw({ type: 'ad-spend', cost: '$20.00' }).textContent).toBe('$20.00')
  })

  it('draws an ad on its device, beside what it earned', () => {
    const drawn = draw({ type: 'ad', device: 'phone', earned: '$0.0042', format: 'rewarded', placement: 'level_end' })
    expect(drawn.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 26 44')
    expect(drawn.textContent).toBe('$0.0042rewardedlevel_end')
  })
})

describe('Hero: AI assistants', () => {
  const call = { type: 'mcp-tool', name: 'search_orders' } as const

  it.each([
    ['done', 'lucide-check', 'Answered'],
    ['failed', 'lucide-x', 'Failed'],
    ['declined', 'lucide-hand', 'The person said no'],
    ['canceled', 'lucide-x', 'The person closed the question'],
  ] as const)('marks a call that ended %s, and says so', (outcome, mark, words) => {
    const drawn = draw({ ...call, outcome })
    expect(drawn.querySelector(`.${mark}`)).not.toBeNull()
    expect(drawn.textContent).toBe(`search_orders${words}`)
  })

  it('says how long a call took, what kind of error it ended in, and which assistant made it', () => {
    const client = 'Acme Assistant 2.1'
    expect(draw({ ...call, outcome: 'done', took: '840ms', client }).textContent).toBe(
      'search_ordersAnswered in 840msAcme Assistant 2.1',
    )
    expect(draw({ ...call, outcome: 'failed', took: '30.2s', error: 'timeout', client }).textContent).toBe(
      'search_ordersFailed after 30.2stimeoutAcme Assistant 2.1',
    )
  })

  it('breaks the line to a tool that the person kept the assistant from', () => {
    const broken = (['done', 'failed', 'declined', 'canceled'] as const).map(
      outcome => !!draw({ ...call, outcome }).querySelector('line[stroke-dasharray]'),
    )
    expect(broken).toEqual([false, false, true, true])
  })

  it('breaks a name after its underscores, and a kind of error after its dots', () => {
    const name = 'list_open_orders'
    const drawings: CardHero[] = [
      { type: 'mcp-tool', name, outcome: 'done' },
      { type: 'mcp-tool', name, outcome: 'failed', error: 'com.example.NotFound' },
      { type: 'mcp-resource', name, failed: false },
      { type: 'mcp-prompt', name },
      { type: 'mcp-question', tool: name },
    ]
    expect(drawings.map(hero => draw(hero).querySelectorAll('wbr').length)).toEqual([2, 4, 2, 2, 2])
  })

  it('lists as many tools as the assistant got, up to four', () => {
    const rows = [0, 1, 3, 12].map(count => draw({ type: 'mcp-tools', count }).querySelectorAll('g').length)
    expect(rows).toEqual([0, 1, 3, 4])
    expect(draw({ type: 'mcp-tools', count: 1 }).textContent).toBe('1 toolShown to the assistant')
    expect(draw({ type: 'mcp-tools', count: 12 }).textContent).toBe('12 toolsShown to the assistant')
  })

  it('marks a resource that could not be read', () => {
    const page = { type: 'mcp-resource', name: 'Refund policy' } as const
    const failed = draw({ ...page, failed: true, took: '2s', error: 'not_found' })
    expect(failed.querySelector('.lucide-x')).not.toBeNull()
    expect(failed.textContent).toBe('Refund policyFailed after 2snot_found')
    const read = draw({ ...page, failed: false, took: '120ms' })
    expect(read.querySelector('.lucide-x')).toBeNull()
    expect(read.textContent).toBe('Refund policyRead in 120ms')
  })

  it('leads a question with its tool, or with the question itself', () => {
    expect(draw({ type: 'mcp-question', tool: 'cancel_order' }).textContent).toBe('cancel_orderAsked the person first')
    expect(draw({ type: 'mcp-question', client: 'Acme Assistant' }).textContent).toBe(
      'Asked the person firstAcme Assistant',
    )
  })
})

describe('Hero: a kind by its family', () => {
  it("draws a well-known kind its fields can't draw as its family's icon, beside its name", () => {
    const drawn = draw({ type: 'family', family: 'commerce', name: 'Add to cart' })
    expect(drawn.querySelector('.lucide-shopping-cart')).not.toBeNull()
    expect(drawn.textContent).toBe('Add to cart')
  })

  it('gives each family an icon of its own', () => {
    const families = Object.keys(EVENT_FAMILY_FILES) as EventFamily[]
    const icons = families.map(family =>
      draw({ type: 'family', family, name: family }).querySelector('svg')?.getAttribute('class'),
    )
    expect(new Set(icons).size).toBe(families.length)
  })
})
