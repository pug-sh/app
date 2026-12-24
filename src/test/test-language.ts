import { compileMessage } from '@lingui/message-utils/compileMessage'
import { onTestFinished } from 'vitest'
import { i18n } from '@/lib/language'

/** `Save` as the test language writes it: `Ｓａｖｅ`. */
export const wide = (text: string) =>
  text.replace(/[a-z]/gi, letter => String.fromCharCode(letter.charCodeAt(0) + 0xfee0))

/** Writes every marked text in wide letters until the test ends. */
export const speakTestLanguage = () => {
  i18n.setMessagesCompiler(message => compileMessage(message, wide))
  onTestFinished(() => void i18n.setMessagesCompiler(compileMessage))
}

const TEXT_ATTRIBUTES = ['alt', 'aria-label', 'placeholder', 'title']

const textsIn = (node: Node): string[] => {
  if (node instanceof Text) return [node.data]
  if (!(node instanceof Element) || node.getAttribute('translate') === 'no') return []
  return [...TEXT_ATTRIBUTES.map(name => node.getAttribute(name) ?? ''), ...[...node.childNodes].flatMap(textsIn)]
}

/** What the page still says in plain letters, once each: text nobody marked. Customer data carries `translate="no"`. */
export const unmarkedTexts = () => {
  const plain = textsIn(document.body).flatMap(text => text.split(/[Ａ-ｚ]+/))
  return [...new Set(plain.map(text => text.trim()).filter(text => /[a-z]/i.test(text)))]
}
