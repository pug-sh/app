import { atom } from 'jotai'
import { unwrap } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { faviconUrl } from '@/components/domain-favicon'

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

const readSiteIcon = async (domain: string) => {
  const url = faviconUrl(domain)
  if (!url) return null
  try {
    const response = await fetch(url)
    const icon = await response.blob()
    // The service answers a site it has no icon for with a blank SVG, not an error.
    if (!response.ok || icon.type.startsWith('image/svg')) return null
    return await toDataUrl(icon)
  } catch {
    return null
  }
}

// A site's icon as a data URL, because an exported chart can't load an image by address. Null while it loads, and when
// there is none to show.
export const siteIconAtom = atomFamily((domain: string) =>
  unwrap(
    atom(() => readSiteIcon(domain)),
    () => null,
  ),
)
