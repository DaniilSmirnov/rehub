# API rehub для автотестов

В rehub есть API для автотестов: прогон захватывает устройства, работает с ними и освобождает их
в конце. Для Appium-тестов есть ещё [Appium hub](../APPIUM_HUB.md), он сам захватывает и
освобождает устройства.

## Авторизация

Каждому запросу нужен токен доступа. Создайте его в интерфейсе в разделе **Настройки → Ключи**.
Для прогонов хватает права **Только устройства**, с правом **Только чтение** захватить
устройства нельзя. Токен передаётся в заголовке `Authorization`:

```bash
curl -H "Authorization: Bearer $REHUB_TOKEN" "https://rehub.example.com/api/v1/user"
```

## 1. Захват устройств

`GET /api/v1/autotests` создаёт группу для прогона и кладёт в неё свободные устройства.

**Параметры:**
- `amount`: сколько устройств нужно (обязательный)
- `timeout`: сколько живёт группа, в секундах (обязательный, не больше 3 часов)
- `run`: имя прогона (обязательный), его видно в интерфейсе и в журнале аудита
- `need_amount`: `true`, чтобы получить ошибку, если свободно меньше `amount` устройств
- `runUrl`: ссылка на CI-джобу, её видно рядом с прогоном
- `wait`: если свободных устройств не хватает, ждать до стольких секунд (не больше 3600), а не
  сразу получать `409`. Ожидающие прогоны обслуживаются по очереди; прогон, под фильтры которого
  нет свободных устройств, не задерживает следующие. Кто ждёт, показывает
  `GET /api/v1/autotests/queue`. Соединение висит открытым, пока прогон ждёт, поэтому таймаут
  HTTP-клиента должен быть больше `wait`.

**Фильтры устройств:**
- `abi`: архитектура процессора
- `model`: модель
- `type`: `android` или `ios`
- `sdk`: уровень Android SDK
- `version`: версия ОС

```bash
curl -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?amount=2&timeout=600&run=nightly-123&need_amount=true&type=android&wait=300"
```

В ответе приходит группа:

- `success`, `description`: результат запроса
- `group.id`: группа прогона, она нужна, чтобы освободить устройства
- `group.devices`: захваченные устройства

У Android-устройства `remoteConnectUrl` это адрес для `adb connect`, у iOS это URL
WebDriverAgent для Appium.

## 2. Освобождение устройств

`DELETE /api/v1/autotests?group=<id группы>` освобождает устройства в конце прогона. Если прогон
упал, группа всё равно закончится через `timeout`.

```bash
curl -X DELETE -H "Authorization: Bearer $REHUB_TOKEN" \
  "https://rehub.example.com/api/v1/autotests?group=$GROUP_ID"
```

## Пример на Python

```python
import requests

BASE = "https://rehub.example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {token}"

run = session.get(f"{BASE}/autotests", params={
    "amount": 2, "timeout": 600, "run": "nightly-123",
    "need_amount": "true", "abi": "arm64-v8a", "wait": 300,
}, timeout=330).json()
group_id = run["group"]["id"]
try:
    for device in run["group"]["devices"]:
        print(device["serial"], device["remoteConnectUrl"])
        # adb connect <remoteConnectUrl>, запуск тестов ...
finally:
    session.delete(f"{BASE}/autotests", params={"group": group_id})
```

## Готовые клиенты

С каждым релизом rehub публикует клиенты для Python и TypeScript, сгенерированные из спецификации
([как их установить](../../clients/README.md), на английском):

```python
from rehub_client import AuthenticatedClient
from rehub_client.api.autotests import capture_devices, free_devices

client = AuthenticatedClient(base_url="https://rehub.example.com/api/v1", token=token)
with client:
    run = capture_devices.sync(client=client, amount=2, timeout=600, run="nightly-123", wait=300)
    try:
        for device in run.group.devices:
            print(device.serial, device.remote_connect_url)
    finally:
        free_devices.sync(client=client, group=run.group.id)
```

```ts
import {createRehubClient} from '@daniilsmirnov/rehub-client'

const rehub = createRehubClient({url: 'https://rehub.example.com', token})
const {data: run} = await rehub.GET('/autotests', {params: {query: {amount: 2, timeout: 600, run: 'nightly-123'}}})
```

Для других языков клиент делает любой OpenAPI-генератор из спецификации: она отдаётся по
`/api/v1/swagger.json` и лежит в репозитории в `lib/units/api/swagger/api_v1.yaml`:

```bash
npx @openapitools/openapi-generator-cli generate \
  -i https://rehub.example.com/api/v1/swagger.json -g java -o ./rehub-client
```

Полный список эндпоинтов в [API.md](../API.md).

## Ограничения

API автотестов работает поверх обычных групп устройств. Обычный пользователь захватывает не
больше 2 устройств за прогон, у администраторов такого ограничения нет.
