import { Globe } from 'lucide-react'
import { useEffect, useReducer, useState } from 'react'
import { cn } from '@/lib/utils'

const ICON_CLASS = 'shrink-0 rounded-[3px]'

// The favicon service, unless this build is air-gapped. The read and the address share one expression on purpose:
// Vite inlines the value and the minifier drops the branch, so an air-gapped bundle holds no address.
const faviconService = () => ((import.meta.env.VITE_AIR_GAP ?? '').trim() === 'true' ? null : 'https://favicons.pug.sh')

export const faviconUrl = (domain: string) => {
  const service = faviconService()
  return service && `${service}/${encodeURIComponent(domain)}`
}

// Whether the service has an icon for each site asked about, or the question while it is out. It answers one it found
// none for with a blank SVG, where the icons it finds come as PNG or ICO.
const answers = new Map<string, boolean | Promise<void>>()
const ask = (src: string) => {
  const asked = fetch(src).then(
    response => {
      answers.set(src, response.ok && response.headers.get('content-type') !== 'image/svg+xml')
    },
    () => {
      answers.set(src, false)
    },
  )
  answers.set(src, asked)
  return asked
}

// A site's icon, once the service has said that it has one: null before then, and for a site it has none for.
export const useFavicon = (domain: string | undefined) => {
  const src = domain ? faviconUrl(domain) : null
  const [, answered] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (!src) return
    const known = answers.get(src)
    if (typeof known === 'boolean') return
    let live = true
    void (known ?? ask(src)).then(() => {
      if (live) answered()
    })
    return () => {
      live = false
    }
  }, [src])
  return src && answers.get(src) === true ? src : null
}

// A site's icon, unmuted, for something it stands for on its own.
export const FaviconImg = ({ src, size, className }: { src: string; size: number; className?: string }) => (
  <img
    src={src}
    alt=""
    draggable={false}
    className={cn('inline-block shrink-0 rounded-[3px] object-contain', className)}
    style={{ width: size, height: size }}
  />
)

// What stands for a site's icon when there is none to show.
export const NoFavicon = ({ size = 16 }: { size?: number }) => (
  <Globe aria-hidden size={size} className={cn(ICON_CLASS, 'p-px text-muted-foreground/45')} />
)

// Site favicon for a referrer domain, from favicons.pug.sh: first-party infrastructure on our own
// domain (like maps.pug.sh for the basemap), which keeps this unbounded, runtime-discovered icon set
// inside the no-external-CDN rule instead of an exception to it. The path carries a public hostname
// (self-referral-blanked server-side), not customer PII. Decorative, so the img is aria-hidden.
export const DomainFavicon = ({ domain, size = 16 }: { domain: string; size?: number }) => {
  const [failed, setFailed] = useState(false)
  const src = faviconUrl(domain)

  // onError only fires when the service is unreachable: a domain it simply lacks returns a blank
  // placeholder (HTTP 200), so those rows show no glyph rather than this globe.
  if (!src || failed) return <NoFavicon size={size} />

  return (
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      loading="lazy"
      width={size}
      height={size}
      // Preflight's `img { height: auto }` outranks the height attribute; a non-square favicon
      // stretches the row without this.
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
      // Muted to match the other row glyphs; the fallback globe is already muted by its own color.
      className={cn(ICON_CLASS, 'object-contain saturate-[0.5] opacity-95')}
    />
  )
}
