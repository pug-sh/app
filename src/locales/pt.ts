import { ptBR } from 'react-day-picker/locale/pt-BR'
import { config } from 'zod'
import zodWords from 'zod/v4/locales/pt-BR.js'
import type { LanguagePack } from '@/lib/languages'
import { messages } from './pt.po'

// The library spells Saturday `sab`.
const calendar: LanguagePack['calendar'] = {
  ...ptBR,
  localize: { ...ptBR.localize, day: (...given) => ptBR.localize.day(...given).replace(/^sab$/, 'sáb') },
}

export const pack: LanguagePack = {
  messages,
  calendar,
  forms: () => config(zodWords()),
  emoji: () => Promise.all([import('emojibase-data/pt/data.json'), import('emojibase-data/pt/messages.json')]),
}
