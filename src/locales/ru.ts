import { ru as calendar } from 'react-day-picker/locale/ru'
import { config } from 'zod'
import zodWords from 'zod/v4/locales/ru.js'
import type { LanguagePack } from '@/lib/languages'
import { messages } from './ru.po'

export const pack: LanguagePack = {
  messages,
  calendar,
  forms: () => config(zodWords()),
  emoji: () => Promise.all([import('emojibase-data/ru/data.json'), import('emojibase-data/ru/messages.json')]),
}
