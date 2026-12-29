# Устройства rehub для Appium-тестов

> Проще всего использовать [Appium hub](../APPIUM_HUB.md): Appium-клиент подключается к нему, а он
> сам захватывает, подключает и освобождает устройства. Здесь описано, как сделать то же самое
> вручную, например со своим Appium Grid.

[API автотестов](HowToUseForAutotests.ru.md) захватывает Android и iOS одинаково. Разница в
`remoteConnectUrl`: у Android это адрес для `adb connect`, у iOS это URL WebDriverAgent.

```mermaid
sequenceDiagram
    participant CI as CI-пайплайн
    participant RH as rehub API
    participant AG as Appium / Grid
    participant D as Устройство

    CI->>RH: GET /api/v1/autotests
    RH-->>CI: группа и remoteConnectUrl каждого устройства
    alt Android
        CI->>AG: adb connect remoteConnectUrl, udid = remoteConnectUrl
    else iOS
        CI->>AG: webDriverAgentUrl = remoteConnectUrl
    end
    AG->>D: прогон тестов
    AG-->>CI: результаты
    CI->>RH: DELETE /api/v1/autotests?group=ID
```

## 1. Захват устройств

```bash
# Android
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=2&timeout=600&run=android-run&need_amount=true&abi=arm64-v8a&type=android"

# iOS
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=1&timeout=600&run=ios-run&need_amount=true&type=ios"
```

Параметры (`amount`, `timeout`, `run`, `need_amount`, `wait` и фильтры `abi`, `type`, `model`,
`sdk`, `version`) описаны в [HowToUseForAutotests.ru.md](HowToUseForAutotests.ru.md).

## 2. Подключение Appium

**Android.** Выполните `adb connect <remoteConnectUrl>` на том ADB-сервере, которым пользуется
Appium, и передайте тот же адрес в `appium:udid`. Устройство принимает подключение только с
ADB-ключей того, кто его держит: добавьте публичный ключ этого ADB-сервера
(`~/.android/adbkey.pub`) в аккаунт rehub, чей токен используется, в разделе
**Настройки → Ключи → ADB Ключи**.

**iOS.** Передайте `remoteConnectUrl` в `appium:webDriverAgentUrl` (драйвер XCUITest). WDA-прокси
rehub отвечает только на запросы с заголовком `Authorization: Bearer <JWT>` того, кто держит
устройство, поэтому поставьте перед Appium шлюз, который добавляет заголовок, или используйте
Appium hub, он делает это сам.

## 3. Освобождение устройств

```bash
curl -X DELETE -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?group=$GROUP_ID"
```

Если прогон упал, группа всё равно закончится через `timeout`.

## Пример на Python (Android)

```python
import subprocess
import requests
from appium import webdriver
from appium.options.android import UiAutomator2Options

BASE = "https://rehub.example.com/api/v1"
api = requests.Session()
api.headers["Authorization"] = f"Bearer {token}"

run = api.get(f"{BASE}/autotests", params={
    "amount": 1, "timeout": 600, "run": "android-run", "type": "android", "wait": 300,
}, timeout=330).json()
group_id = run["group"]["id"]
try:
    address = run["group"]["devices"][0]["remoteConnectUrl"]
    subprocess.run(["adb", "connect", address], check=True)

    options = UiAutomator2Options()
    options.udid = address
    driver = webdriver.Remote("http://appium-grid:4444", options=options)
    try:
        driver.find_element("id", "com.example:id/login").click()
    finally:
        driver.quit()
finally:
    api.delete(f"{BASE}/autotests", params={"group": group_id})
```

## Замечания

- Обычный пользователь захватывает не больше 2 устройств за прогон.
- Токену нужно право **Только устройства** или **Полный доступ**.
