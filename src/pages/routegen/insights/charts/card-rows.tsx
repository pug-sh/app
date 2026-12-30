import type { ReactNode } from 'react'

export type CardRow = { label: string; value: string }

// What a hover card says of one bar or square, where a dot for each row would only repeat the chart's one colour.
export const CardRows = ({ title, rows, note }: { title: ReactNode; rows: CardRow[]; note?: string }) => (
  <div className="space-y-1 px-3 py-2.5 text-xs">
    <p className="pb-0.5 font-medium text-foreground">{title}</p>
    {rows.map(({ label, value }) => (
      <div key={label} className="flex items-center justify-between gap-6">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-foreground tabular-nums">{value}</span>
      </div>
    ))}
    {note ? <p className="text-muted-foreground">{note}</p> : null}
  </div>
)
