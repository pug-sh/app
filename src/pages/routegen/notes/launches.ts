import { timestampDate } from '@bufbuild/protobuf/wkt'
import type { Annotation, ContentLaunchDetails } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { contentName, isDayRunning } from '../insights/charts/pug-note'
import { goalsIn, goalsOf, rankBy, type Wanted, type Worked } from './worked'

// New content that drew many of an app's visitors on its busiest day.
export interface Launch extends Worked {
  // Its name, or its id where a person can read that.
  name?: string
  day?: Date
  isDayRunning: boolean
  // How many the app had in all that day. 0 where the note doesn't say.
  appVisitors: number
}

const launchOf = (note: Annotation, launch: ContentLaunchDetails): Launch => ({
  note,
  name: contentName(launch),
  day: launch.peakDayStartTime && timestampDate(launch.peakDayStartTime),
  isDayRunning: isDayRunning(launch),
  visitors: Number(launch.peakDayVisitorCount),
  appVisitors: Number(launch.peakDayAppVisitorCount),
  goals: goalsOf({ goals: launch.goals, visitorCount: launch.peakDayVisitorCount }),
})

export const launchesOf = (notes: Annotation[], ...wanted: Wanted) => {
  const launches = notes.flatMap(note =>
    note.details.case === 'contentLaunch' ? [launchOf(note, note.details.value)] : [],
  )
  const { goals, by } = goalsIn(launches, wanted)
  return { launches: rankBy(launches, by), goals, by: by?.id }
}
