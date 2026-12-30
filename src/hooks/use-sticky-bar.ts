import { useCallback, useState } from 'react'

/**
 * For a bar that stays at the top while its page scrolls. It does so as long as it leaves half of the screen to the
 * page. A taller one, as five events make it on a phone, would cover the chart it is about, so it scrolls away.
 *
 * `watch` is the bar's ref, and `below` the `top` of whatever stays right under it.
 */
export const useStickyBar = () => {
  const [height, setHeight] = useState(0)
  const [sticks, setSticks] = useState(true)
  const watch = useCallback((bar: HTMLDivElement) => {
    const measure = () => {
      setHeight(bar.offsetHeight)
      // An open picker hangs from its button in the bar, and would leave the screen with it.
      if (bar.querySelector('[data-popup-open]')) return
      // The window's innerHeight changes as a phone's address bar comes and goes, and the bar would with it.
      setSticks(bar.offsetHeight <= document.documentElement.clientHeight / 2)
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(bar)
    const pickers = new MutationObserver(measure)
    pickers.observe(bar, { attributeFilter: ['data-popup-open'], subtree: true })
    window.addEventListener('resize', measure)
    return () => {
      sizes.disconnect()
      pickers.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])
  return { watch, sticks, below: sticks ? height : 0 }
}
