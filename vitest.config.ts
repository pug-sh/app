import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// Extends the app's vite config rather than restating it, so tests resolve '@/...' through the same
// alias the app builds with: a second copy would drift the day someone adds one.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'happy-dom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts', 'tools/lint/**/*.test.ts'],
      restoreMocks: true,
      env: {
        // transport throws at module scope without it, so CI (no .env) fails on the import alone.
        VITE_API_BASE_URL: 'http://vitest.invalid',
        // Tests run with every opt-in off and no air gap unless they stub otherwise, and a developer's .env can't change the result.
        VITE_AIR_GAP: '',
        VITE_THEME_REPOSITORY: '',
        VITE_CHANGELOG_ENABLED: '',
        // UTC on every computer, as on GitHub. TZ=Asia/Kolkata bun run test takes another zone.
        TZ: process.env.TZ ?? 'UTC',
      },
    },
  }),
)
