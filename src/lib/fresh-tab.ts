import { changesAnswered } from '@/network/transport'
import { holdsText } from './lazy'

const BREAK_MS = 4 * 60 * 60_000
const RELOADED_AT = 'fresh-tab-reloaded'

// Its name changes with any script it leads to.
const FIRST_SCRIPT = 'script[type="module"][src^="/assets/"]'

const hasNewer = async () => {
  // Its own path, since a reload asks for that, and without the filters that follow it.
  const answer = await fetch(window.location.pathname, { cache: 'no-cache', signal: AbortSignal.timeout(5000) })
  const newest = new DOMParser().parseFromString(await answer.text(), 'text/html').querySelector(FIRST_SCRIPT)
  return !!newest && newest.getAttribute('src') !== document.querySelector(FIRST_SCRIPT)?.getAttribute('src')
}

// A page marks what is in neither its address nor the browser's storage with data-lost-on-reload.
const HOLDS = '[data-lost-on-reload],[data-fills-screen],[role=dialog],[role=alertdialog],[role=menu],[role=listbox]'

const usedForms = new WeakSet<Element>()

const holdsSomething = () =>
  holdsText() ||
  // The chat or the checkout, whose own page can't be seen from here.
  document.activeElement instanceof HTMLIFrameElement ||
  !!document.fullscreenElement ||
  // Whatever would ask before the tab is closed, such as unsaved changes to a dashboard.
  !window.dispatchEvent(new Event('beforeunload', { cancelable: true })) ||
  [...document.querySelectorAll(HOLDS)].some(element => element.checkVisibility()) ||
  [...document.forms].some(form => usedForms.has(form) && form.checkVisibility())

// Reloads the tab for a newer version once nobody has touched it for four hours, and only while it is on the screen.
export const keepTabFresh = () => {
  // Safari before 17.4 can't tell a page that was left from the one on the screen, so its tabs stay as they are.
  if (!document.body.checkVisibility) return

  // By the clock, since timers stand still while the computer sleeps.
  let usedAt = Date.now()
  let asking = false

  const renew = async () => {
    if (asking || Date.now() - usedAt < BREAK_MS || document.hidden || !navigator.onLine) return
    asking = true
    const since = usedAt
    try {
      const reloadedAt = Number(sessionStorage.getItem(RELOADED_AT))
      if (holdsSomething() || Date.now() - reloadedAt < BREAK_MS || !(await hasNewer())) {
        // Every move of the mouse would look again otherwise.
        usedAt = Date.now()
      } else {
        await changesAnswered()
        if (usedAt === since && !document.hidden && navigator.onLine && !holdsSomething()) {
          sessionStorage.setItem(RELOADED_AT, String(Date.now()))
          window.location.reload()
        }
      }
    } catch {
      // No answer, or no place for the time, without which the reloads might never stop.
      await new Promise(resolve => setTimeout(resolve, 10_000))
    }
    asking = false
  }

  const touch = (event: Event) => {
    usedAt = Date.now()
    // What is picked in a form leaves no text to go by. Scrolling past one is no use of it.
    const form = event.type !== 'wheel' && event.target instanceof Element && event.target.closest('form')
    if (form) usedForms.add(form)
  }

  // The first move after a break is somebody coming back, which calls nothing off. A page that moves under a still
  // mouse makes some browsers report a move too, of no distance.
  const move = (event: PointerEvent) => {
    if (!event.movementX && !event.movementY) return
    if (Date.now() - usedAt < BREAK_MS) usedAt = Date.now()
    else void renew()
  }

  const early = { capture: true, passive: true }
  for (const type of ['click', 'input', 'keydown', 'pointerdown', 'popstate', 'wheel']) {
    window.addEventListener(type, touch, early)
  }
  window.addEventListener('pointermove', move, early)
  window.addEventListener('online', renew)
  document.addEventListener('visibilitychange', renew)
  // For a screen that nobody comes back to.
  setInterval(renew, 10 * 60_000)
}
