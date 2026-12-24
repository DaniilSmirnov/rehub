# Emulated environment (Android)

On a device you are using, **Advanced → Environment** changes:

| What | How | Needs |
|---|---|---|
| Time zone | `settings put global auto_time_zone 0` + `cmd alarm set-timezone <id>` (`service call alarm 3` before Android 11). "Automatic" turns the network time zone back on | any |
| Theme (light, dark, automatic) | `cmd uimode night yes/no/auto` | Android 10+ |
| Location | test providers `gps` and `network` via `cmd location providers` with the `mock_location` app-op granted to the shell | Android 12+ |
| Language of one app | `cmd locale set-app-locales <package> --locales <tags>` (per-app language); empty tags reset it | Android 13+ |

Every change is undone when the device is released: the time zone and theme go back to what the
device had before the session, the test location providers are removed and the app languages
reset.

Limits:
- Apps that read the location only from the fused provider of Google Play services may not see the
  test location.
- The system language is not changed: that needs root or a helper app on most Android versions.
- Network throttling is not part of this; it needs traffic shaping on the provider host.

From the websocket API: `device.environment(serial, responseChannel, {timezone?, nightMode?,
latitude?, longitude?, clearLocation?, appLocalePackage?, appLocales?})`. Every value is checked on
the device unit before anything runs; a bad one fails the whole request without changing anything.
