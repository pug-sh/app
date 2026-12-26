import { useCallback, useState } from 'react'
import { useIsMobile } from './use-mobile'

// The page's panel on a wide screen, and null, which is the document, on a phone. An observer's margin only reaches past
// the box it is given.
const scrollerOf = (element: HTMLElement) => {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  }
  return null
}

// Whether the page has come within 300px of the element that takes `watch` as its ref. Once it has, it stays true, and it
// is true from the first where `needed` says so. `controls` is whether what waits for it has any.
export const useNearScreen = (needed = () => false, controls = true) => {
  const [near, setNear] = useState(needed)
  const isMobile = useIsMobile()
  const watch = useCallback(
    (element: HTMLDivElement) => {
      const observer = new IntersectionObserver(
        entries => {
          if (entries.some(entry => entry.isIntersecting)) setNear(true)
        },
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS
        { root: isMobile ? null : scrollerOf(element), rootMargin: '300px 0px' },
      )
      observer.observe(element)
      // Tab only stops at controls that exist, so it would pass over what isn't built.
      const onKeyDown = (event: KeyboardEvent) => {
        if (controls && event.key === 'Tab') setNear(true)
      }
      document.addEventListener('keydown', onKeyDown)
      return () => {
        observer.disconnect()
        document.removeEventListener('keydown', onKeyDown)
      }
    },
    [isMobile, controls],
  )
  return { near, watch: near ? undefined : watch }
}
