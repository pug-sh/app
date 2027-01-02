import { t } from '@lingui/core/macro'
import { atomFamily } from 'jotai-family'
import type { ProfileActivitySummary } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { OptionChip } from '@/components/option-chip'
import { storedPrefsAtom } from '@/data/stored-prefs'
import { tsToDate } from '@/lib/timestamp'
import type { SeenColumn } from './_sort'

// Whether a project has passive events, as its last answer said, kept in this browser. Only an answer tells, so the
// chip is drawn by the last one until the next is there, or it would push the chips after it aside.
export const hasPassiveAtom = atomFamily((projectId: string) =>
  storedPrefsAtom(`pug:passive:${projectId}`, stored => ({
    has: (stored as { has?: unknown } | null)?.has === true,
  })),
)

/** When somebody was last seen, by the events the list goes by. */
export const seenAt = (activity: ProfileActivitySummary | undefined, seen: SeenColumn) => {
  const active = tsToDate(activity?.lastSeen)
  const passive = tsToDate(activity?.lastPassiveEventTime)
  if (seen === 'lastSeen') return active
  if (seen === 'lastPassive') return passive
  return active && passive && passive > active ? passive : (active ?? passive)
}

export const seenHead = (seen: SeenColumn) => {
  if (seen === 'lastPassive') return t`Last Passive`
  if (seen === 'lastEvent') return t`Last Event`
  return t`Last Seen`
}

const choices = () => [
  {
    value: 'lastSeen' as const,
    label: t({ message: 'Active', context: 'the kind of events that say when somebody was last seen' }),
    hint: t`When they were last here`,
  },
  {
    value: 'lastPassive' as const,
    label: t({ message: 'Passive', context: 'the kind of events that say when somebody was last seen' }),
    hint: t`When an event last came in without them`,
  },
  {
    value: 'lastEvent' as const,
    label: t({ message: 'All', context: 'the kind of events that say when somebody was last seen' }),
    hint: t`Whichever was later`,
  },
]

export const SeenByChip = ({ value, onChange }: { value: SeenColumn; onChange: (value: SeenColumn) => void }) => (
  <OptionChip
    label={t({ message: 'last seen', context: 'Active, Passive or All follows' })}
    options={choices()}
    value={value}
    onChange={onChange}
  />
)
