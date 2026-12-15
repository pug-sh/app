import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { hoverNoteLines, linkedSite, NoteText } from './annotation-note'

const draw = (text: string) => {
  const { container } = render(<NoteText text={text} />)
  const links = [...container.querySelectorAll('a')]
  return { container, text: container.textContent, links: links.map(a => [a.textContent, a.getAttribute('href')]) }
}

describe('NoteText', () => {
  // Most notes are plain text, which Markdown would read a list, a heading or a dead link into.
  it.each([
    '[EU] Search paused',
    '#1 on Product Hunt',
    '1. Launch',
    '- Launch',
    'utm_source and utm_medium',
    '2 * 3 * 4',
    '2 ** 3 ** 4',
    'Renamed _id to user_id',
    'user_id_ is gone',
    'CTR < 2% & <b>falling</b>',
    'two\nlines',
  ])('leaves %j as typed', text => {
    const { container } = draw(text)
    expect(container.textContent).toBe(text)
    expect(container.querySelector('p')?.childElementCount).toBe(0)
  })

  it('breaks its lines where they were typed', () => {
    expect(draw('two\nlines').container.querySelector('p')?.classList.contains('whitespace-pre-wrap')).toBe(true)
  })

  it.each([
    [
      'Tweet https://x.com/some_handle/status/1_2',
      'x.com/some_handle/status/1_2',
      'https://x.com/some_handle/status/1_2',
    ],
    ['Live: https://www.example.com/a.', 'example.com/a', 'https://www.example.com/a'],
    ['(see https://example.com/a)', 'example.com/a', 'https://example.com/a'],
    ['https://example.com/Pug_(dog), and', 'example.com/Pug_(dog)', 'https://example.com/Pug_(dog)'],
    ['[Show HN](https://example.com/item?id=1) is up', 'Show HN', 'https://example.com/item?id=1'],
    ['[Pug](https://example.com/Pug_(dog)) day', 'Pug', 'https://example.com/Pug_(dog)'],
    // An address a note holds is never loaded, only linked to.
    ['![Chart](https://example.com/a.png)', 'Chart', 'https://example.com/a.png'],
  ])('links the address in %j', (text, label, href) => {
    const { container, links } = draw(text)
    expect(links).toEqual([[label, href]])
    expect(container.querySelector('a')?.target).toBe('_blank')
    expect(container.querySelector('img')).toBeNull()
  })

  it.each(['[Win](javascript:alert(1))', '[Win](data:text/html,x)', 'javascript:alert(1)'])('never links %j', text => {
    expect(draw(text)).toMatchObject({ text, links: [] })
  })

  it('draws bold, italics and code', () => {
    const { container } = draw('**Sale [live](https://example.com)**, *really*, `v2`, _now_')
    expect(container.textContent).toBe('Sale live, really, v2, now')
    expect(container.querySelector('strong a')?.textContent).toBe('live')
    expect(container.querySelector('em')?.textContent).toBe('really')
    expect(container.querySelector('code')?.textContent).toBe('v2')
  })

  it('marks up a single character too', () => {
    const { container } = draw('**A** beat **B**, *x* or *y*, _m_ or _n_')
    expect(container.textContent).toBe('A beat B, x or y, m or n')
    const marked = [...container.querySelectorAll('strong, em')].map(el => el.textContent)
    expect(marked).toEqual(['A', 'B', 'x', 'y', 'm', 'n'])
  })
})

// Insights draws its chart at 280 px, and a dashboard tile can be as short as 120.
it.each([
  [280, 1, 6],
  [160, 1, 2],
  [120, 1, 0],
])('a %s px chart with %s values has room for %s lines of notes', (height, values, lines) => {
  expect(hoverNoteLines(height, values)).toBe(lines)
})

it.each([
  ['Tweet https://x.com/a, post https://example.com', 'x.com'],
  ['[Show HN](https://News.YCombinator.com/item?id=1)', 'news.ycombinator.com'],
  ['https://www.reddit.com/r/a', 'reddit.com'],
  ['Launch', undefined],
  // Nothing with a public icon, so nothing to ask the service for.
  ['http://localhost:3000/a', undefined],
  ['http://10.0.0.5/a', undefined],
])('linkedSite reads the first link of %j', (text, site) => {
  expect(linkedSite(text)).toBe(site)
})
