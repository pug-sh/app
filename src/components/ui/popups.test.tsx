import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Dialog, DialogContent } from './dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './dropdown-menu'
import { Popover, PopoverContent } from './popover'
import { Select, SelectContent, SelectItem } from './select'
import { Sheet, SheetContent } from './sheet'
import { Tooltip, TooltipContent } from './tooltip'

const POPUPS = {
  popover: (
    <Popover open>
      <PopoverContent>Item</PopoverContent>
    </Popover>
  ),
  menu: (
    <DropdownMenu open>
      <DropdownMenuContent>
        <DropdownMenuItem>Item</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  submenu: (
    <DropdownMenu open>
      <DropdownMenuContent>
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>Item</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  select: (
    <Select open>
      <SelectContent>
        <SelectItem value="item">Item</SelectItem>
      </SelectContent>
    </Select>
  ),
  tooltip: (
    <Tooltip open>
      <TooltipContent>Item</TooltipContent>
    </Tooltip>
  ),
  dialog: (
    <Dialog open>
      <DialogContent>Item</DialogContent>
    </Dialog>
  ),
  sheet: (
    <Sheet open>
      <SheetContent>Item</SheetContent>
    </Sheet>
  ),
}

const FOLDER = join(process.cwd(), 'src/components/ui')

// A popup is drawn outside <main>, out of reach of its marker, and our own click capture sends the text of what was
// clicked.
describe('a shared popup', () => {
  it.each(Object.entries(POPUPS))('keeps what a %s shows out of click capture', async (_name, popup) => {
    render(<main data-pug-no-capture>{popup}</main>)
    const item = await screen.findByText('Item')
    expect(item.closest('main')).toBeNull()
    expect(item.closest('[data-pug-no-capture]')).not.toBeNull()
  })

  // One added from the registry, or added again, comes without the marker.
  it('has the marker in every file here that draws a portal', () => {
    const unmarked = readdirSync(FOLDER).filter(file => {
      if (file.includes('.test.')) return false
      const source = readFileSync(join(FOLDER, file), 'utf8')
      const popups = source.match(/<\w+\.Popup\b/g) ?? []
      const marked = source.match(/<\w+\.Popup\b[^>]*?\bdata-pug-no-capture\b/g) ?? []
      return /\bcreatePortal\b|\.Portal\b/.test(source) && marked.length < Math.max(popups.length, 1)
    })
    expect(unmarked).toEqual([])
  })
})
