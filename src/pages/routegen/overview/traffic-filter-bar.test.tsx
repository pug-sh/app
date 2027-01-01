import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { TrafficFilterBar } from './traffic-filter-bar'

const BAR_HEIGHT = 51

// Tells the bar's observer where the bar's box starts and where the part of it on screen starts.
let report: ((top: number, visibleTop: number) => void) | undefined

// happy-dom's IntersectionObserver never reports. This one reports what a test tells it, the way a browser
// does: only when the share of the bar on screen crosses one of the observer's thresholds.
class ReportingObserver {
  callback: IntersectionObserverCallback
  thresholds: number[]

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.thresholds = [options?.threshold ?? 0].flat()
  }

  observe(target: Element) {
    let crossed: number | undefined
    report = (top, visibleTop) => {
      const share = 1 - (visibleTop - top) / BAR_HEIGHT
      const now = this.thresholds.filter(threshold => share >= threshold).length
      if (now === crossed) return
      crossed = now
      const entry = {
        target,
        intersectionRatio: share,
        boundingClientRect: { top },
        intersectionRect: { top: visibleTop },
      }
      this.callback([entry as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
  }

  disconnect() {
    report = undefined
  }
}

beforeEach(() => vi.stubGlobal('IntersectionObserver', ReportingObserver))
afterEach(() => vi.unstubAllGlobals())

describe('the traffic filter bar', () => {
  // On a phone the page's edge would cut it off.
  it('cuts a long value short, never the × that takes it away', () => {
    const name = 'winter_sale_for_puppies_and_their_people'
    const campaign = createFilter('$utmCampaign', PropertySource.AUTO, FilterOperator.EQUALS, name)
    render(<TrafficFilterBar filters={[campaign]} onRemove={() => {}} onClear={() => {}} />)
    const chip = screen.getByTitle('Remove filter')
    expect(chip.classList).toContain('max-w-full')
    const [label, value, cross] = chip.children
    expect(value.classList).toContain('truncate')
    expect(label.classList).toContain('shrink-0')
    expect(cross.classList).toContain('shrink-0')
  })

  it('says for each page in which way it filters, and takes away that one alone', () => {
    const ways = [PropertySource.AUTO, PropertySource.SESSION_ENTRY, PropertySource.SESSION_EXIT]
    const filters = ways.map(way => createFilter('$pathname', way, FilterOperator.EQUALS, '/search'))
    const onRemove = vi.fn()
    render(<TrafficFilterBar filters={filters} onRemove={onRemove} onClear={() => {}} />)
    const chips = screen.getAllByTitle('Remove filter')
    expect(chips.map(chip => chip.textContent)).toEqual(['Page/search', 'Entry page/search', 'Exit page/search'])

    fireEvent.click(chips[2])
    expect(onRemove).toHaveBeenCalledExactlyOnceWith('$pathname', '/search', PropertySource.SESSION_EXIT)
  })

  // The line under it is drawn on data-stuck. It's there for the panels scrolling beneath the bar, so a bar
  // still in its place has none.
  it('is marked stuck only while it is', () => {
    const country = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')
    render(<TrafficFilterBar filters={[country]} onRemove={() => {}} onClear={() => {}} />)
    const bar = screen.getByText('Filters').parentElement

    report?.(117, 117)
    expect(bar?.hasAttribute('data-stuck')).toBe(false)

    // Stuck a pixel above the top, so its top pixel is off screen.
    report?.(-1, 0)
    expect(bar?.hasAttribute('data-stuck')).toBe(true)

    report?.(117, 117)
    expect(bar?.hasAttribute('data-stuck')).toBe(false)
  })
})
