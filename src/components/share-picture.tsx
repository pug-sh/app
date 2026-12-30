import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check, Copy, Download, ImageOff, Loader2 } from 'lucide-react'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { resolvedThemeAtom } from '@/data/theme.atoms'
import {
  type CapturedChart,
  captureElementToImage,
  composeShareCard,
  copyImageToClipboard,
  downloadBlob,
  ExportRefused,
  loadBrandLogo,
} from '@/lib/capture-chart'
import { slugify } from '@/lib/slugify'

const BRAND_TEXT = 'pug.sh'

/** A card with the chart's picture, to download or to copy. It takes the picture as soon as it is on screen. */
export const SharePicture = ({
  targetRef,
  title,
  meta,
  fallbackName,
  onFail,
}: {
  targetRef: RefObject<HTMLElement | null>
  title: string
  meta: string
  fallbackName: string
  // Called where there is no picture to be had, which it has said itself.
  onFail: () => void
}) => {
  const [showBranding, setShowBranding] = useState(true)
  const [capture, setCapture] = useState<CapturedChart | null>(null)
  const [logo, setLogo] = useState<HTMLImageElement | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [composed, setComposed] = useState<{ key: string; blob: Blob } | null>(null)
  const [copied, setCopied] = useState(false)

  // The capture reads live computed styles, so the whole card is composed in the
  // theme that was in effect when it was taken, and the mark follows suit.
  const resolvedTheme = useAtomValue(resolvedThemeAtom)

  const fieldId = useId()
  const previewUrlRef = useRef<string | null>(null)
  const copyResetRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Every input the composition is drawn from. `ready` matches it against the composition on hand,
  // so a title edit disables the buttons in the same render: the recompose only starts in an effect.
  const composeKey = JSON.stringify([title, meta, showBranding, Boolean(logo)])

  const setPreview = (url: string | null) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = url
    setPreviewUrl(url)
  }

  useEffect(
    () => () => {
      setPreview(null)
      clearTimeout(copyResetRef.current)
    },
    [],
  )

  useEffect(() => {
    let gone = false
    const take = async () => {
      loadBrandLogo(resolvedTheme).then(loaded => {
        if (!gone) setLogo(loaded)
      })
      const node = targetRef.current
      if (!node) {
        toast.error(t`Could not capture chart image`)
        onFail()
        return
      }
      try {
        const captured = await captureElementToImage(node)
        if (!gone) setCapture(captured)
      } catch (error) {
        console.error('Failed to capture chart', error)
        if (!(error instanceof ExportRefused)) reportError(error)
        if (gone) return
        toast.error(error instanceof ExportRefused ? error.message : t`Could not capture chart image`)
        onFail()
      }
    }
    void take()
    return () => {
      gone = true
    }
  }, [])

  useEffect(() => {
    if (!capture) return
    let cancelled = false
    composeShareCard({
      card: capture,
      title,
      meta,
      brandPrefix: showBranding ? t`Powered by` : '',
      brandText: showBranding ? BRAND_TEXT : '',
      logo: showBranding ? logo : null,
    })
      .then(blob => {
        if (cancelled) return
        setComposed({ key: composeKey, blob })
        setPreview(URL.createObjectURL(blob))
      })
      .catch(error => {
        if (cancelled) return
        console.error('Failed to compose share card', error)
        if (!(error instanceof ExportRefused)) reportError(error)
        setComposed(null)
        setPreview(null)
        toast.error(error instanceof ExportRefused ? error.message : t`Could not render share image`)
      })
    return () => {
      cancelled = true
    }
  }, [capture, composeKey, title, meta, logo, showBranding])

  const ready = composed?.key === composeKey

  const filename = () => `${slugify(title) || slugify(fallbackName) || 'chart'}.png`

  const handleDownload = () => {
    if (!ready) return
    downloadBlob(composed.blob, filename())
    toast.success(t`Chart image downloaded`)
  }

  const handleCopy = async () => {
    if (!ready) return
    if (!(await copyImageToClipboard(composed.blob))) {
      toast.error(t`Clipboard not available`)
      return
    }
    setCopied(true)
    toast.success(t`Chart copied to clipboard`)
    clearTimeout(copyResetRef.current)
    copyResetRef.current = setTimeout(() => setCopied(false), 1500)
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <Checkbox
          id={`share-brand-${fieldId}`}
          checked={showBranding}
          onCheckedChange={value => setShowBranding(value === true)}
        />
        <label htmlFor={`share-brand-${fieldId}`} className="cursor-pointer select-none text-xs font-medium">
          <Trans>Show pug.sh branding</Trans>
        </label>
      </div>

      <div className="flex min-h-36 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/30 p-2">
        {!capture ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : previewUrl ? (
          <img src={previewUrl} alt={t`Share card preview`} className="max-h-52 w-full object-contain" />
        ) : (
          <ImageOff className="size-4 text-muted-foreground" />
        )}
      </div>

      <div className="flex gap-2">
        <Button size="sm" className="flex-1" disabled={!ready} onClick={handleDownload}>
          <Download className="size-4" />
          <Trans>Download PNG</Trans>
        </Button>
        <Button size="icon-sm" variant="outline" disabled={!ready} onClick={handleCopy} aria-label={t`Copy image`}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>
    </>
  )
}
