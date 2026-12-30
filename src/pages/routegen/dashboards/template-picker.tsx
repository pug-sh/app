import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type LucideIcon, X } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { nameComma } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { DashboardTemplate, dashboardTemplatesFor } from './dashboard-templates'
import { TileSectionHeader } from './editor-shared'
import { TEMPLATE_GROUPS, type TemplateContext, TILE_TEMPLATES, type TileTemplate } from './templates'

type InlineTemplatePickerProps = {
  ref?: Ref<HTMLDivElement>
  onSelect: (template: TileTemplate) => void
  // Resolved project context, used to hide templates that aren't applicable
  // (e.g. Revenue when the project has no monetization event).
  context: TemplateContext
  // When provided, render a collapse (×) control, used for the "add another
  // tile" flow. Omitted on an empty dashboard, where the picker is shown
  // directly and there is nothing to collapse back to.
  onCancel?: () => void
  hint?: ReactNode
  // At the end of the title's line.
  action?: ReactNode
}

// The project's own events a suggestion opens with, so it reads as this project's and not a stock one.
const seededEvents = (template: TileTemplate, context: TemplateContext) => {
  if (template.group !== 'suggested') return ''
  const content = template.build(context).content
  if (content.case !== 'insight') return ''
  const kinds = content.value.spec?.events.flatMap(query => (query.event?.kind ? [query.event.kind] : [])) ?? []
  return kinds.join(content.value.spec?.insightType === InsightType.FUNNEL ? ' → ' : ', ')
}

const TemplateOption = ({
  icon: Icon,
  displayName,
  description,
  children,
  onClick,
}: {
  icon: LucideIcon
  displayName: string
  description: string
  children?: ReactNode
  onClick: () => void
}) => (
  <button
    type="button"
    onClick={onClick}
    className={cn(
      'flex items-start gap-3 rounded-lg p-3 text-left transition-colors',
      TILE_SURFACE,
      'hover:border-foreground/20 dark:hover:border-foreground/25 card-tiles:hover:border-foreground/20',
    )}
  >
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
      <Icon className="size-4" />
    </span>
    <span className="min-w-0">
      <span className="block font-medium text-sm">{displayName}</span>
      <span className="mt-0.5 block text-muted-foreground text-xs">{description}</span>
      {children}
    </span>
  </button>
)

// Whole dashboards for an empty one to start from, each with the tiles this project's events can fill.
export const DashboardTemplatePicker = ({
  templates,
  onSelect,
  action,
}: {
  templates: ReturnType<typeof dashboardTemplatesFor>
  onSelect: (template: DashboardTemplate) => void
  action?: ReactNode
}) => (
  <div className="rounded-lg border border-border/60 p-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <p className="font-medium text-sm">
        <Trans>Start from a template</Trans>
      </p>
      {action}
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      {templates.map(({ template, tiles }) => (
        <TemplateOption
          key={template.id}
          icon={template.icon}
          displayName={i18n._(template.displayName)}
          description={i18n._(template.description)}
          onClick={() => onSelect(template)}
        >
          <span className="mt-1.5 block text-muted-foreground text-xs">
            {tiles.map(tile => tile.displayName).join(nameComma())}
          </span>
        </TemplateOption>
      ))}
    </div>
  </div>
)

// Inline add-tile picker: renders the tile templates as a grid of light bordered
// option tiles directly in the canvas flow (no popover). Grouped under the shared
// section-divider headers to match the rest of the editor.
export const InlineTemplatePicker = ({ ref, onSelect, onCancel, context, hint, action }: InlineTemplatePickerProps) => {
  return (
    // Scrolled to, it stops below the floating edit bar.
    <div ref={ref} className="scroll-mt-40 rounded-lg border border-border/60 p-4 md:scroll-mt-20">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-sm">
            <Trans>Add a tile</Trans>
          </span>
          {action}
          {onCancel ? (
            <Button size="icon-xs" variant="ghost" onClick={onCancel} aria-label={t`Close`}>
              <X className="size-4" />
            </Button>
          ) : null}
        </div>
        {hint ? <p className="mt-1 text-muted-foreground text-xs">{hint}</p> : null}
      </div>

      <div className="space-y-4">
        {TEMPLATE_GROUPS.map(({ label, group }) => {
          const items = TILE_TEMPLATES.filter(
            template => template.group === group && (template.isAvailable?.(context) ?? true),
          )
          if (items.length === 0) return null
          return (
            <div key={group}>
              <TileSectionHeader title={i18n._(label)} />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {items.map(template => {
                  const events = seededEvents(template, context)
                  return (
                    <TemplateOption
                      key={template.id}
                      icon={template.icon}
                      displayName={i18n._(template.displayName)}
                      description={i18n._(template.description)}
                      onClick={() => onSelect(template)}
                    >
                      {events ? (
                        <span translate="no" className="mt-1.5 block truncate font-mono text-muted-foreground text-xs">
                          {events}
                        </span>
                      ) : null}
                    </TemplateOption>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
