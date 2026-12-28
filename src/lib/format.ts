import { formatCount, formatShort, numberFormat } from './intl'

export const isMobileOS = (os: string | undefined) => {
  if (!os) return false
  const lower = os.toLowerCase()
  return lower.includes('android') || lower.includes('ios')
}

export const compactNumber = (n: number | bigint) => {
  const v = Number(n)
  return Math.abs(v) < 1000 ? formatCount(v) : formatShort(v)
}

/** The number that chooses the plural beside a printed count: one shortened to `1.2K` is read as 1,200. */
export const countRead = (count: number, printed: string) => {
  if (printed === formatCount(count)) return count
  // Portuguese and Spanish have a form for whole millions, and `1,2 mi` takes it too.
  const unit = count < 1_000_000 ? 100 : 1_000_000
  return Math.round(count / unit) * unit
}

/** Whether an amount keeps less than two figures at this many decimals: 0.0042 would read 0.00. */
export const losesFigures = (amount: number, digits: number) => {
  const figures = Math.abs(Number(amount.toPrecision(2)))
  return figures > 0 && figures < 10 ** (1 - digits)
}

// Money in its currency's own sign (`$49.99`, `€74.00`), or two figures of it where that says less: showing an ad earns
// `$0.0042`. A currency Intl can't format (it takes three-letter codes only) is printed beside the number instead.
export const formatMoney = (amount: number, currency: string | undefined) => {
  if (!currency) return formatCount(amount)
  const unit = { style: 'currency', currency } as const
  try {
    const digits = numberFormat(unit).resolvedOptions().maximumFractionDigits ?? 2
    return numberFormat(losesFigures(amount, digits) ? { ...unit, maximumSignificantDigits: 2 } : unit).format(amount)
  } catch {
    return `${formatCount(amount)} ${currency}`
  }
}

// An amount as an event sent it, written as its card draws it, so a line about the event and the card beside it agree.
// An amount that isn't a number keeps its currency after it, and one sent without a currency stays as it came: nothing
// says it is money.
export const formatSentMoney = (amount: string, currency: string | undefined) => {
  if (!currency) return amount
  const n = amount.trim() === '' ? Number.NaN : Number(amount)
  return Number.isFinite(n) ? formatMoney(n, currency) : `${amount} ${currency}`
}
