import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Eye, EyeOff, Plus, X } from 'lucide-react'
import { getIndexedColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { cleanExpression, MAX_EXPRESSION_LENGTH, MAX_FORMULAS, MAX_NAME_LENGTH, parseFormula } from './formula'
import type { FormulaEntry, FormulasController } from './formula-state'

export const AddFormulaButton = ({ formulas }: { formulas: FormulasController }) =>
  formulas.formulas.length < MAX_FORMULAS ? (
    <button
      type="button"
      onClick={formulas.add}
      className={cn(
        'inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-border px-2 text-xs',
        'text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground',
      )}
    >
      <Plus className="h-3 w-3" />
      <Trans>Formula</Trans>
    </button>
  ) : null

// A formula's colour follows its place among those written (see drawTrends), which a blank one takes once written.
const writtenBefore = (formulas: readonly FormulaEntry[], index: number) =>
  formulas.slice(0, index).filter(formula => formula.expression.trim()).length

export const FormulaRows = ({ formulas, rows }: { formulas: FormulasController; rows: number }) =>
  formulas.formulas.map((formula, index) => (
    <FormulaRow
      key={formula.id}
      formula={formula}
      color={getIndexedColor(writtenBefore(formulas.formulas, index)).dot}
      rows={rows}
      onUpdate={formulas.update}
      onRemove={formulas.remove}
    />
  ))

const FormulaRow = ({
  formula,
  color,
  rows,
  onUpdate,
  onRemove,
}: {
  formula: FormulaEntry
  color: string
  rows: number
  onUpdate: FormulasController['update']
  onRemove: FormulasController['remove']
}) => {
  const parsed = formula.expression.trim() ? parseFormula(formula.expression, rows) : undefined
  const error = parsed && 'error' in parsed ? parsed.error : undefined
  return (
    <div className="group flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <div className="inline-flex min-w-0 items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
          <input
            value={formula.name}
            onChange={event => onUpdate(formula.id, { name: event.target.value })}
            placeholder={t`Name`}
            maxLength={MAX_NAME_LENGTH}
            aria-label={t`Formula name`}
            className="h-5 w-24 min-w-0 bg-transparent text-xs outline-none placeholder:text-faint"
          />
          <input
            value={formula.expression}
            onChange={({ target }) => {
              const expression = cleanExpression(target.value)
              if (expression !== target.value) {
                // Set by React instead, it would leave the caret at the end, and the next letter typed would go there.
                const caret = target.selectionStart
                target.value = expression
                target.setSelectionRange(caret, caret)
              }
              onUpdate(formula.id, { expression })
            }}
            // oxlint-disable-next-line lingui/no-unlocalized-strings -- an example formula
            placeholder="B / A"
            maxLength={MAX_EXPRESSION_LENGTH}
            spellCheck={false}
            autoComplete="off"
            aria-label={t`Formula`}
            aria-invalid={error !== undefined}
            className="h-5 w-48 min-w-0 bg-transparent font-mono text-xs outline-none placeholder:text-faint"
          />
        </div>
        <button
          type="button"
          onClick={() => onRemove(formula.id)}
          aria-label={t`Remove formula`}
          className={cn(
            'self-center rounded p-1 text-faint transition-colors hover:bg-muted/50 hover:text-foreground',
            'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden',
          )}
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      {error ? (
        <p className="truncate text-xs text-negative" title={error}>
          {error}
        </p>
      ) : (
        <p className="hidden text-xs text-muted-foreground group-focus-within:block">
          <Trans>Combine row letters with + - * / and ( ). B / A * 100 is B as a % of A.</Trans>
        </p>
      )}
    </div>
  )
}

export const RowVisibilityToggle = ({ hidden, onChange }: { hidden: boolean; onChange: (hidden: boolean) => void }) => (
  <button
    type="button"
    onClick={() => onChange(!hidden)}
    aria-label={t`Hide from the chart`}
    aria-pressed={hidden}
    title={hidden ? t`Show on the chart` : t`Hide from the chart`}
    className="rounded p-0.5 text-faint transition-colors hover:text-foreground"
  >
    {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
  </button>
)
