import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

// Base UI aims a tooltip's arrow at its trigger through the arrow's inline top. The registry's classes pinned a side
// tooltip's arrow to its middle with an !important top, so a tooltip shifted to fit the screen pointed past its
// trigger. A re-add of this file from the registry brings those classes back, and this goes red.
describe("a tooltip's arrow", () => {
  it('is left where Base UI aims it on every side tooltip', () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger>Trigger</TooltipTrigger>
          <TooltipContent side="left">Tip</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    )
    const arrow = document.querySelector('[data-slot="tooltip-content"] > [aria-hidden="true"]')
    if (!arrow) throw new Error('the tooltip drew no arrow')
    const classes = arrow.className.split(' ')

    for (const side of ['left', 'right', 'inline-start', 'inline-end']) {
      const variant = classes.filter(c => c.startsWith(`data-[side=${side}]:`))
      expect(
        variant.filter(c => /:(top-|-translate-y-)/.test(c)),
        side,
      ).toEqual([])
      // The arrow's base class lifts it for the top and bottom sides; a side tooltip's arrow undoes that.
      expect(variant, side).toContain(`data-[side=${side}]:translate-y-0`)
    }
  })
})
