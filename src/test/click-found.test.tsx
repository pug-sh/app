import { render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { clickFound } from './click-found'

it('clicks what comes in only while the search is on', async () => {
  const onClick = vi.fn()
  const Page = () => {
    const [answered, setAnswered] = useState(false)
    useEffect(() => {
      const timer = setTimeout(setAnswered, 20, true)
      return () => clearTimeout(timer)
    }, [])
    return (
      answered && (
        <button type="button" onClick={onClick}>
          Late
        </button>
      )
    )
  }
  render(<Page />)
  await clickFound(screen.findByText('Late'))
  expect(onClick).toHaveBeenCalledOnce()
})
