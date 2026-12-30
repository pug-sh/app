import { createClient } from '@connectrpc/connect'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthService } from '@/api/genproto/public/auth/v1/auth_pb'
import { publicTransportAtom } from '@/network/transport'
import { startListening } from '@/test/listeners'
import { typeText } from '@/test/type-text'
import { keepTabFresh } from './fresh-tab'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const reload = vi.fn()
const ask = vi.fn()
const script = (name: string) => `<script type="module" crossorigin src="/assets/index-${name}.js"></script>`
const serve = (page: string) => ask.mockImplementation(async () => new Response(page))

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
let hidden = false
const setHidden = (now: boolean) => {
  hidden = now
  document.dispatchEvent(new Event('visibilitychange'))
}
const comeBackAfter = async (ms: number) => {
  setHidden(true)
  await pass(ms)
  setHidden(false)
  await pass(0)
}
const use = (type: string) => window.dispatchEvent(Object.assign(new Event(type), { movementX: 1, movementY: 0 }))
const add = (html: string) => {
  document.body.insertAdjacentHTML('beforeend', html)
  return document.body.lastElementChild as HTMLElement
}

describe('a tab that nobody has touched for four hours', () => {
  let stop = () => {}
  beforeEach(() => {
    vi.useFakeTimers()
    hidden = false
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    vi.spyOn(window.location, 'reload').mockImplementation(reload.mockReset())
    window.history.replaceState(null, '', '/p/p1/insights?ef=signup')
    document.head.innerHTML = script('old')
    vi.stubGlobal('fetch', ask.mockReset())
    serve(script('new'))
    stop = startListening(keepTabFresh)
  })
  afterEach(() => {
    stop()
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('gets the newest version as somebody comes back to it', async () => {
    await comeBackAfter(4 * HOUR)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('stays as it is where it has the newest version, and asks again after the next four hours', async () => {
    serve(script('old'))
    await comeBackAfter(4 * HOUR)
    await comeBackAfter(4 * HOUR - 1)
    expect(ask).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()

    serve(script('new'))
    await comeBackAfter(HOUR)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('asks its server and not the browser, and leaves out the filters in its address', async () => {
    await comeBackAfter(4 * HOUR)
    expect(ask).toHaveBeenCalledExactlyOnceWith('/p/p1/insights', expect.objectContaining({ cache: 'no-cache' }))
  })

  it('asks nothing any sooner', async () => {
    await comeBackAfter(4 * HOUR - 1)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks nothing in the background', async () => {
    setHidden(true)
    await pass(12 * HOUR)
    window.dispatchEvent(new Event('online'))
    await pass(0)
    expect(ask).not.toHaveBeenCalled()
  })

  // A screen on a wall.
  it('gets it by itself where nobody comes back to it, every four hours at most', async () => {
    await pass(4 * HOUR + 10 * MINUTE)
    expect(reload).toHaveBeenCalledOnce()
    await pass(3 * HOUR + 50 * MINUTE)
    expect(reload).toHaveBeenCalledOnce()
    await pass(HOUR)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  // The computer slept, and no timer ran.
  it('gets it as the mouse first moves, where the tab was on the screen all the time', async () => {
    vi.setSystemTime(Date.now() + 4 * HOUR)
    use('pointermove')
    await pass(0)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('gets it once the network is there, as for a laptop that was just opened', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await comeBackAfter(4 * HOUR)
    expect(ask).not.toHaveBeenCalled()

    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await pass(0)
    expect(reload).toHaveBeenCalledOnce()
  })

  const TOUCHES = ['click', 'input', 'keydown', 'pointerdown', 'popstate', 'wheel']

  it.each([...TOUCHES, 'pointermove'])('has four hours more from the last %s on', async type => {
    await pass(3 * HOUR)
    use(type)
    await comeBackAfter(4 * HOUR - 1)
    expect(ask).not.toHaveBeenCalled()
    await comeBackAfter(1)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('sees a key that a part of the page keeps for itself', async () => {
    const part = add('<div></div>')
    part.addEventListener('keydown', event => event.stopPropagation())
    await pass(3 * HOUR)
    part.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }))
    await comeBackAfter(HOUR)
    expect(ask).not.toHaveBeenCalled()
  })

  // Browsers tell a page that moves under a mouse that the mouse has moved.
  it('takes a mouse that lies still over a moving chart for nobody', async () => {
    await pass(3 * HOUR)
    window.dispatchEvent(Object.assign(new Event('pointermove'), { movementX: 0, movementY: 0 }))
    await comeBackAfter(HOUR)
    expect(reload).toHaveBeenCalledOnce()
  })

  describe('while it asks', () => {
    let answer = () => {}
    beforeEach(async () => {
      ask.mockReturnValue(
        new Promise(resolve => {
          answer = () => resolve(new Response(script('new')))
        }),
      )
      await comeBackAfter(4 * HOUR)
      expect(ask).toHaveBeenCalledOnce()
    })

    it.each(TOUCHES)('is left alone after a %s', async type => {
      use(type)
      answer()
      await pass(HOUR)
      expect(reload).not.toHaveBeenCalled()
    })

    it('goes on while the mouse moves, which is how somebody comes back', async () => {
      use('pointermove')
      answer()
      await pass(0)
      expect(ask).toHaveBeenCalledOnce()
      expect(reload).toHaveBeenCalledOnce()
    })

    it('waits for the next time somebody comes back, if they leave again', async () => {
      setHidden(true)
      answer()
      await pass(HOUR)
      expect(reload).not.toHaveBeenCalled()

      serve(script('new'))
      setHidden(false)
      await pass(0)
      expect(reload).toHaveBeenCalledOnce()
    })

    it('is left alone once there is something to lose', async () => {
      add('<div role="dialog"></div>')
      answer()
      await pass(0)
      expect(reload).not.toHaveBeenCalled()
    })

    it('never reloads offline, which would leave the browser’s own error page', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      answer()
      await pass(0)
      expect(reload).not.toHaveBeenCalled()
    })
  })

  // A token refresh cut short twice ends the session.
  it.each([
    ['then reloads', false],
    ['and is left alone after a click meanwhile', true],
  ])('waits for the server to answer a change, %s', async (_, clicked) => {
    let answer = () => {}
    ask.mockImplementation((url: string) => {
      if (url === '/p/p1/insights') return Promise.resolve(new Response(script('new')))
      return new Promise(resolve => {
        answer = () => resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }))
      })
    })
    setHidden(true)
    await pass(4 * HOUR)
    const change = createClient(AuthService, getDefaultStore().get(publicTransportAtom)).signOut({ refreshToken: 't' })
    setHidden(false)
    await pass(MINUTE)
    expect(reload).not.toHaveBeenCalled()

    if (clicked) use('click')
    answer()
    await change
    await pass(0)
    expect(reload).toHaveBeenCalledTimes(clicked ? 0 : 1)
  })

  const type = (...texts: string[]) => {
    const field = add('<main><input></main>').firstElementChild as Element
    for (const text of texts) typeText(field, text)
  }
  const pick = () =>
    (add('<form><button type="button">Purchase</button></form>').firstElementChild as HTMLElement).click()

  it.each([
    ['text that was typed', () => type('zebra')],
    ['a form that something was picked in', pick],
    ['an open dialog', () => add('<div role="dialog"></div>')],
    ['an open question', () => add('<div role="alertdialog"></div>')],
    ['an open menu', () => add('<div role="menu"></div>')],
    ['an open list', () => add('<div role="listbox"></div>')],
    ['an open chat', () => vi.stubGlobal('$chatwoot', { isOpen: true })],
    ['somebody in a frame', () => vi.spyOn(document, 'activeElement', 'get').mockReturnValue(add('<iframe></iframe>'))],
    ['a recording in full screen', () => add('<div data-fills-screen></div>')],
    ['something that only this page knows', () => add('<p data-lost-on-reload></p>')],
  ])('is never reloaded with %s', async (_, happen) => {
    happen()
    await comeBackAfter(12 * HOUR)
    expect(ask).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('is never reloaded in full screen', async () => {
    Object.defineProperty(document, 'fullscreenElement', { value: document.body, configurable: true })
    await comeBackAfter(12 * HOUR)
    Reflect.deleteProperty(document, 'fullscreenElement')
    expect(reload).not.toHaveBeenCalled()
  })

  // As the editor of a dashboard does while it has changes. The browser would ask before a reload that nobody asked for.
  it('is never reloaded while something on it asks before it is left', async () => {
    const guard = (event: Event) => event.preventDefault()
    window.addEventListener('beforeunload', guard)
    await comeBackAfter(12 * HOUR)
    window.removeEventListener('beforeunload', guard)
    expect(reload).not.toHaveBeenCalled()
  })

  // A page that was left stays in the document, but hidden.
  it.each([
    ['text that was cleared again', () => type('zebra', '')],
    ['a page that was left', () => add('<main style="display: none"><p data-lost-on-reload></p></main>')],
    [
      'a form that was used on it',
      () => (pick(), document.querySelector('form')?.style.setProperty('display', 'none')),
    ],
    ['a form that nobody used', () => add('<form></form>')],
    [
      'a form that was scrolled past',
      () => add('<form><p></p></form>').firstElementChild?.dispatchEvent(new WheelEvent('wheel', { bubbles: true })),
    ],
    ['a tooltip', () => add('<div data-slot="tooltip-content" data-open></div>')],
  ])('is reloaded in spite of %s', async (_, happen) => {
    happen()
    await comeBackAfter(4 * HOUR)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('stays as it is in Safari before 17.4, which can’t tell what is on the page', async () => {
    stop()
    Object.defineProperty(document.body, 'checkVisibility', { value: undefined, configurable: true })
    stop = startListening(keepTabFresh)
    await comeBackAfter(4 * HOUR)
    Reflect.deleteProperty(document.body, 'checkVisibility')
    expect(ask).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays as it is without a place for the time of the last reload, or it could go on for ever', async () => {
    const refusal = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await comeBackAfter(4 * HOUR)
    refusal.mockRestore()
    expect(reload).not.toHaveBeenCalled()
  })

  it('is reloaded once, though the mouse still moves until the new page is here', async () => {
    await comeBackAfter(4 * HOUR)
    use('pointermove')
    await pass(0)
    expect(ask).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  // The new page counts its four hours from a clock that has been put right since.
  it('isn’t reloaded again within four hours, where the clock was an hour ahead', async () => {
    await comeBackAfter(4 * HOUR)
    stop()
    vi.setSystemTime(Date.now() - HOUR)
    stop = startListening(keepTabFresh)
    await comeBackAfter(4 * HOUR)
    expect(reload).toHaveBeenCalledOnce()
    await comeBackAfter(4 * HOUR)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['fails', () => ask.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['is answered by another page, such as a proxy’s sign-in', () => serve('<h1>Sign in</h1>')],
  ])('stays as it is, and says nothing, when the question %s', async (_, answer) => {
    const said = vi.spyOn(console, 'error')
    answer()
    await comeBackAfter(4 * HOUR)
    expect(ask).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    expect(said).not.toHaveBeenCalled()
  })

  // Every move of the mouse would ask otherwise.
  it('asks again ten seconds after a question that failed, and no sooner', async () => {
    ask.mockRejectedValue(new TypeError('Failed to fetch'))
    await comeBackAfter(4 * HOUR)
    serve(script('new'))
    await pass(9_000)
    use('pointermove')
    await pass(0)
    expect(ask).toHaveBeenCalledOnce()

    await pass(1_000)
    use('pointermove')
    await pass(0)
    expect(reload).toHaveBeenCalledOnce()
  })
})
