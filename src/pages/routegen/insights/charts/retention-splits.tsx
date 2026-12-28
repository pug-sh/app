import { useState } from 'react'
import type { Granularity, RetentionSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import { countColumns, type RetentionBucket, topShare } from './retention-buckets'
import { RetentionCohort } from './retention-cohort'

// Drawing every table at once can freeze the page, so past this many cells all but the first wait to be scrolled near.
// It is the share picture's limit (MAX_CAPTURE_ELEMENTS, at two elements a cell), so nothing exportable is held back.
const MAX_CELLS = 12_500

export const RetentionSplits = ({
  seriesList,
  labels,
  buckets,
  granularity,
  timeZone,
  startIsReturn,
  compact,
}: {
  seriesList: RetentionSeries[]
  labels: string[]
  buckets: RetentionBucket[]
  granularity: Granularity
  timeZone: string
  startIsReturn: boolean
  compact?: boolean
}) => {
  // Each answer starts over, or the next one would draw every table the page has been to at once.
  const [answer, setAnswer] = useState({ seriesList, number: 0 })
  if (answer.seriesList !== seriesList) setAnswer({ seriesList, number: answer.number + 1 })
  const cellCount = seriesList.reduce((sum, { cohorts }) => sum + cohorts.length * countColumns(cohorts, buckets), 0)
  const top = topShare(seriesList.flatMap(({ cohorts }) => cohorts))

  return seriesList.map((series, si) => {
    const held = cellCount > MAX_CELLS && si > 0
    return (
      <div key={labels[si] ?? si}>
        <div className="flex items-center gap-2 mb-2">
          <span translate="no" className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {labels[si]}
          </span>
          <div className="flex-1 h-px bg-border" />
        </div>
        <RetentionCohort
          key={held ? answer.number : undefined}
          held={held}
          cohorts={series.cohorts}
          buckets={buckets}
          granularity={granularity}
          timeZone={timeZone}
          startIsReturn={startIsReturn}
          compact={compact}
          top={top}
        />
      </div>
    )
  })
}
