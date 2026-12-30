import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { InsightQuerySpec, RetentionResult } from '@/api/genproto/shared/insights/v1/insights_pb'
import { formatList } from '@/lib/intl'
import { missingInSpend } from '../retention-options'
import { hasSpend, holdsMoney } from '../retention-totals'

// How many currencies a line names, and how many it offers a button each.
const NAMED = 4
const OFFERED = 6

type OnCurrency = (code: string) => void

/** A line over a table whose numbers can mislead, and what to do about it. */
const Caution = ({ text, children }: { text: ReactNode; children?: ReactNode }) => (
  <div className="flex shrink-0 gap-1.5 border-b border-border/50 px-3 py-2 text-xs">
    <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-caution" />
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span className="text-caution">{text}</span>
      {children}
    </div>
  </div>
)

const Fix = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="text-link underline-offset-4 hover:underline print:hidden">
    {children}
  </button>
)

const OnlyCurrency = ({ codes, onCurrency }: { codes: string[]; onCurrency: OnCurrency }) =>
  codes.map(code => (
    <Fix key={code} onClick={() => onCurrency(code)}>
      <Trans>Only {code}</Trans>
    </Fix>
  ))

/** Of a sum in several currencies. */
export const CurrencyLine = ({ codes, onCurrency }: { codes: string[]; onCurrency?: OnCurrency }) => {
  const list = formatList(codes)
  const text =
    onCurrency || codes.length > NAMED
      ? plural(codes.length, {
          one: 'Amounts in # currency are added up without converting them.',
          other: 'Amounts in # currencies are added up without converting them.',
        })
      : t`Amounts in ${list} are added up without converting them.`
  return (
    <Caution text={text}>
      {onCurrency && codes.length > OFFERED ? (
        <span className="text-muted-foreground">
          <Trans>To see one of them, filter the second event by its currency.</Trans>
        </span>
      ) : null}
      {onCurrency && codes.length <= OFFERED ? <OnlyCurrency codes={codes} onCurrency={onCurrency} /> : null}
    </Caution>
  )
}

const dividedText = (summed: string[], dividedBy: string[]) => {
  const codes = formatList(summed)
  const others = formatList(dividedBy)
  if (codes && others) return t`Amounts in ${codes} are divided by amounts in ${others} without converting them.`
  if (codes) return t`Amounts in ${codes} are divided by amounts that don't say their currency.`
  if (others) return t`Amounts that don't say their currency are divided by amounts in ${others}.`
  return t`Neither of the two sums says its currency.`
}

/** The currencies of a sum, where it is money: by its name, or by having one where that doesn't say. */
const currenciesOf = (property: string | undefined, codes: string[]) => {
  const isMoney = holdsMoney(property ?? '') ?? codes.length > 0
  return isMoney ? codes : undefined
}

/** Of a sum divided by another event: filters which that one doesn't have, and anything but one currency in both. */
export const SpendCautions = ({
  result: { overall, currencyCodes, spendCurrencyCodes },
  spec,
  spendHas,
  readOnly,
  onCurrency,
  onFilterSpend,
}: {
  result: RetentionResult
  spec: InsightQuerySpec
  spendHas?: readonly string[]
  readOnly?: boolean
  onCurrency?: OnCurrency
  onFilterSpend?: () => void
}) => {
  const missing = missingInSpend(spec, spendHas)
  const names = formatList(missing.names)
  // Without a payment there is no currency either.
  const paid = currencyCodes.length > 0 || !!overall?.values.some(value => value !== 0)
  const divides = paid && hasSpend(overall?.spend)
  const inBoth = currencyCodes.filter(code => spendCurrencyCodes.includes(code))
  const inOne = inBoth.length === 1 && currencyCodes.length === 1 && spendCurrencyCodes.length === 1
  const summed = currenciesOf(spec.events[1]?.aggregationProperty, currencyCodes)
  const dividedBy = currenciesOf(spec.retentionSpend?.amountProperty, spendCurrencyCodes)
  // Dollars over minutes need no rate, but dollars and euros are still added up there.
  const alone = summed && dividedBy ? [] : (summed ?? dividedBy ?? [])
  const advice = () => {
    if (onFilterSpend && missing.filters.length > 0) {
      return (
        <Fix onClick={onFilterSpend}>
          <Trans>Filter it the same way</Trans>
        </Fix>
      )
    }
    if (readOnly) return null
    return (
      <span className="text-muted-foreground">
        <Trans>Filter that event in its own row too, if it has a property for this.</Trans>
      </span>
    )
  }
  return (
    <>
      {names ? (
        <Caution
          text={
            <Trans>
              People are filtered by <span translate="no">{names}</span>, but the event you divide by isn't, so these
              numbers can read too low.
            </Trans>
          }
        >
          {advice()}
        </Caution>
      ) : null}
      {divides && summed && dividedBy && !inOne ? (
        <Caution text={dividedText(summed, dividedBy)}>
          {onCurrency ? <OnlyCurrency codes={inBoth} onCurrency={onCurrency} /> : null}
        </Caution>
      ) : null}
      {divides && alone.length > 1 ? <CurrencyLine codes={alone} /> : null}
    </>
  )
}
