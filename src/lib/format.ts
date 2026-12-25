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
export const countRead = (count: number, printed: string) =>
  printed === formatCount(count) ? count : Math.round(count / 100) * 100

// Money in its currency's own sign (`$49.99`, `€74.00`). A currency Intl can't format (it takes three-letter codes only)
// is printed beside the number instead.
export const formatMoney = (amount: number, currency: string | undefined) => {
  if (!currency) return formatCount(amount)
  try {
    return numberFormat({ style: 'currency', currency }).format(amount)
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
