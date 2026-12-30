import { Fragment } from 'react'

/**
 * Offers a line break after each match of `after`. An address or a name written in code is one long word to the line
 * breaker, which then cuts it anywhere it runs out of room. This wraps it between its parts instead; a part longer than
 * the line still breaks inside.
 */
export const breakable = (text: string, after: RegExp) => {
  let offset = 0
  return text.split(after).map(part => {
    const at = offset
    offset += part.length
    return (
      <Fragment key={at}>
        {at > 0 && <wbr />}
        {part}
      </Fragment>
    )
  })
}
