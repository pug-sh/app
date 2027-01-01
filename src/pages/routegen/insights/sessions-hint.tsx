import { Trans } from '@lingui/react/macro'
import { RowsHint } from './retention-totals-hint'

/** Said under the event of a chart of sessions, which has two places for a filter. */
export const SessionsHint = () => (
  <RowsHint more={<Trans>To count only some of a visit's pages, filter the event's own row.</Trans>}>
    <Trans>The filters below pick whole visits.</Trans>
  </RowsHint>
)
