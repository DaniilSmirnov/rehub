# @daniilsmirnov/rehub-client (TypeScript)

Typed client for the [rehub](https://github.com/DaniilSmirnov/rehub) REST API (`/api/v1`). The
types are generated from the OpenAPI spec with
[openapi-typescript](https://openapi-ts.dev), and the calls go through
[openapi-fetch](https://openapi-ts.dev/openapi-fetch/): paths, query parameters, bodies and
answers are all checked by the compiler. It works in Node 18+ and in browsers.

How to install it from GitHub Packages or npmjs.org: [clients/README.md](../README.md).

```ts
import {createRehubClient, type Schema} from '@daniilsmirnov/rehub-client'

const rehub = createRehubClient({url: 'https://rehub.example.com', token: process.env.REHUB_TOKEN})

const {data: run, error} = await rehub.GET('/autotests', {
    params: {query: {amount: 2, timeout: 600, run: 'nightly-123', need_amount: true, wait: 300}},
})
if (error || !run?.group?.id) {
    throw new Error(`No devices: ${JSON.stringify(error)}`)
}
try {
    const devices: Schema<'Device'>[] = run.group.devices ?? []
    for (const device of devices) {
        console.log(device.serial, device.remoteConnectUrl)
    }
}
finally {
    await rehub.DELETE('/autotests', {params: {query: {group: run.group.id}}})
}
```

- `url` is the root address of the instance; `/api/v1` is added.
- `token` is an access token from **Settings → Keys**, sent as `Authorization: Bearer <token>`.
- Every other option of openapi-fetch's `createClient` (`fetch`, `headers`, ...) is passed on, and
  `rehub.use()` adds middleware.
- `paths`, `operations`, `components` and `Schema<'Name'>` give the raw types of the spec.
