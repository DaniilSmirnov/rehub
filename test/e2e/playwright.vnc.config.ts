import {defineConfig, devices} from '@playwright/test'

// Dedicated stack; no Android emulator, shared auth setup or destructive
// removeAllDevices cleanup from the existing device E2E suite.
export default defineConfig({
    testDir: './vnc',
    testMatch: '**/*.spec.ts',
    fullyParallel: false,
    workers: 1,
    forbidOnly: !!process.env.CI,
    retries: 0,
    timeout: 60_000,
    expect: {timeout: 15_000},
    reporter: 'list',
    outputDir: './test-results/vnc',
    use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        baseURL: process.env.VNC_E2E_BASE_URL || 'http://127.0.0.1:7100',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure'
    }
})
