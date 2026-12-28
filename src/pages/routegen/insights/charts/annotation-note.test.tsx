import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { contentNote } from '@/test/pug-notes'
import { hoverNoteLines, NoteText, TitleText } from './annotation-note'
import { verbatim } from './note-text'

const draw = (text: string) => {
  const { container } = render(<NoteText text={text} />)
  const links = [...container.querySelectorAll('a')]
  return { container, text: container.textContent, links: links.map(a => [a.textContent, a.getAttribute('href')]) }
}

describe('NoteText', () => {
  // Most notes are plain text, which Markdown would read a heading, a list or a dead link into.
  it.each([
    '[EU] Search paused',
    '#1 on Product Hunt',
    '-5% signups',
    '+ 10% signups',
    '3.5 is out',
    '>50% from ads',
    '*****',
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

  it.each([
    'https://www.example.com/a',
    '[Win](https://example.com)',
    '__proto__',
    '*a* b',
    '~~a~~',
    '# Big',
    '2. b',
    '- a',
    '> a',
  ])('shows the name %j as it came', name => {
    const { container, links } = draw(`- ${verbatim(name)}: 1`)
    expect([container.textContent, links]).toEqual([`${name}: 1`, []])
    expect(container.querySelectorAll('strong, em, s, h4, ol, blockquote, li li')).toHaveLength(0)
  })

  it('draws bold, italics and code', () => {
    const { container } = draw('**Sale [live](https://example.com)**, *really*, `v2`, _now_')
    expect(container.textContent).toBe('Sale live, really, v2, now')
    expect(container.querySelector('strong a')?.textContent).toBe('live')
    expect(container.querySelector('em')?.textContent).toBe('really')
    expect(container.querySelector('code')?.textContent).toBe('v2')
  })

  it('draws the other marks for bold, strikethrough and both at once', () => {
    const { container } = draw('__Sale__ ~~Monday~~ ***now***, *a **big** one*')
    expect(container.querySelector('p')?.innerHTML).toBe(
      '<strong>Sale</strong> <s>Monday</s> <strong><em>now</em></strong>, <em>a <strong>big</strong> one</em>',
    )
  })

  it('draws headings, lists, quotes and code blocks, and the text between them', () => {
    const { container } = draw(
      '# **Launch** day\nWent out at noon\n- Tweet\n- Mail\n \n3. Third\n4. Fourth\n> Nice\n> one\n```sql\n- 1\n```\nDone',
    )
    const blocks = [...(container.firstElementChild?.children ?? [])]
    expect(blocks.map(el => [el.localName, el.textContent])).toEqual([
      ['h4', 'Launch day'],
      ['p', 'Went out at noon'],
      ['ul', 'TweetMail'],
      ['ol', 'ThirdFourth'],
      ['blockquote', 'Nice\none'],
      ['pre', '- 1'],
      ['p', 'Done'],
    ])
    expect(container.querySelector('h4 strong')?.textContent).toBe('Launch')
    expect([...container.querySelectorAll('ul > li')].map(li => li.textContent)).toEqual(['Tweet', 'Mail'])
    expect(container.querySelector('ol')?.start).toBe(3)
  })

  it.each([
    ['spaces', '  '],
    ['a tab', '\t'],
  ])('nests a list indented with %s', (_name, indent) => {
    const { container } = draw(`- Tweet\n${indent}1. Reply\n${indent}2. Pin\n- Mail`)
    expect([...container.querySelectorAll('ul > li')].map(li => li.firstElementChild?.textContent)).toEqual([
      'Tweet',
      'Mail',
    ])
    expect([...container.querySelectorAll('ul > li:first-child > ol > li')].map(li => li.textContent)).toEqual([
      'Reply',
      'Pin',
    ])
  })

  it('draws emoji with Twemoji wherever they are, and leaves them in a copy of the text', () => {
    const rocket = String.fromCodePoint(0x1f680)
    const { container } = draw(
      `Up ${rocket} **now ${rocket}** [go ${rocket}](https://example.com) \`v2 ${rocket}\`\n\`\`\`\n${rocket}\n\`\`\``,
    )
    const images = [...container.querySelectorAll('img')]
    expect(images.map(img => img.parentElement?.localName)).toEqual(['p', 'strong', 'a', 'code', 'pre'])
    for (const img of images) {
      expect(img.getAttribute('src')).toBe('/twemoji/1f680.svg')
      expect(img.alt).toBe(rocket)
    }
    expect(container.textContent).not.toContain(rocket)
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

describe('TitleText', () => {
  // One of our words is a name here, and an emoji is a picture.
  it("keeps a page translator off new content's name, and off nothing else", () => {
    const { container } = render(<TitleText note={contentNote(`New ${String.fromCodePoint(0x1f384)}`, 1200)} />)
    expect(container.textContent).toBe('New content “New ”')
    const [name, ...others] = container.querySelectorAll('[translate="no"]')
    expect([name?.textContent, others]).toEqual(['“New ”', []])
    expect(name.querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f384.svg')
  })

  it('marks an id, not the same letters in a word of ours', () => {
    const { container } = render(<TitleText note={contentNote('', 1200, [], { details: { contentId: 'en' } })} />)
    const name = container.querySelector('[translate="no"]')
    expect([name?.previousSibling?.textContent, name?.textContent]).toEqual(['New content ', 'en'])
  })

  it('leaves all of a title without a name to it', () => {
    const contentId = 'c0a8f3d2-5b0a-4c38-9d52-104477310926'
    const { container } = render(<TitleText note={contentNote('', 1200, [], { details: { contentId } })} />)
    expect([container.textContent, container.querySelector('[translate]')]).toEqual(['New content', null])
  })
})
