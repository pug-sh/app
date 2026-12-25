import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { goalSurgeNote } from '@/test/pug-notes'
import { PugNoteRows } from './pug-note-rows'

// A goal can have the name of another row, here the campaign's.
const NOTE = goalSurgeNote(
  'forum.example',
  60,
  [
    { id: 'g1', name: 'Campaign', did: 12 },
    { id: 'g2', name: `${String.fromCodePoint(0x1f680)} Start`, did: 7 },
  ],
  { details: { campaign: { utmCampaign: 'spring' } } },
)

describe.each([
  ['a list', false],
  ['lines', true],
])("a goal's row, as %s", (_name, lines) => {
  it('stands beside a row of the same name', () => {
    // React does, over two rows with one key.
    const complain = vi.spyOn(console, 'error')
    render(<PugNoteRows note={NOTE} timeZone="UTC" lines={lines} />)
    const rows = screen.getAllByText(/^Campaign/).map(label => label.nextElementSibling?.textContent)
    expect(rows).toEqual(['12 of 60 (20%)', 'spring'])
    expect(complain).not.toHaveBeenCalled()
  })

  it('has the name the project gave it, which no page translator should change', () => {
    render(<PugNoteRows note={NOTE} timeZone="UTC" lines={lines} />)
    const labels = [...screen.getAllByText(/^Campaign/), screen.getByText(/^Start/)]
    expect(labels.map(label => label.getAttribute('translate'))).toEqual(['no', null, 'no'])
    expect(labels[2].querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f680.svg')
  })
})
