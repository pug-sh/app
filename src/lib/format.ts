export const isMobileOS = (os: string | undefined) => {
  if (!os) return false
  const lower = os.toLowerCase()
  return lower.includes('android') || lower.includes('ios')
}

const plainNumber = new Intl.NumberFormat()

// Rounding can fill the unit it was picked for (999.96K is 1M), so the unit is picked again after it. Null below the
// smallest unit.
export const shortenBy = (v: number, units: readonly (readonly [size: number, suffix: string])[]) => {
  const abs = Math.abs(v)
  const first = units.find(([size]) => abs >= size)
  if (!first) return null
  const step = first[0] / 10
  const rounded = Math.round(abs / step) * step
  const [size, suffix] = units.find(([size]) => rounded >= size) ?? first
  return `${v < 0 ? '-' : ''}${(rounded / size).toFixed(1).replace(/\.0$/, '')}${suffix}`
}

const COMPACT_UNITS = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
] as const

export const compactNumber = (n: number | bigint) => {
  const v = Number(n)
  return shortenBy(v, COMPACT_UNITS) ?? plainNumber.format(v)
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
