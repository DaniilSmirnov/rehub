# iOS simulator E2E (macOS)

These tests exercise ReHub in desktop Chrome with a real iOS Simulator and
WebDriverAgent: device registration, live JPEG streaming and canvas rendering,
Home input (verified against the simulator's active app), release and reacquisition.
No device or stream mocks are used.

## Prerequisites

- Xcode selected with `xcode-select`, an installed iOS Simulator runtime.
- MongoDB Community `mongod` on PATH (or `IOS_E2E_MONGOD=/absolute/path/to/mongod`).
- Facebook `idb` and `idb_companion` on PATH, required by the existing iOS worker.
- Node dependencies installed in the repository root, `ui`, and `test/e2e`.
- Google Chrome and Playwright video dependencies (`cd test/e2e && npx playwright install`).

From the repository root:

```sh
npm --prefix test/e2e ci
npm run test:e2e:ios
```

The runner uses `wda.xcconfig` to build WDA with an iOS 15 minimum deployment
target (needed by Xcode 27), builds the backend/UI, creates a dedicated simulator, boots it, starts
an isolated MongoDB replica set on `127.0.0.1:27028`, ReHub without the Android
provider on `http://localhost:17100`, and one iOS worker. The tests run sequentially.
It stops its process groups and deletes its simulator and temporary database on
completion or interruption.
Existing simulators and databases are not reused. Stand logs remain in
`test/e2e/test-results/ios-stand`. Test failures retain screenshots, video and traces under
`test/e2e/test-results/ios`. The HTML report is in `test/e2e/playwright-report/ios`.

Ports 17100–17120 (ReHub services), 17150/17160 (ZeroMQ), 17409 (screen),
18100 (WDA), 18200 (WDA proxy), 19100 (MJPEG), and 27028 (MongoDB) must be free.
The runner checks the service ports before starting.

Options:

```sh
IOS_E2E_RUNTIME=com.apple.CoreSimulator.SimRuntime.iOS-27-2 \
IOS_E2E_DEVICE_TYPE=com.apple.CoreSimulator.SimDeviceType.iPhone-17 \
IOS_E2E_MONGOD=/path/to/mongod npm run test:e2e:ios
npm run test:e2e:ios -- --headed
```

By default the latest available iOS runtime and iPhone 17 are selected.
To test an already running **test** stand with a registered simulator:

```sh
IOS_E2E_UDID=<simulator-udid> \
IOS_E2E_BASE_URL=http://localhost:17100 \
IOS_E2E_WDA_URL=http://127.0.0.1:18100 \
node test/e2e/node_modules/@playwright/test/cli.js test \
  --config test/e2e/ios/playwright.config.ts
```

The stand must use mock authentication and have `ios-e2e@example.com` configured
as its admin. The tests acquire/release only the selected simulator. They do not
run the Android suite's global device/token deletion helpers. The default Android
Playwright configuration excludes this directory.

For a local rerun after building the current sources, `IOS_E2E_SKIP_BUILD=1` skips
the backend/assets/UI build steps. Leave it unset for normal validation.
