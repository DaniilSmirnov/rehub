import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
    testDir: '.',
    testMatch: '*.spec.ts',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    forbidOnly: !!process.env.CI,
    timeout: 120_000,
    expect: { timeout: 30_000 },
    outputDir: '../test-results/ios',
    reporter: [['list'], ['html', { outputFolder: '../playwright-report/ios', open: 'never' }]],
    use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        baseURL: process.env.IOS_E2E_BASE_URL || 'http://localhost:17100',
        locale: 'en-US',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'retain-on-failure'
    }
})
