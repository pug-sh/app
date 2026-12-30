import { Flag } from 'lucide-react'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'

export const GoalNames = ({ goals }: { goals: Goal[] }) =>
  goals.map(({ id, displayName }) => (
    <span key={id} className="flex min-w-0 items-center gap-1 text-xs">
      <Flag className="size-3 shrink-0" />
      <span translate="no" className="truncate">
        {displayName}
      </span>
    </span>
  ))
