import { Trans } from '@lingui/react/macro'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'

it('shows a name as it is written, tags and all', () => {
  const name = '<b>EU</b> <0/> store'
  const { container } = render(
    <Trans>
      Delete {name}? <a href="/docs">Read more</a>
    </Trans>,
  )
  expect(container.textContent).toBe('Delete <b>EU</b> <0/> store? Read more')
})
