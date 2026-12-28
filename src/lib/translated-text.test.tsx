import { render } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { onPageTranslated, tolerateTranslatedText } from './translated-text'

const { insertBefore, removeChild } = Node.prototype
beforeAll(tolerateTranslatedText)
afterAll(() => Object.assign(Node.prototype, { insertBefore, removeChild }))

it('mounts a spinner beside a translated label', () => {
  const Label = ({ loading }: { loading: boolean }) => (
    <button type="button">
      {loading ? <svg className="animate-spin" /> : <span />}
      Continue with Google
    </button>
  )
  const { container, rerender } = render(<Label loading={false} />)
  translatePage(container)

  rerender(<Label loading />)

  expect(container.querySelector('button .animate-spin')).not.toBeNull()
})

it('removes text a translator has replaced', () => {
  const Note = ({ saved }: { saved: boolean }) => (
    <p>
      {saved && 'Saved'}
      <b>!</b>
    </p>
  )
  const { container, rerender } = render(<Note saved />)
  translatePage(container)

  rerender(<Note saved={false} />)

  expect(container.querySelector('b')).not.toBeNull()
})

it('leaves calls on real children alone', () => {
  const p = document.createElement('p')
  const b = p.appendChild(document.createElement('b'))
  const i = document.createElement('i')
  expect(p.insertBefore(i, b)).toBe(i)
  expect(p.insertBefore(document.createElement('u'), null)).toBe(p.lastChild)
  expect([...p.childNodes].map(node => node.nodeName)).toEqual(['I', 'B', 'U'])
  expect(p.removeChild(b)).toBe(b)
  expect(b.parentNode).toBeNull()
})

describe('onPageTranslated', () => {
  const watch = (lang = 'en') => {
    document.body.innerHTML = ''
    document.documentElement.lang = lang
    const tell = vi.fn()
    onPageTranslated(tell)
    return tell
  }

  it('tells the language the page is in now, once', async () => {
    const tell = watch()
    document.documentElement.lang = 'zh-CN'
    translatePage(document.body)
    await vi.waitFor(() => expect(tell).toHaveBeenCalledExactlyOnceWith('zh'))

    document.documentElement.lang = 'es'
    translatePage(document.body)
    await new Promise(resolve => setTimeout(resolve))
    expect(tell).toHaveBeenCalledOnce()
  })

  // The browser's own, but never the one the page was in.
  it.each([
    ['en', ['pt-BR', 'en'], 'pt'],
    ['en', ['en-US', 'pt-BR'], 'pt'],
    ['en', ['en-US', 'en'], 'unknown'],
    ['ru', ['uz-UZ', 'ru'], 'uz'],
    ['zh', ['zh-TW', 'zh'], 'zh-Hant'],
  ] as const)(
    'where the translator names none on a page in %s, and the browser speaks %s, tells %s',
    async (page, own, told) => {
      speak(page)
      vi.spyOn(navigator, 'languages', 'get').mockReturnValue(own)
      const tell = watch(page)
      translatePage(document.body)
      await vi.waitFor(() => expect(tell).toHaveBeenCalledExactlyOnceWith(told))
    },
  )

  it('hears of a word changed in place too', async () => {
    const tell = watch()
    document.documentElement.lang = 'es'
    const [word] = document.body.lastElementChild?.childNodes ?? []
    word.nodeValue = 'Resumen'
    await vi.waitFor(() => expect(tell).toHaveBeenCalledExactlyOnceWith('es'))
  })

  it('keeps its word from people and their screen readers', () => {
    watch()
    const word = document.body.lastElementChild
    expect(word?.textContent).toBe('Overview')
    expect(word?.getAttribute('aria-hidden')).toBe('true')
    expect(word?.className).toContain('[clip-path:inset(50%)]')
  })
})
