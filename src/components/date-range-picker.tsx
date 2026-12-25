import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { FocusableDayButton } from '@/components/focusable-day-button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fmtChipRange, fmtDate, presetName, TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { calendarWords } from '@/lib/languages'
import { cn } from '@/lib/utils'

const CALENDAR_PARTS = { DayButton: FocusableDayButton }

const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)

export interface TimeRange {
  from: Date
  to: Date
  // A preset's name, or a page's own words. The chip shows it (presetName) instead of dates.
  label?: string
}

export interface DatePreset {
  label: string
  // now is the one clock reading the preset resolves from; each preset reads its own when it isn't given.
  resolve: (now?: Date) => TimeRange
}

export function DateRangePicker({
  value,
  onChange,
  allowUnset,
  presets = TIME_RANGE_PRESETS,
  unsetLabel = t`All time`,
}: {
  value: TimeRange | undefined
  onChange: (range: TimeRange | undefined) => void
  allowUnset?: boolean
  presets?: DatePreset[]
  unsetLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<'from' | 'to'>('from')
  const fallback = presets[0].resolve()
  const [draftFrom, setDraftFrom] = useState(value?.from ?? fallback.from)
  const [draftTo, setDraftTo] = useState(value?.to ?? fallback.to)

  useEffect(() => {
    if (open) {
      setDraftFrom(value?.from ?? fallback.from)
      setDraftTo(value?.to ?? fallback.to)
      setEditing('from')
    }
    // Reset draft state only when the popover opens/closes, not when value or fallback change.
  }, [open])

  const applyAndClose = (from: Date, to: Date) => {
    onChange({ from, to: endOfDay(to) })
    setOpen(false)
  }

  const handleDayClick = (day: Date) => {
    if (editing === 'from') {
      setDraftFrom(day)
      setDraftTo(day)
      setEditing('to')
    } else {
      if (day < draftFrom) {
        setDraftFrom(day)
      } else {
        setDraftTo(day)
        applyAndClose(draftFrom, day)
      }
    }
  }

  let label = unsetLabel
  if (value) label = value.label ? presetName(value.label) : fmtChipRange(value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7 hover:bg-muted/40 transition-colors">
        <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs gap-1">
          <CalendarDays className="w-3 h-3" />
          <Trans>time</Trans>
        </span>
        <span className="px-2 h-full flex items-center">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <div className="flex items-center gap-1 px-3 py-2 border-b border-border/50">
          <button
            type="button"
            onClick={() => setEditing('from')}
            className={cn(
              'text-xs px-2 py-1 rounded-md transition-colors',
              editing === 'from'
                ? 'bg-primary/10 text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {fmtDate(draftFrom)}
          </button>
          <span className="text-xs text-muted-foreground/50">–</span>
          <button
            type="button"
            onClick={() => setEditing('to')}
            className={cn(
              'text-xs px-2 py-1 rounded-md transition-colors',
              editing === 'to'
                ? 'bg-primary/10 text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {fmtDate(draftTo)}
          </button>
        </div>
        <div className="flex">
          <div className="border-r border-border/50 py-1.5 px-1 min-w-[260px] flex flex-col gap-0.5">
            {presets.map(preset => {
              const display = preset.resolve()
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    onChange({ ...preset.resolve(), label: preset.label })
                    setOpen(false)
                  }}
                  className="flex items-baseline justify-between gap-3 px-2.5 py-1 text-xs text-left rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  <span className="whitespace-nowrap">{presetName(preset.label)}</span>
                  <span className="shrink-0 whitespace-nowrap text-faint tabular-nums">
                    {fmtDate(display.from)} – {fmtDate(display.to)}
                  </span>
                </button>
              )
            })}
            {allowUnset && (
              <button
                type="button"
                onClick={() => {
                  onChange(undefined)
                  setOpen(false)
                }}
                className="px-2.5 py-1 text-xs text-left rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
              >
                {unsetLabel}
              </button>
            )}
          </div>
          <Calendar
            mode="range"
            selected={{ from: draftFrom, to: draftTo }}
            onSelect={(_range, triggerDate) => handleDayClick(triggerDate)}
            disabled={{ after: new Date() }}
            numberOfMonths={2}
            components={CALENDAR_PARTS}
            {...calendarWords()}
            className="font-[inherit]"
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
