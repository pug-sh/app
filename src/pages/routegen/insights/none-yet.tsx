import { Trans } from '@lingui/react/macro'
import { nameComma } from '@/lib/intl'

/** Says which of a chart's events haven't come in. */
export const NoneYet = ({ names }: { names: readonly string[] }) => {
  const list = names.join(nameComma())
  return names.length === 1 ? (
    <Trans>
      No <span translate="no">{list}</span> events yet
    </Trans>
  ) : (
    <Trans>
      No events yet for <span translate="no">{list}</span>
    </Trans>
  )
}

/** Asks whether another event was meant, which is one to press where somebody can change the chart. */
export const DidYouMean = ({ name, onTake }: { name: string; onTake?: () => void }) =>
  onTake ? (
    <Trans>
      Did you mean{' '}
      <button type="button" translate="no" className="text-link underline-offset-4 hover:underline" onClick={onTake}>
        {name}
      </button>
      ?
    </Trans>
  ) : (
    <Trans>
      Did you mean <span translate="no">{name}</span>?
    </Trans>
  )
