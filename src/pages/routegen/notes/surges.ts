import type { Annotation, TrafficSourceDetails } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// A site that sent far more visitors than usual, and what came of it, from the note pug wrote.
export interface Surge {
  note: Annotation
  site: string
  // Its campaign, or else the page most of its visitors landed on, unless that is the home page.
  about: string
  visitors: number
  // How many took a next step within a day of arriving, of the counted ones. Undefined where pug has no count: an older
  // note, or one whose count failed.
  did?: number
  counted: number
  // Whether some still have time to take one.
  running: boolean
}

const aboutOf = ({ campaign, landingPage }: TrafficSourceDetails) => {
  if (campaign?.utmCampaign) {
    const { utmCampaign, utmSource, utmMedium } = campaign
    const from = [utmSource, utmMedium].filter(Boolean).join(', ')
    return from ? `${utmCampaign} (${from})` : utmCampaign
  }
  const path = landingPage?.path ?? ''
  return path === '/' ? '' : path
}

const surgeOf = (note: Annotation, source: TrafficSourceDetails): Surge => {
  // Where the count failed these are 0, though the surge had visitors.
  const counted = Number(source.outcome?.visitorCount ?? 0)
  return {
    note,
    site: source.referrerDomain,
    about: aboutOf(source),
    visitors: Number(source.visitorCount),
    did: counted > 0 ? Number(source.outcome?.nextStepVisitorCount) : undefined,
    counted,
    running: Number(source.outcome?.pendingVisitorCount ?? 0) > 0,
  }
}

const usuallyDid = ({ details }: Annotation) =>
  details.case === 'trafficSource' ? Number(details.value.outcome?.usualNextStepVisitorCount ?? 0) : 0

// The surges among notes, the one that brought the most people to a next step first. Not the highest share: a post that
// 900 people follow and 45 act on did more than one that 20 follow and 5 act on. steps is whether pug saw anyone take
// a next step on the site, in a surge or before one, and undefined where it never counted.
export const surgesOf = (notes: Annotation[]): { surges: Surge[]; steps?: boolean } => {
  const surges = notes
    .flatMap(note => (note.details.case === 'trafficSource' ? [surgeOf(note, note.details.value)] : []))
    .sort((a, b) => (b.did ?? -1) - (a.did ?? -1) || b.visitors - a.visitors)
  if (surges.some(({ note, did = 0 }) => did > 0 || usuallyDid(note) > 0)) return { surges, steps: true }
  return { surges, steps: surges.some(({ did }) => did !== undefined) ? false : undefined }
}

// The share that took a next step, or 'few' where a handful more or less would change it: under 100 visitors, and under
// 10 who did.
export const shareOf = ({ did, counted }: Surge) => {
  if (did === undefined) return undefined
  if (counted < 100 && did < 10) return 'few'
  const percent = (100 * did) / counted
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}
