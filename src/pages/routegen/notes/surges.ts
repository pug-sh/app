import { isFieldSet } from '@bufbuild/protobuf'
import {
  type Annotation,
  type TrafficSourceDetails,
  type TrafficSourceOutcome,
  TrafficSourceOutcomeSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { nameComma } from '@/lib/intl'
import { type Done, goalsIn, goalsOf, rankBy, type Wanted, type Worked } from './worked'

// A site that sent far more visitors than usual, and how many of them took a next step within a day of arriving.
export interface Surge extends Worked, Done {
  site: string
  // Its campaign, or else the page most of its visitors landed on, unless that is the home page.
  about: string
}

const aboutOf = ({ campaign, landingPage }: TrafficSourceDetails) => {
  if (campaign?.utmCampaign) {
    const { utmCampaign, utmSource, utmMedium } = campaign
    const from = [utmSource, utmMedium].filter(Boolean).join(nameComma())
    return from ? `${utmCampaign} (${from})` : utmCampaign
  }
  const path = landingPage?.path ?? ''
  return path === '/' ? '' : path
}

const didOf = (outcome?: TrafficSourceOutcome) => {
  // 0 where the count failed, though the surge had visitors.
  if (!outcome?.visitorCount) return undefined
  // An unset count reads 0 off the message, so presence tells it from nobody.
  if (!isFieldSet(outcome, TrafficSourceOutcomeSchema.field.nextStepVisitorCount)) return undefined
  return Number(outcome.nextStepVisitorCount)
}

const surgeOf = (note: Annotation, source: TrafficSourceDetails): Surge => ({
  note,
  site: source.referrerDomain,
  about: aboutOf(source),
  visitors: Number(source.visitorCount),
  did: didOf(source.outcome),
  counted: Number(source.outcome?.visitorCount ?? 0),
  running: Number(source.outcome?.pendingVisitorCount ?? 0) > 0,
  goals: goalsOf(source.outcome),
})

const usuallyDid = ({ details }: Annotation) =>
  details.case === 'trafficSource' ? Number(details.value.outcome?.usualNextStepVisitorCount ?? 0) : 0

// Whether pug saw anyone take a next step on the site, in a surge or before one, and undefined where it never counted.
const sawSteps = (surges: Surge[]) => {
  if (surges.some(({ note, did = 0 }) => did > 0 || usuallyDid(note) > 0)) return true
  return surges.some(({ did }) => did !== undefined) ? false : undefined
}

export const surgesOf = (notes: Annotation[], ...wanted: Wanted) => {
  const surges = notes.flatMap(note =>
    note.details.case === 'trafficSource' ? [surgeOf(note, note.details.value)] : [],
  )
  const steps = sawSteps(surges)
  const { goals, by } = goalsIn(surges, wanted)
  // Where pug never saw a next step, none of a surge's visitors taking one says nothing about it.
  const told = steps ? surges : surges.map(surge => ({ ...surge, did: undefined }))
  return { surges: rankBy(told, by), goals, by: by?.id, steps }
}
