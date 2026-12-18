import { Globe } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'

const ICON_CLASS = 'shrink-0 rounded-[3px]'

// The favicon service, unless this build is air-gapped. The read and the address share one expression on purpose:
// Vite inlines the value and the minifier drops the branch, so an air-gapped bundle holds no address.
const faviconService = () => ((import.meta.env.VITE_AIR_GAP ?? '').trim() === 'true' ? null : 'https://favicons.pug.sh')

export const faviconUrl = (domain: string) => {
  const service = faviconService()
  return service && `${service}/${encodeURIComponent(domain)}`
}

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
