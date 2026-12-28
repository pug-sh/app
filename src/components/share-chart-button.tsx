import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Check, Copy, Download, ImageOff, Loader2, Share } from 'lucide-react'
import { type ReactElement, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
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

const BRAND_TEXT = 'pug.sh'

const slugify = (value: string) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

// Previews a share card of the chart, downloadable as a PNG. `targetRef` must point outside this
// button, or it lands in its own screenshot.
export const ShareChartButton = ({
  targetRef,
  defaultTitle,
  meta,
  fallbackName,
  trigger,
}: {
  targetRef: RefObject<HTMLElement | null>
  defaultTitle: string
  meta: string
  fallbackName: string
  trigger?: ReactElement
}) => {
  const [open, setOpen] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [title, setTitle] = useState('')
  const [showBranding, setShowBranding] = useState(true)
  const [capture, setCapture] = useState<CapturedChart | null>(null)
  const [logo, setLogo] = useState<HTMLImageElement | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [composed, setComposed] = useState<{ key: string; capture: CapturedChart; blob: Blob } | null>(null)
  const [copied, setCopied] = useState(false)

  // The capture reads live computed styles, so the whole card is composed in the
  // theme that was in effect when the popover opened, and the mark follows suit.
  const resolvedTheme = useAtomValue(resolvedThemeAtom)

  const fieldId = useId()
  const previewUrlRef = useRef<string | null>(null)
  const copyResetRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const sessionRef = useRef(0)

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
    if (!open || !capture) return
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
        setComposed({ key: composeKey, capture, blob })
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
  }, [open, capture, composeKey, title, meta, logo, showBranding])

  const handleOpenChange = async (next: boolean) => {
    // A capture in flight when the popover closes still settles. Stamp each open so an abandoned one
    // can't land its result (or its failure's setOpen(false)) on the session that replaced it.
    const session = ++sessionRef.current
    setOpen(next)
    if (!next) {
      setCapture(null)
      setComposed(null)
      setPreview(null)
      setCapturing(false)
      setCopied(false)
      return
    }

    const node = targetRef.current
    if (!node) {
      toast.error(t`Could not capture chart image`)
      setOpen(false)
      return
    }

    setTitle(defaultTitle.trim() || t`Chart`)
    loadBrandLogo(resolvedTheme).then(loaded => {
      if (sessionRef.current === session) setLogo(loaded)
    })

    setCapturing(true)
    try {
      const captured = await captureElementToImage(node)
      if (sessionRef.current === session) setCapture(captured)
    } catch (error) {
      console.error('Failed to capture chart', error)
      if (!(error instanceof ExportRefused)) reportError(error)
      if (sessionRef.current !== session) return
      toast.error(error instanceof ExportRefused ? error.message : t`Could not capture chart image`)
      setOpen(false)
    } finally {
      if (sessionRef.current === session) setCapturing(false)
    }
  }

  const ready = !capturing && composed?.key === composeKey && composed?.capture === capture

  const filename = () => `${slugify(title) || slugify(fallbackName) || 'chart'}.png`

  const handleDownload = () => {
    if (!ready || !composed) return
    downloadBlob(composed.blob, filename())
    toast.success(t`Chart image downloaded`)
  }

  const handleCopy = async () => {
    if (!ready || !composed) return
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
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          trigger ?? (
            <Button variant="outline" size="sm">
              <Share className="size-4" />
              <Trans>Share</Trans>
            </Button>
          )
        }
      />

      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>
            <Trans>Share chart</Trans>
          </PopoverTitle>
        </PopoverHeader>

        <div className="space-y-1">
          <label htmlFor={`share-title-${fieldId}`} className="text-xs font-medium text-muted-foreground">
            <Trans>Title</Trans>
          </label>
          <Input
            id={`share-title-${fieldId}`}
            value={title}
            onChange={event => setTitle(event.target.value)}
            placeholder={t`Chart title`}
            className="h-8"
          />
        </div>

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
          {capturing ? (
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
      </PopoverContent>
    </Popover>
  )
}
