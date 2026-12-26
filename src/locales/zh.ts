import { zhCN as calendar } from 'react-day-picker/locale/zh-CN'
import { config } from 'zod'
import zodWords from 'zod/v4/locales/zh-CN.js'
import type { LanguagePack } from '@/lib/languages'
import { messages } from './zh.po'

export const pack: LanguagePack = {
  messages,
  calendar,
  forms: () => config(zodWords()),
  emoji: () => Promise.all([import('emojibase-data/zh/data.json'), import('emojibase-data/zh/messages.json')]),
}
