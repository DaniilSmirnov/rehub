# Tests

rehub has unit tests, API tests and end-to-end tests.

## Unit tests

| What | Command |
| --- | --- |
| Backend (`lib`, `test/unit`) | `npm run test:unit` from the root (vitest) |
| Type check and lint of the backend | `npm run typecheck`, `npm run lint` |
| UI (`ui/src`) | `npm run test:unit` and `npm run lint:check` in `ui/` |
| Go agent (`go/`) | `go test ./...` in `go/` |
| API clients (`clients/`) | see [clients/README.md](../clients/README.md#building-locally) |

`ui/src/locales.test.ts` fails when a translation key used in the code is missing from any of
the locales in `ui/public/locales`, so add new keys to all of them.

## API Tests

TypeScript suites in test/api, run by Playwright Test (no browser). The client is generated from
`lib/units/api/swagger/api_v1.yaml`, so a call the spec does not describe does not compile.

### Run in docker
Just run
`docker compose -f docker-compose-api-tests.yaml --env-file scripts/variables.env up --build --exit-code-from devicehub-api-tests --abort-on-container-exit devicehub-api-tests --remove-orphans` and check devicehub-api-tests output

The stack starts `stf local --allow-fake-devices`, five database-only fake devices (`stf generate-fake-device`)
and two `stf fake-device` units (`fake-live`, `fake-silent`): devices that answer booking, remote connect,
install, screen recording and diagnostics without any hardware.

### Local run
- You need a running rehub started with `--allow-fake-devices`, the five fake devices
  (`stf generate-fake-device fake-device-type --number 5`) and, for the live device suites,
  `stf fake-device --connect-processor tcp://127.0.0.1:7160 --serial fake-live --provider-control` and
  `stf fake-device --connect-processor tcp://127.0.0.1:7160 --serial fake-silent --silent --silent-allowed-email <admin email> --connect-port 7398`
  (same `ZMQ_SECRET` as the instance)
- Open test/api directory and run `npm ci`
- Run `npx playwright test`; `API_BASE_URL` is the root address of the instance (default `http://localhost:7100`),
  `STF_ADMIN_EMAIL`/`STF_ADMIN_NAME` the admin the mock auth unit signs in
- After a change of the spec run `npm run generate` (or `npm run build:swagger:tests` from the root) and commit test/api/generated

### Coverage
The coverage reporter checks that every operation of the spec was called and answered every documented
response code (a `default` response counts as seen by any undocumented code). It prints what is missing and writes
test/api/coverage/report.json; with `API_COVERAGE_STRICT=1` (the docker stack sets it) an incomplete coverage fails the run.


## E2E Tests

### Run in docker
Just run
`docker compose -f docker-compose-e2e-tests.yaml up --build --remove-orphans --exit-code-from devicehub-e2e-tests --abort-on-container-exit devicehub-e2e-tests` and check devicehub-e2e-tests output

### Local run
- You need a running rehub instance
- Also you need running emulator/simulator or connected physical device
- Open test/e2e directory and run `npm ci`
- Then you can run tests by command `npx playwright test`
