import { t } from '@lingui/core/macro'
import { z } from 'zod'

/** The short name that a browser saves a shared page's password under. */
export const savedPasswordName = (shareId: string) => shareId.slice(0, 8)

/**
 * A new password for a shared page. Counted as the server does: characters for the least, and bytes for the most, where
 * a Russian letter takes two and a Chinese one three.
 */
export const linkPassword = () =>
  z
    .string()
    .refine(password => [...password].length >= 6, t`Password must be at least 6 characters`)
    .refine(
      password => new TextEncoder().encode(password).length <= 72,
      t`This password is too long. Use a shorter one.`,
    )
