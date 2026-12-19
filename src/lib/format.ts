export const isMobileOS = (os: string | undefined) => {
  if (!os) return false
  const lower = os.toLowerCase()
  return lower.includes('android') || lower.includes('ios')
}

const plainNumber = new Intl.NumberFormat()

export const compactNumber = (n: number | bigint) => {
  const v = Number(n)
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (v >= 1_000) return (v / 1_000).toFixed(1).replace(/\.0$/, '') + 'K'
  return plainNumber.format(v)
}

// Money in its currency's own sign (`$49.99`, `€74.00`), read in en-US as the dashboard's other figures are. A
// currency Intl can't format (it takes three-letter codes only) is printed beside the number instead.
export const formatMoney = (amount: number, currency: string | undefined) => {
  if (!currency) return amount.toLocaleString('en-US')
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)
  } catch {
    return `${amount.toLocaleString('en-US')} ${currency}`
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
