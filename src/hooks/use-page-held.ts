import { useEffect, useState } from 'react'

// True once the page has been in front for `ms`. One that was hidden or behind another window starts over when it comes
// back.
export const usePageHeld = (ms: number) => {
  const [held, setHeld] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const restart = () => {
      clearTimeout(timer)
      setHeld(false)
      timer = setTimeout(() => setHeld(document.visibilityState === 'visible'), ms)
    }
    restart()
    document.addEventListener('visibilitychange', restart)
    // Gaining focus is how a page learns that the window over it closed. On a phone or an iPad a site's new window is a
    // tab, which hides the page instead, and some browsers there give it focus only at the first tap (WebKit bug
    // 226025), so that tap would be lost. No hover query tells a phone from a tablet: Chrome says nothing hovers on a
    // Windows tablet, even one with a mouse.
    const onPhone = /Mobi/.test(navigator.userAgent)
    // An iPad calls itself a Mac, but a Mac's main input always hovers, even next to a touch screen.
    const onIpad = /Macintosh/.test(navigator.userAgent) && window.matchMedia('(hover: none)').matches
    if (!onPhone && !onIpad) {
      window.addEventListener('focus', restart)
      window.addEventListener('blur', restart)
    }
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', restart)
      window.removeEventListener('focus', restart)
      window.removeEventListener('blur', restart)
    }
  }, [ms])

  return held
}
