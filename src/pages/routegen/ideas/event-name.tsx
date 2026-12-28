import { Trans } from '@lingui/react/macro'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { TwemojiText } from '@/components/twemoji-img'
import { filterLabel } from '@/lib/chart-query-label'
import { nameComma } from '@/lib/intl'
import { choiceOf, pagePath } from '../goals/goal-event'

const Words = ({ children }: { children: string }) => (
  <span translate="no">
    <TwemojiText>{children}</TwemojiText>
  </span>
)

const labelOf = (event: EventFilter) => {
  const choice = choiceOf(event)
  if (choice.type === 'page') return pagePath(choice.path)
  if (choice.type === 'button') return choice.text
  return [event.kind, ...event.filters.map(filterLabel)].join(nameComma())
}

// What people do, as an idea's row says it.
export const WhatPeopleDo = ({ event }: { event: EventFilter }) => {
  const { type } = choiceOf(event)
  const name = <Words>{labelOf(event)}</Words>
  if (type === 'page') return <Trans>Opened {name}</Trans>
  if (type === 'button') return <Trans>Pressed {name}</Trans>
  return name
}

// What an idea says they reach more often: a goal by its name, or else what they do.
export const ResultName = ({ goal, event }: { goal?: { displayName: string }; event: EventFilter }) => (
  <Words>{goal?.displayName ?? labelOf(event)}</Words>
)
