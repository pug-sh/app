import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { InsightQuerySpec, RetentionResult } from '@/api/genproto/shared/insights/v1/insights_pb'
import { formatList } from '@/lib/intl'
import { hasSpend } from '../retention-totals'

// How many currencies a line names, and how many it offers a button each.
const NAMED = 4
const OFFERED = 6

type OnCurrency = (code: string) => void

/** A line over a table whose numbers can mislead, and what to do about it. */
const Caution = ({ text, children }: { text: string; children?: ReactNode }) => (
  <div className="flex shrink-0 gap-1.5 border-b border-border/50 px-3 py-2 text-xs">
    <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-caution" />
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span className="text-caution">{text}</span>
      {children}
    </div>
  </div>
)

const OnlyCurrency = ({ codes, onCurrency }: { codes: string[]; onCurrency: OnCurrency }) =>
  codes.map(code => (
    <button
      key={code}
      type="button"
      onClick={() => onCurrency(code)}
      className="text-link underline-offset-4 hover:underline print:hidden"
    >
      <Trans>Only {code}</Trans>
    </button>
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

const dividedText = (paidIn: string[], spentIn: string[]) => {
  const amounts = formatList(paidIn)
  const spend = formatList(spentIn)
  if (amounts && spend) return t`Amounts in ${amounts} are divided by spend in ${spend} without converting them.`
  if (amounts) return t`Amounts are in ${amounts}, and the spend doesn't say its currency.`
  if (spend) return t`The spend is in ${spend}, and the amounts don't say their currency.`
  return t`Neither the amounts nor the spend name a currency.`
}

/** Of a return on ad spend: filters that the spend doesn't have, and anything but one currency in both. */
export const SpendCautions = ({
  result: { overall, currencyCodes, spendCurrencyCodes },
  spec,
  onCurrency,
}: {
  result: RetentionResult
  spec: InsightQuerySpec
  onCurrency?: OnCurrency
}) => {
  // Not the first event's own, which can be what makes the two match: only visits with a campaign, say.
  const filtersPeople = spec.filterGroups.some(({ filters }) => filters.length > 0)
  const filtersSpend = !!spec.retentionSpend?.event?.filters.length
  // Without a payment there is no currency either.
  const paid = currencyCodes.length > 0 || !!overall?.values.some(value => value !== 0)
  const inBoth = currencyCodes.filter(code => spendCurrencyCodes.includes(code))
  const inOne = inBoth.length === 1 && currencyCodes.length === 1 && spendCurrencyCodes.length === 1
  return (
    <>
      {filtersPeople && !filtersSpend ? (
        <Caution
          text={t`Filters choose people, not spend, so these numbers read too low. Filter the spend in its own row too.`}
        />
      ) : null}
      {paid && hasSpend(overall?.spend) && !inOne ? (
        <Caution text={dividedText(currencyCodes, spendCurrencyCodes)}>
          {onCurrency ? <OnlyCurrency codes={inBoth} onCurrency={onCurrency} /> : null}
        </Caution>
      ) : null}
    </>
  )
}
