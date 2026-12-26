import { es as calendar } from 'react-day-picker/locale/es'
import { config } from 'zod'
import zodWords from 'zod/v4/locales/es.js'
import type { LanguagePack } from '@/lib/languages'
import { messages } from './es.po'

export const pack: LanguagePack = {
  messages,
  calendar,
  forms: () => config(zodWords()),
  emoji: () => Promise.all([import('emojibase-data/es/data.json'), import('emojibase-data/es/messages.json')]),
}
