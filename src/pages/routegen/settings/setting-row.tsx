import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// One setting: what it is on the left, its value or control on the right. A `field` takes a fixed column, so inputs
// line up down a tab, and moves under its label on a phone.
const SettingRow = ({
  label,
  htmlFor,
  description,
  control,
  field = false,
  children,
}: {
  label: string
  htmlFor?: string
  description?: ReactNode
  control: ReactNode
  field?: boolean
  children?: ReactNode
}) => (
  <div
    className={cn(
      'flex justify-between gap-x-8 gap-y-2 border-b border-border/50 py-4 last:border-b-0',
      // By the text, so a label lines up with what's in an input or a button as well as with a plain value.
      field ? 'flex-col sm:flex-row sm:items-baseline' : 'items-baseline',
    )}
  >
    <div className="min-w-0">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </label>
      ) : (
        <p className="text-sm font-medium">{label}</p>
      )}
      {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      {children}
    </div>
    <div className={cn('text-sm', field && 'w-full shrink-0 sm:w-80')}>{control}</div>
  </div>
)

export default SettingRow
