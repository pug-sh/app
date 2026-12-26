import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { knownPropertyValues } from '@/lib/property-values'
import { COMPOSING } from '@/test/composing'
import { BetweenValueEditor, MultiValueEditor, SingleValueEditor } from './value-editors'

const optionTexts = (container: HTMLElement = document.body) =>
  within(container)
    .queryAllByRole('option')
    .map(option => option.textContent)

const multi = (props: Partial<React.ComponentProps<typeof MultiValueEditor>> = {}) => {
  const handlers = { onAdd: vi.fn(), onRemove: vi.fn(), onToggle: vi.fn() }
  render(
    <MultiValueEditor
      property="$country"
      values={[]}
      suggestions={['US', 'IN']}
      loaded
      error={false}
      {...handlers}
      {...props}
    />,
  )
  return handlers
}

const Single = ({
  property = '$country',
  initial = '',
  onChange,
}: {
  property?: string
  initial?: string
  onChange: (value: string) => void
}) => {
  const [value, setValue] = useState(initial)
  return (
    <SingleValueEditor
      property={property}
      value={value}
      onChange={next => {
        setValue(next)
        onChange(next)
      }}
      onCommit={() => {}}
      suggestions={['IN']}
      loaded
      error={false}
    />
  )
}

const singleInput = () => screen.getByPlaceholderText<HTMLInputElement>('Type a value...')

describe('MultiValueEditor on $country', () => {
  it('lists countries seen recently by name, then every other country', () => {
    multi()
    const seen = screen.getByText('Seen recently').parentElement as HTMLElement
    expect(optionTexts(seen)).toEqual(['IndiaIN', 'United StatesUS'])
    expect(optionTexts()).toContain('GermanyDE')
    expect(optionTexts()).toHaveLength(knownPropertyValues('$country').length)
  })

  it('still lists every country when the seen values fail to load, and says they did', () => {
    multi({ suggestions: [], error: true })
    expect(screen.getByText('Failed to load recent values')).toBeTruthy()
    expect(optionTexts()).toHaveLength(knownPropertyValues('$country').length)
  })

  it('toggles the code of the country picked', () => {
    const { onToggle } = multi()
    fireEvent.click(screen.getByText('India'))
    expect(onToggle).toHaveBeenCalledWith('IN')
  })

  it('finds a country searched without its accents', () => {
    multi()
    fireEvent.change(screen.getByPlaceholderText('Search values...'), { target: { value: 'curacao' } })
    expect(optionTexts()[0]).toBe('CuraçaoCW')
  })

  it('adds typed names as codes', () => {
    const { onAdd } = multi()
    const input = screen.getByPlaceholderText('Type value, Enter/comma to add')
    fireEvent.change(input, { target: { value: 'germany, uk, Atlantis' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledWith(['DE', 'GB', 'Atlantis'])
  })

  it.each(['germany，uk', 'germany、uk'])('takes %s apart at its Chinese commas', typed => {
    const { onAdd } = multi()
    const input = screen.getByPlaceholderText('Type value, Enter/comma to add')
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledWith(['DE', 'GB'])
  })

  it('adds names from the Add button too, skipping empty entries', () => {
    const { onAdd } = multi()
    fireEvent.change(screen.getByPlaceholderText('Type value, Enter/comma to add'), {
      target: { value: 'germany, , uk,' },
    })
    fireEvent.click(screen.getByText('Add'))
    expect(onAdd).toHaveBeenCalledWith(['DE', 'GB'])
  })

  it('shows selected codes by name', () => {
    multi({ values: ['DE'] })
    expect(screen.getByTitle('DE').textContent).toBe('Germany')
  })

  it('lists nothing until the seen values land, so the list never reshuffles', () => {
    multi({ loaded: false })
    expect(optionTexts()).toEqual([])
    expect(screen.getByText('Loading...')).toBeTruthy()
  })
})

describe('MultiValueEditor on an unlabelled property', () => {
  it('keeps raw values in the order they came, ungrouped, and adds typed text as is', () => {
    const { onAdd } = multi({ property: '$browser', suggestions: ['Firefox', 'Chrome'] })
    expect(screen.queryByText('Seen recently')).toBeNull()
    expect(optionTexts()).toEqual(['Firefox', 'Chrome'])

    const input = screen.getByPlaceholderText('Type value, Enter/comma to add')
    fireEvent.change(input, { target: { value: 'chrome' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledWith(['chrome'])
  })
})

it('keeps a Chinese comma in text of any kind, such as a page title', () => {
  const { onAdd } = multi({ property: '$title', suggestions: [] })
  const input = screen.getByPlaceholderText('Type value, Enter/comma to add')
  fireEvent.change(input, { target: { value: '你好，世界' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onAdd).toHaveBeenCalledWith(['你好，世界'])
})

describe('MultiValueEditor at the limits of a filter', () => {
  const typed = () => screen.getByPlaceholderText<HTMLInputElement>('Type value, Enter/comma to add')
  const many = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`)
  const emoji = (n: number) => String.fromCodePoint(0x1f600).repeat(n)
  const enter = (text: string) => {
    fireEvent.change(typed(), { target: { value: text } })
    fireEvent.keyDown(typed(), { key: 'Enter' })
  }

  it('refuses a paste that takes a filter past its most values, and keeps the text', () => {
    const { onAdd } = multi({ property: '$browser', values: many(999) })
    enter('a, b')
    expect(onAdd).not.toHaveBeenCalled()
    expect(typed().value).toBe('a, b')
    expect(screen.getByText('A filter can have at most 1,000 values')).toBeTruthy()
  })

  it('takes a paste that stays within the limit once repeats are dropped', () => {
    const { onAdd } = multi({ property: '$browser', values: many(1000) })
    enter('v1, v2')
    expect(onAdd).toHaveBeenCalledWith(['v1', 'v2'])
    expect(screen.queryByText('A filter can have at most 1,000 values')).toBeNull()
  })

  it('refuses a value over the most characters, and keeps the text', () => {
    const { onAdd } = multi({ property: '$browser' })
    enter(`short, ${emoji(1025)}`)
    expect(onAdd).not.toHaveBeenCalled()
    expect(typed().value).toBe(`short, ${emoji(1025)}`)
    expect(screen.getByText('A value can be at most 1,024 characters')).toBeTruthy()
  })

  it('counts characters as the server does, not the units they are stored in', () => {
    const { onAdd } = multi({ property: '$browser' })
    enter(emoji(1024))
    expect(onAdd).toHaveBeenCalledWith([emoji(1024)])
  })

  it('refuses a suggestion picked past the most values, and still lets a picked one go', () => {
    const { onToggle } = multi({ property: '$browser', values: many(1000), suggestions: ['Firefox', 'v3'] })
    fireEvent.click(screen.getByRole('option', { name: 'Firefox' }))
    expect(onToggle).not.toHaveBeenCalled()
    expect(screen.getByText('A filter can have at most 1,000 values')).toBeTruthy()

    fireEvent.click(screen.getByRole('option', { name: 'v3' }))
    expect(onToggle).toHaveBeenCalledWith('v3')
  })
})

describe('MultiValueEditor with more values than its list shows', () => {
  const typed = () => screen.getByPlaceholderText<HTMLInputElement>('Type value, Enter/comma to add')
  const List = ({ initial }: { initial: string[] }) => {
    const [values, setValues] = useState(initial)
    return (
      <MultiValueEditor
        property="$browser"
        values={values}
        onAdd={added => setValues(current => [...current, ...added])}
        onRemove={value => setValues(current => current.filter(v => v !== value))}
        onToggle={() => {}}
        suggestions={[]}
        loaded
        error={false}
      />
    )
  }

  // happy-dom lays nothing out, so the list reports a height and its scroll is read back as set.
  it('keeps its newest values beside the input, and stays put when one is taken off', () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(400)
    render(<List initial={['a', 'b', 'c']} />)
    const list = screen.getByTitle('a').closest('div')
    if (!list) throw new Error('no value list')
    expect(list.scrollTop).toBe(400)

    list.scrollTop = 0
    fireEvent.change(typed(), { target: { value: 'd' } })
    fireEvent.keyDown(typed(), { key: 'Enter' })
    expect(screen.getByTitle('d')).toBeTruthy()
    expect(list.scrollTop).toBe(400)

    list.scrollTop = 120
    const remove = screen.getByTitle('a').parentElement?.querySelector('button')
    if (!remove) throw new Error('no remove button')
    fireEvent.click(remove)
    expect(screen.queryByTitle('a')).toBeNull()
    expect(list.scrollTop).toBe(120)
  })
})

// An input method takes the Enter that picks a word.
describe.each(COMPOSING)('Enter while %s', (_, composing) => {
  it('commits no value, and the next one does', () => {
    const onCommit = vi.fn()
    const nothing = { onChange: () => {}, suggestions: [], loaded: true, error: false }
    render(<SingleValueEditor property="text" value="予約" onCommit={onCommit} {...nothing} />)

    fireEvent.keyDown(singleInput(), { key: 'Enter', ...composing })
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.keyDown(singleInput(), { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledOnce()
  })

  it('adds none of several values, and the next one does', () => {
    const { onAdd } = multi({ property: 'text', suggestions: [] })
    const input = screen.getByPlaceholderText('Type value, Enter/comma to add')
    fireEvent.change(input, { target: { value: '予約' } })

    fireEvent.keyDown(input, { key: 'Enter', ...composing })
    expect(onAdd).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onAdd).toHaveBeenCalledExactlyOnceWith(['予約'])
  })

  const range = (onCommit = () => {}) => {
    render(<BetweenValueEditor min="1" max="5" onMinChange={() => {}} onMaxChange={() => {}} onCommit={onCommit} />)
    return { min: screen.getByPlaceholderText('Min'), max: screen.getByPlaceholderText('Max') }
  }

  it('stays in Min, and the next one goes on to Max', () => {
    const { min, max } = range()

    fireEvent.keyDown(min, { key: 'Enter', ...composing })
    expect(document.activeElement).toBe(min)

    fireEvent.keyDown(min, { key: 'Enter' })
    expect(document.activeElement).toBe(max)
  })

  it('commits no range from Max, and the next one does', () => {
    const onCommit = vi.fn()
    const { max } = range(onCommit)

    fireEvent.keyDown(max, { key: 'Enter', ...composing })
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.keyDown(max, { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledOnce()
  })
})

describe('SingleValueEditor on $country', () => {
  it('shows a picked country by name and stores its code', () => {
    const onChange = vi.fn()
    render(<Single onChange={onChange} />)
    fireEvent.click(screen.getByText('India'))
    expect(onChange).toHaveBeenLastCalledWith('IN')
    expect(singleInput().value).toBe('India')
  })

  it('stores the code typed text resolves to, but keeps showing the text', () => {
    const onChange = vi.fn()
    render(<Single onChange={onChange} />)
    fireEvent.change(singleInput(), { target: { value: 'japan' } })
    expect(onChange).toHaveBeenLastCalledWith('JP')
    expect(singleInput().value).toBe('japan')

    fireEvent.change(singleInput(), { target: { value: 'jap' } })
    expect(onChange).toHaveBeenLastCalledWith('jap')
    expect(singleInput().value).toBe('jap')
  })

  it('opens on a stored code by name', () => {
    render(<Single initial="DE" onChange={vi.fn()} />)
    expect(singleInput().value).toBe('Germany')
  })
})

describe('SingleValueEditor on $locale', () => {
  // A language name can't be typed back into its tag, so editing one would store the name.
  it('opens on the tag, not its name', () => {
    const onChange = vi.fn()
    render(<Single property="$locale" initial="en-US" onChange={onChange} />)
    expect(singleInput().value).toBe('en-US')
    fireEvent.change(singleInput(), { target: { value: 'en-GB' } })
    expect(onChange).toHaveBeenLastCalledWith('en-GB')
  })
})
