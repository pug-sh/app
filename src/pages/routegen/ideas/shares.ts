import { numberFormat } from '@/lib/intl'

// Shares that stand together, all with as many decimals as give the rarest of them two digits, or close ones would read
// alike. What nearly everybody does goes by how few don't.
export const shareFormat = (...shares: number[]) => {
  const rarest = Math.min(...shares.map(share => Math.min(share, 1 - share)).filter(share => share > 0))
  const decimals = Math.max(0, Math.ceil(-Math.log10(rarest) - 1))
  const format = numberFormat({ style: 'percent', minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return (share: number) => format.format(share)
}

// The round numbers of people that a share is told of.
const SIZES = [100, 1000, 10_000]

// Whether at least two of them do and two don't, since one could be half a person or one and a half.
const isEnough = (share: number, of: number) => {
  const rarest = Math.min(share, 1 - share)
  return rarest === 0 || rarest * of >= 2
}

// It never says all of them short of that.
const countOf = (share: number, of: number) => Math.min(Math.round(share * of), share < 1 ? of - 1 : of)

// A share as so many of the smallest round number of people that is enough. A count of 0 can be a few of more people,
// which `baseLine` says as fewer than one.
export const outOf = (share: number) => {
  const of = SIZES.find(size => isEnough(share, size)) ?? 10_000
  return { count: countOf(share, of), of }
}

// Two shares as so many of the same number of people, to stand side by side. Where one is ahead, they are never alike.
export const pairOf = (did: number, others: number, isAhead = false) => {
  const isTold = (of: number) => !isAhead || countOf(did, of) !== countOf(others, of)
  const of = SIZES.find(size => isEnough(did, size) && isEnough(others, size) && isTold(size)) ?? 10_000
  return { did: countOf(did, of), others: countOf(others, of), of }
}
