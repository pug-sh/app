import { t } from '@lingui/core/macro'
import { useCallback, useEffect, useRef, useState } from 'react'

export const useSaved = () => {
  const [saved, setSaved] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const flashSaved = useCallback(() => {
    setSaved(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaved(false), 2000)
  }, [])

  return { saved, flashSaved }
}

export const Saved = ({ children = t`Saved` }: { children?: string }) => (
  <span role="status" className="shrink-0 animate-in text-xs text-positive fade-in">
    {children}
  </span>
)
