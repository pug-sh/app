import { numberFormat } from '@/lib/intl'

// Shares that stand together, all with as many decimals as give the rarest of them two digits, or close ones would read
// alike. What nearly everybody does goes by how few don't.
export const shareFormat = (...shares: number[]) => {
  const rarest = Math.min(...shares.map(share => Math.min(share, 1 - share)).filter(share => share > 0))
  const decimals = Math.max(0, Math.ceil(-Math.log10(rarest) - 1))
  const format = numberFormat({ style: 'percent', minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return (share: number) => format.format(share)
}

// A share as so many of a round number of people. It's the smallest of which at least two do and two don't, since one
// could be half a person or one and a half, and all of them would be too many.
export const outOf = (share: number) => {
  const rarest = Math.min(share, 1 - share)
  const of = [100, 1000].find(people => rarest === 0 || rarest * people >= 2) ?? 10_000
  return { count: Math.round(share * of), of }
}
