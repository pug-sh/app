import { useEffect } from 'react'
import { useRouter } from 'wouter'
import { routeOf, routes } from './routes'

// Long enough that a pointer crossing the sidebar doesn't download every page.
const POINTED_AT_MS = 80

// Downloads a page's code once a link to it is pointed at, focused or pressed, so opening it doesn't wait for that.
export const LinkPrefetch = () => {
  const { parser } = useRouter()

  useEffect(() => {
    let timer: number | undefined
    const prefetch = ({ type, target }: Event) => {
      window.clearTimeout(timer)
      const link = target instanceof Element ? target.closest('a[href]') : null
      if (!(link instanceof HTMLAnchorElement) || link.origin !== window.location.origin) return
      const route = routeOf(parser, link.pathname)
      if (!route) return
      timer = window.setTimeout(() => routes[route].component.prefetch(), type === 'pointerdown' ? 0 : POINTED_AT_MS)
    }

    const events = ['pointerover', 'focusin', 'pointerdown']
    for (const event of events) document.addEventListener(event, prefetch)
    return () => {
      window.clearTimeout(timer)
      for (const event of events) document.removeEventListener(event, prefetch)
    }
  }, [parser])

  return null
}
