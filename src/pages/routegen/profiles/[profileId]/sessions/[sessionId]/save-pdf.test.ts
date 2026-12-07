import { expect, it } from 'vitest'
import { savedOnText } from './save-pdf'

it('dates a saved PDF to the minute, with its zone', () => {
  const at = new Date('2026-12-07T11:10:00Z')
  expect(savedOnText(at, 'Asia/Kolkata')).toBe('Saved from Pug on Dec 7, 2026, 16:40 GMT+5:30')
  expect(savedOnText(at, 'America/New_York')).toBe('Saved from Pug on Dec 7, 2026, 06:10 GMT-5')
})
