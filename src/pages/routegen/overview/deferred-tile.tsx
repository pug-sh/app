import { Trans } from '@lingui/react/macro'
import { type ReactNode, useCallback, useState } from 'react'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { OverviewTileShell } from './overview-tile-shell'

// The page's panel on a wide screen, and null, which is the document, on a phone. An observer's margin only reaches past
// the box it is given.
const scrollerOf = (element: HTMLElement) => {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  }
  return null
}

// Builds its tile, and so asks for its data, once the page has scrolled within 300px of it, and keeps it from then on.
// Until then an empty tile of the same size (className) holds its place, so nothing moves when it is built.
export const DeferredTile = ({
  title,
  className,
  children,
}: {
  title: string
  className: string
  children: ReactNode
}) => {
  const [near, setNear] = useState(false)
  const isMobile = useIsMobile()
  const watch = useCallback(
    (box: HTMLDivElement) => {
      const observer = new IntersectionObserver(
        entries => {
          if (entries.some(entry => entry.isIntersecting)) setNear(true)
        },
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS
        { root: isMobile ? null : scrollerOf(box), rootMargin: '300px 0px' },
      )
      observer.observe(box)
      // Tab only stops at controls that exist, so it would pass over a tile that isn't built.
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Tab') setNear(true)
      }
      document.addEventListener('keydown', onKeyDown)
      return () => {
        observer.disconnect()
        document.removeEventListener('keydown', onKeyDown)
      }
    },
    [isMobile],
  )

  if (near) return children
  return (
    <OverviewTileShell
      ref={watch}
      title={title}
      footer=""
      className={cn(className, 'print:aspect-auto print:h-auto print:min-h-0')}
    >
      <p className="hidden text-xs text-muted-foreground print:block">
        <Trans>Not loaded yet. Scroll to it, then print again.</Trans>
      </p>
    </OverviewTileShell>
  )
}
