import {defineConfig} from '@playwright/test'

// API suites: HTTP only, no browser. The stack (docker-compose-api-tests.yaml, or `stf local`)
// must already be running; API_BASE_URL points at it.
export default defineConfig({
    testDir: './tests',
    globalSetup: './helpers/global-setup.ts',
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    // The suites share one database and its five fake devices: one at a time
    workers: 1,
    fullyParallel: false,
    timeout: 60_000,
    expect: {timeout: 10_000},
    reporter: [['list'], ['./reporters/coverage.ts']],
})
