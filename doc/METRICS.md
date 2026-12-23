# Metrics

rehub exposes counters for the whole farm at `GET /api/v1/metrics`, in the
[Prometheus text exposition format](https://prometheus.io/docs/instrumenting/exposition_formats/).

The operation is reserved to administrators: it is tagged `admin` in the API specification and the
controller checks the caller's privilege too, for access tokens and browser sessions alike. The
counters cover every device, user and group, which a plain user may not see.

Values are computed when the endpoint is scraped, not on a timer.

## Exposed metrics

| Metric | Labels | Description |
| ------ | ------ | ----------- |
| `rehub_devices_total` | | Devices known, present or not |
| `rehub_devices_by_state` | `state` | Devices per aggregate state (see below) |
| `rehub_devices_available` | | Devices in the `available` state |
| `rehub_devices_busy` | | Devices in the `busy` state |
| `rehub_providers_total` | | Distinct providers serving at least one present device |
| `rehub_users_total` | | Users known |
| `rehub_users_by_privilege` | `privilege` | Users per privilege (`root`, `admin`, `user`) |
| `rehub_groups_total` | | Groups known |
| `rehub_groups_active` | | Groups currently active |
| `rehub_groups_by_state` | `state` | Groups per state (`pending`, `ready`, `waiting`) |
| `rehub_groups_by_class` | `class` | Groups per class (`once`, `bookable`, `standard`, `hourly`, ...) |

All metrics are gauges and carry the `app="rehub"` label. The API process's standard `process_*` and
`nodejs_*` metrics are exposed as well.

Device states follow the device list:

| State | Meaning |
| ----- | ------- |
| `absent` | Not plugged into any provider |
| `offline` | Present, but adb reports it offline |
| `unauthorized` | Present, but adb is not authorized on it |
| `preparing` | Online but not ready yet |
| `unhealthy` | Reported unhealthy by its provider |
| `available` | Ready and owned by nobody (a free iPhone counts here too) |
| `busy` | Ready and owned by a user |
| `present` | Present and still connecting or authorizing |

The device list's `using` and `automation` states are left out: they only make sense for a given
user session. Every label value is known in advance, so a counter that drops to zero is exported as
zero, and an unexpected value in the database cannot create new time series.

## Scraping

Create an access token while logged in as an administrator (*Settings* > *Keys* > *Access Tokens*)
and give it to Prometheus:

```yaml
scrape_configs:
  - job_name: rehub
    metrics_path: /api/v1/metrics
    scheme: https
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/rehub-token
    static_configs:
      - targets: ['rehub.example.org']
```

## Sentry (optional)

Error reporting and tracing through Sentry are off unless `SENTRY_DSN` is set.

| Variable | Default | Meaning |
|---|---|---|
| `SENTRY_DSN` | unset | Enables Sentry in every unit |
| `SENTRY_ENVIRONMENT` | `unset` | Environment tag |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Share of requests traced |
| `SENTRY_ENHANCED_DB_REPORTING` | `false` | Adds MongoDB query documents to spans. They can contain tokens and personal data, so enable it only for debugging |

Database spans carry the model method name and the number of arguments, never the argument values.

## OpenTelemetry traces (optional)

Every unit can send traces over OTLP/HTTP to an OpenTelemetry Collector, Jaeger, Grafana Tempo,
Honeycomb or anything else that speaks OTLP. Off unless an endpoint is set.

| Variable | Default | Meaning |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | Base URL of the receiver, e.g. `http://otel-collector:4318`; traces go to `/v1/traces` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | unset | Full traces URL, instead of the base one |
| `OTEL_EXPORTER_OTLP_HEADERS` | unset | e.g. `x-honeycomb-team=...` |
| `OTEL_SERVICE_NAME` | `rehub-<unit>` | e.g. `rehub-api`, `rehub-processor` |
| `OTEL_TRACES_SAMPLER_ARG` | `1` | Share of traces kept (parent-based) |
| `OTEL_SDK_DISABLED` | `false` | `true` turns it off |

Spans: incoming and outgoing HTTP, Express routes and middleware, MongoDB operations (the shape of
each query, never its values).

With Sentry on as well, Sentry owns the tracer and the OTLP exporter is added to it: every span
goes to both, sampled by `SENTRY_TRACES_SAMPLE_RATE`.

Both are set up in `lib/util/instrument.mjs`, which `bin/stf.mjs` preloads with `node --import`.
