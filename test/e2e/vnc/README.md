# VNC full-stack browser tests

Run `docker compose -f docker-compose-vnc-e2e.yaml up --build --abort-on-container-exit --exit-code-from tests tests` from the repository root on Linux, then `docker compose -f docker-compose-vnc-e2e.yaml down --volumes --remove-orphans`.

The fixture speaks RFB over TCP; the DeviceHub services and browser UI are real. Tests use the isolated `vnc-e2e` device and `vnc_e2e` database, without an Android emulator. Do not point the suite at a shared installation.

See [the VNC guide](../../../doc/VNC_DEVICE.ru.md#браузерные-e2e) for local setup, coverage and limitations.
