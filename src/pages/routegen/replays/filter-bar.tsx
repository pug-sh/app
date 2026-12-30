import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ChevronRight, Plus, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { DateRangePicker } from '@/components/date-range-picker'
import { useSuggestions } from '@/components/event-filters/hooks'
import { ApplyFooter, SingleValueEditor } from '@/components/event-filters/value-editors'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { chipActiveClass, chipIdleClass, chipTriggerClass } from '@/lib/chip-styles'
import { getSeriesColor } from '@/lib/event-colors'
import { formatSpan } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { ReplayFilters } from './filters'

// In seconds.
const DURATIONS = [30, 60, 120, 300, 600]
const durationLabel = (seconds: number) =>
  seconds % 60 === 0 ? formatSpan(seconds / 60, 'minute') : formatSpan(seconds, 'second')

type Field = 'duration' | 'page' | 'user'
const FIELDS: Field[] = ['duration', 'page', 'user']

// The operators that a filter chip shows elsewhere.
const SYMBOLS: Record<Field, string> = { duration: '≥', page: '⊃', user: '=' }

const nameOf = (field: Field) => {
  if (field === 'duration') return t`Duration`
  return field === 'page' ? t`Page` : t`User ID`
}
// On a chip, in small letters as on every other.
const chipNameOf = (field: Field) => {
  if (field === 'duration') return t`duration`
  return field === 'page' ? t`page` : t`user`
}

const EventToggle = ({
  kind,
  on,
  onChange,
  children,
}: {
  kind: string
  on: boolean | undefined
  onChange: (on: boolean) => void
  children: ReactNode
}) => {
  useAtomValue(themeRevisionAtom)
  return (
    <button
      type="button"
      aria-pressed={!!on}
      onClick={() => onChange(!on)}
      className={cn(chipTriggerClass, on ? chipActiveClass : chipIdleClass)}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
      {children}
    </button>
  )
}

const DurationEditor = ({ value, onPick }: { value: number | undefined; onPick: (seconds: number) => void }) => (
  <div className="flex flex-col p-1">
    {DURATIONS.map(seconds => (
      <button
        key={seconds}
        type="button"
        onClick={() => onPick(seconds)}
        className={cn(
          'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/50',
          seconds === value && 'bg-muted font-medium',
        )}
      >
        <span className="w-5 text-center font-mono text-muted-foreground">{SYMBOLS.duration}</span>
        {durationLabel(seconds)}
      </button>
    ))}
  </div>
)

const TextEditor = ({
  field,
  value,
  onPick,
}: {
  field: 'page' | 'user'
  value: string | undefined
  onPick: (text: string) => void
}) => {
  const [typed, setTyped] = useState(value ?? '')
  const { suggestions, loaded, error } = useSuggestions(field === 'page' ? '$pathname' : '', PropertySource.AUTO)
  const text = typed.trim()
  const apply = () => {
    if (text) onPick(text)
  }
  return (
    <SingleValueEditor
      property=""
      value={typed}
      onChange={setTyped}
      onPick={onPick}
      onCommit={apply}
      suggestions={suggestions}
      loaded={loaded}
      error={error}
      footer={<ApplyFooter onClick={apply} disabled={!text} />}
    />
  )
}

const FieldEditor = ({
  field,
  filters,
  onPick,
}: {
  field: Field
  filters: ReplayFilters
  onPick: (change: Partial<ReplayFilters>) => void
}) =>
  field === 'duration' ? (
    <DurationEditor value={filters.duration} onPick={duration => onPick({ duration })} />
  ) : (
    <TextEditor field={field} value={filters[field]} onPick={text => onPick({ [field]: text })} />
  )

const FieldChip = ({
  field,
  filters,
  onChange,
}: {
  field: Field
  filters: ReplayFilters
  onChange: (change: Partial<ReplayFilters>) => void
}) => {
  const [open, setOpen] = useState(false)
  const { duration } = filters
  const isText = field !== 'duration'
  const value = isText ? filters[field] : duration && durationLabel(duration)
  return (
    <span className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs">
      <span className="flex h-full shrink-0 items-center bg-muted/50 px-2 text-muted-foreground">
        {chipNameOf(field)}
      </span>
      <span className="flex h-full shrink-0 items-center px-1.5 text-faint">{SYMBOLS[field]}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="flex h-full min-w-0 items-center px-2 transition-colors hover:bg-muted/40">
          <span
            translate={isText ? 'no' : undefined}
            className={cn('max-w-56 truncate', isText && 'font-mono')}
            title={isText ? filters[field] : undefined}
          >
            {value}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <FieldEditor
            field={field}
            filters={filters}
            onPick={change => {
              onChange(change)
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
      <button
        type="button"
        aria-label={t`Remove filter`}
        onClick={() => onChange({ [field]: undefined })}
        className="flex h-full items-center px-1.5 text-faint transition-colors hover:bg-muted/40 hover:text-foreground"
      >
        <X className="size-3" />
      </button>
    </span>
  )
}

const AddFilter = ({
  filters,
  onChange,
}: {
  filters: ReplayFilters
  onChange: (change: Partial<ReplayFilters>) => void
}) => {
  const [open, setOpen] = useState(false)
  const [field, setField] = useState<Field | null>(null)
  const unused = FIELDS.filter(field => !filters[field])
  if (unused.length === 0) return null
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next)
        setField(null)
      }}
    >
      <PopoverTrigger className={cn(chipTriggerClass, chipIdleClass, 'gap-1', open && 'text-foreground')}>
        <Plus className="size-3" />
        <Trans>Filter</Trans>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        {field ? (
          <>
            <div className="flex items-center gap-1 px-3 pt-2 pb-1 text-xs text-muted-foreground">
              <button type="button" className="hover:text-foreground" onClick={() => setField(null)}>
                <Trans>Filter</Trans>
              </button>
              <ChevronRight className="size-2.5" />
              <span className="text-foreground">{nameOf(field)}</span>
            </div>
            <FieldEditor
              field={field}
              filters={filters}
              onPick={change => {
                onChange(change)
                setOpen(false)
                setField(null)
              }}
            />
          </>
        ) : (
          <div className="flex flex-col p-1">
            {unused.map(field => (
              <button
                key={field}
                type="button"
                onClick={() => setField(field)}
                className="rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/50"
              >
                {nameOf(field)}
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export const FilterBar = ({
  filters,
  onChange,
}: {
  filters: ReplayFilters
  onChange: (change: Partial<ReplayFilters>) => void
}) => (
  <>
    <DateRangePicker value={filters.time} onChange={time => onChange({ time })} allowUnset />
    <EventToggle kind="rage_click" on={filters.rage} onChange={rage => onChange({ rage })}>
      <Trans>Rage clicks</Trans>
    </EventToggle>
    <EventToggle kind="dead_click" on={filters.dead} onChange={dead => onChange({ dead })}>
      <Trans>Dead clicks</Trans>
    </EventToggle>
    {FIELDS.filter(field => filters[field]).map(field => (
      <FieldChip key={field} field={field} filters={filters} onChange={onChange} />
    ))}
    <AddFilter filters={filters} onChange={onChange} />
  </>
)
