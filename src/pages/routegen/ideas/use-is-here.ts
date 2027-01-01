import { useEffect, useRef } from 'react'

/**
 * Says whether what asked the server for something is still on the page. Somebody can have gone on by the time that the
 * answer lands, and then the address is another page's, and the choice another project's.
 */
export const useIsHere = () => {
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])
  return () => isHere.current
}
