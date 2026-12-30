import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Share } from 'lucide-react'
import { type ReactElement, type ReactNode, type RefObject, useId, useState } from 'react'
import { Choice } from '@/components/choice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { SharePicture } from './share-picture'

type ShareBoxProps = {
  // The chart, which must stand outside this button, or it lands in its own picture. Left out for one that no picture
  // can be taken of.
  targetRef?: RefObject<HTMLElement | null>
  defaultTitle: string
  meta: string
  fallbackName: string
  // Draws what makes a link, under the title that was typed for it. Left out, there is only the picture.
  link?: (title: string) => ReactNode
}

const ShareBox = ({
  targetRef,
  defaultTitle,
  meta,
  fallbackName,
  link,
  prefersPicture,
  onPrefersPicture,
  onClose,
}: ShareBoxProps & {
  prefersPicture: boolean
  onPrefersPicture: (picture: boolean) => void
  onClose: () => void
}) => {
  const ownTitle = defaultTitle.trim() || t`Chart`
  const [title, setTitle] = useState(ownTitle)
  const fieldId = useId()
  const picture = targetRef && (prefersPicture || !link) ? targetRef : undefined

  return (
    <>
      <PopoverHeader>
        <PopoverTitle>
          <Trans>Share chart</Trans>
        </PopoverTitle>
      </PopoverHeader>

      {link && targetRef && (
        <div className="flex gap-1.5">
          <Choice label={t`Link`} selected={!picture} onSelect={() => onPrefersPicture(false)} />
          <Choice label={t`Picture`} selected={!!picture} onSelect={() => onPrefersPicture(true)} />
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={`share-title-${fieldId}`} className="text-xs font-medium text-muted-foreground">
          <Trans>Title</Trans>
        </label>
        <Input
          id={`share-title-${fieldId}`}
          value={title}
          onChange={event => setTitle(event.target.value)}
          placeholder={picture ? t`Chart title` : ownTitle}
          className="h-8"
        />
      </div>

      {/* Kept while the picture is looked at, or coming back to it would make a second link. */}
      {link && <div hidden={!!picture}>{link(title.trim() || ownTitle)}</div>}
      {picture && (
        <SharePicture
          targetRef={picture}
          title={title}
          meta={meta}
          fallbackName={fallbackName}
          onFail={() => (link ? onPrefersPicture(false) : onClose())}
        />
      )}
    </>
  )
}

/** Shares a chart as a picture and, where `link` is given, as a page of its own. */
export const ShareChartButton = ({ trigger, ...box }: ShareBoxProps & { trigger?: ReactElement }) => {
  const [open, setOpen] = useState(false)
  // Outlives the box, so whoever wants pictures says so once.
  const [prefersPicture, setPrefersPicture] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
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
      <PopoverContent
        align="end"
        // In dark, --input is the popover's own color, and the fields would have no edge.
        className="w-80 [--input:var(--border)]"
      >
        <ShareBox
          {...box}
          prefersPicture={prefersPicture}
          onPrefersPicture={setPrefersPicture}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
