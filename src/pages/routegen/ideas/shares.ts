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
const MOST = 1_000_000
const SIZES = [100, 1000, 10_000, 100_000, MOST]

// Whether at least two of them do and two don't, since one could be half a person or one and a half.
const isEnough = (share: number, of: number) => {
  const rarest = Math.min(share, 1 - share)
  return rarest === 0 || rarest * of >= 2
}

// It never says all of them short of that.
const countOf = (share: number, of: number) => Math.min(Math.round(share * of), share < 1 ? of - 1 : of)

// The first round number that is enough, and no more than there were people. Of fewer than 100 nobody tells a share.
const sizeFor = (most: number, isFit: (of: number) => boolean) => {
  const sizes = SIZES.filter(size => size <= most)
  return sizes.find(isFit) ?? sizes.at(-1) ?? SIZES[0]
}

// A share as so many of the smallest round number of people that is enough. A count of 0 can be a few of more people.
export const outOf = (share: number, most = MOST) => {
  const of = sizeFor(most, size => isEnough(share, size))
  return { count: countOf(share, of), of }
}

// Two shares as so many of the same number of people, to stand side by side. Where one is ahead, they are never alike,
// unless there were too few people to tell them apart.
export const pairOf = (did: number, others: number, isAhead = false, most = MOST) => {
  const isTold = (of: number) => !isAhead || countOf(did, of) !== countOf(others, of)
  const of = sizeFor(most, size => isEnough(did, size) && isEnough(others, size) && isTold(size))
  return { did: countOf(did, of), others: countOf(others, of), of }
}
