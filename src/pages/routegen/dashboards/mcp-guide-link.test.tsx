import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { useLayoutEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AiSetupLink } from './mcp-guide-link'

// The page's text at its first commit, before an effect could load storage and hide the link.
const mount = (Link: typeof AiSetupLink) => {
  let firstCommit = ''
  const FirstCommit = () => {
    useLayoutEffect(() => {
      firstCommit = document.body.textContent ?? ''
    }, [])
    return null
  }
  render(
    <Provider>
      <Link />
      <FirstCommit />
    </Provider>,
  )
  return firstCommit
}

// A page load, not a second mount: getOnInit reads storage when the atom is built, at import, so only
// fresh modules see what the last load stored.
const reload = async () => {
  cleanup()
  vi.resetModules()
  return mount((await import('./mcp-guide-link')).AiSetupLink)
}

describe('AI setup', () => {
  // A link that flashes back for a commit on every load reads as never dismissed.
  it('stays dismissed on later loads, from their first commit', async () => {
    mount(AiSetupLink)
    fireEvent.click(screen.getByRole('button', { name: 'Hide AI setup' }))
    expect(screen.queryByText('AI setup')).toBeNull()

    expect(await reload()).not.toContain('AI setup')
  })
})
