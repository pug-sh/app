import { mean, sum, variance } from 'd3-array'

// Whether two numbers differ by more than such numbers do by themselves. People believe the word, so a wrong 'real' is
// worse than a missed one: 'chance' also stands for what can't be told.
export type RealOrChance = 'real' | 'chance'

// How often a difference may be called real when nothing differs: once in 20 lists of groups, however long, and once
// in 50 pairs of periods. Stricter there, since weeks next to each other are more alike than weeks far apart.
const WRONG_GROUPS = 0.05
const WRONG_PERIODS = 0.02

const FEWEST_EXPECTED = 5
const FEWEST_DAYS = 10
const WEEK = 7

export type Group = {
  people: number
  // How many of them did it.
  did: number
  // The server's sum of the groups beyond those it lists. It counts among the others, and gets no word itself.
  isRest?: boolean
}

// By Stirling's series, which has eight digits right from 10 up.
const logFactorial = (n: number) => {
  let above = 0
  let x = n
  for (; x < 10; x++) above += Math.log(x + 1)
  return (x + 0.5) * Math.log(x) - x + Math.log(2 * Math.PI) / 2 + 1 / (12 * x) - 1 / (360 * x ** 3) - above
}

// Fisher's exact test: how likely a group is to be at least this far off the others, either way, if all are alike. The
// usual normal curve finds small groups real too often.
const chanceOfGroup = (did: number, people: number, othersDid: number, others: number): number => {
  // Few who did it are many who didn't.
  if (did * others < othersDid * people) return chanceOfGroup(people - did, people, others - othersDid, others)
  const everybody = people + others
  const all = did + othersDid
  const ways = [people, others, all, everybody - all]
  const cells = [everybody, did, people - did, othersDid, others - othersDid]
  let term = Math.exp(sum(ways, logFactorial) - sum(cells, logFactorial))
  let tail = 0
  // One more of the group and one fewer of the others at a time, for as long as that adds anything.
  for (let more = 0; term > tail * 1e-9; more++) {
    tail += term
    term *= (people - did - more) / (did + more + 1)
    term *= (othersDid - more) / (others - othersDid + more + 1)
  }
  return 2 * tail
}

/**
 * Whether each group's share of people who did it is its own: held against all the others together, and the stricter
 * the more groups there are, since one of twenty looks special by luck alone. Everybody has to be in one group only.
 * `looks` is how many such lists of the same people are shown at once.
 */
export const groupsDiffer = (groups: readonly Group[], looks = 1) => {
  const everybody = sum(groups, ({ people }) => people)
  const did = sum(groups, group => group.did)
  const rarer = Math.min(did, everybody - did)
  const judged = groups.filter(({ people, isRest }) => people > 0 && !isRest).length
  return groups.map((group): RealOrChance | undefined => {
    const others = everybody - group.people
    if (group.isRest || group.people === 0 || others === 0 || rarer === 0) return undefined
    if ((Math.min(group.people, others) * rarer) / everybody < FEWEST_EXPECTED) return 'chance'
    const chance = chanceOfGroup(group.did, group.people, did - group.did, others)
    return chance < WRONG_GROUPS / judged / looks ? 'real' : 'chance'
  })
}

const STEPS = 300

// How likely Student's t is to get this far from 0, either way. With t as the tangent of an angle, that is how much of
// the area under a power of the cosine lies past it, so `freedom` can be a fraction.
const chanceOfT = (t: number, freedom: number) => {
  const areaPast = (angle: number) => {
    const step = (Math.PI / 2 - angle) / STEPS
    return step * sum(Array.from({ length: STEPS }, (_, i) => Math.cos(angle + (i + 0.5) * step) ** (freedom - 1)))
  }
  return areaPast(Math.atan(Math.abs(t) / Math.sqrt(freedom))) / areaPast(0)
}

// Without the days that have no value: d3 leaves NaN out.
const weekAverages = (days: readonly number[]) =>
  Array.from({ length: days.length / WEEK }, (_, week) => mean(days.slice(week * WEEK, (week + 1) * WEEK)))

/**
 * Whether a figure has changed since an earlier period, from the whole days of both in order, NaN for one without a
 * value. `rose` is which way the figure went.
 *
 * It compares whole weeks. Any seven days in a row hold each weekday once, so neither period's weekdays matter, and a
 * sale of several days is one odd week, not seven odd days that agree with each other.
 */
export const periodsDiffer = (
  now: readonly number[],
  before: readonly number[],
  rose: boolean,
): RealOrChance | undefined => {
  const count = Math.floor(Math.min(now.length, before.length) / WEEK)
  if (count < 2) return undefined
  const periods = [now, before].map(days => days.slice(-count * WEEK))
  const [later, earlier] = periods.map(weekAverages)
  if ([...later, ...earlier].includes(undefined)) return undefined
  // On a few days alone, weeks can agree by luck.
  if (periods.flat().filter(Boolean).length < FEWEST_DAYS) return 'chance'
  const change = (sum(later) - sum(earlier)) / count
  if (change === 0 || change > 0 !== rose) return 'chance'
  const [ofLater, ofEarlier] = [later, earlier].map(weeks => (variance(weeks) ?? 0) / count)
  const spread = ofLater + ofEarlier
  if (spread === 0) return 'real'
  // Welch's: when one period's weeks vary more than the other's, they say less than as many that vary alike.
  const freedom = ((count - 1) * spread ** 2) / (ofLater ** 2 + ofEarlier ** 2)
  return chanceOfT(change / Math.sqrt(spread), freedom) < WRONG_PERIODS ? 'real' : 'chance'
}
