# Универсальные устройства VNC

`vnc-device` подключает VNC/RFB-сервер к DeviceHub. ОС и вид оборудования не имеют значения: это может быть рабочая станция, виртуальная машина, терминал или встроенное устройство с совместимым сервером.

## Запуск

Сервисы DeviceHub (processor, API, WebSocket, storage и UI) должны быть запущены. Один процесс `vnc-device` обслуживает одно устройство. Для нескольких устройств запускайте отдельные процессы с уникальными `--serial` и `--screen-port`.

```sh
export SECRET='тот-же-JWT-секрет-что-у-API'
export VNC_PASSWORD='пароль-VNC-сервера'

stf vnc-device \
  --serial workstation-01 \
  --device-name 'Рабочая станция' \
  --device-os Linux \
  --vnc-host 192.168.1.50 \
  --vnc-port 5900 \
  --provider lab \
  --public-ip hub.example.org \
  --screen-port 7409 \
  --screen-ws-url-pattern 'wss://${publicIp}/vnc/workstation-01' \
  --storage-url http://127.0.0.1:7100/ \
  --connect-processor tcp://127.0.0.1:7160
```

Для этого примера настройте reverse proxy: `/vnc/workstation-01` должен передавать WebSocket Upgrade на порт 7409 процесса. Без proxy можно использовать `--screen-ws-url-pattern 'ws://${publicIp}:${publicPort}'`; это значение по умолчанию. Страница HTTPS требует доступного WSS-адреса.

Для сервера без аутентификации удалите `VNC_PASSWORD` из окружения. `--device-url` и `--device-password` сохранены как имена параметров; `--vnc-host` и `--vnc-password` являются их псевдонимами. Хост — DNS-имя или IPv4/IPv6-адрес, без `vnc://` и номера порта.

## Через API провайдера

Вместо отдельного процесса на устройство можно попросить провайдер, запущенный с `--enable-api`, запустить `vnc-device` самому: `POST /api/v1/remote-devices` с `{"type": "vnc", "host": ..., "port": ..., "password": ...}`. Провайдер выделит порты из своего пула, перезапустит упавший процесс и остановит его по `DELETE`. Подробности в [PROVIDER_API.md](PROVIDER_API.md).

## Совместимость

- RFB 3.3, 3.7 и 3.8 поверх TCP.
- Аутентификация None или VNC Authentication. Если задан непустой пароль, принимается только VNC Authentication.
- Сервер должен поддерживать Raw и запрошенный true-colour формат 32 bpp / 24-bit RGB. Клиент также объявляет CopyRect и DesktopSize.
- Частичные обновления собираются в полный RGBA-кадр; браузер получает JPEG полного экрана. CopyRect корректно обрабатывает перекрывающиеся области. DesktopSize меняет размеры экрана.
- Поддерживаются основной указатель, нажатие/отпускание, перетаскивание, специальные клавиши, модификаторы и ввод целых строк. Unicode передаётся X11 Unicode keysyms; их обработка зависит от сервера.
- Интерфейс DeviceHub передаёт основную кнопку мыши. Дополнительные контакты мультитача игнорируются: стандартный RFB использует один указатель. Правая кнопка, колесо и буфер обмена через UI в этой реализации не добавлены.

TLS/VeNCrypt, SASL, ARD и фирменные схемы входа не реализованы. Серверу, который требует только такую схему, нужен другой транспорт или настройка совместимого режима. Настольный Apple Screen Sharing нужно проверять в режиме VNC password; поддержка ARD не подразумевается. Обычный VNC не шифрует сеанс; для недоверенной сети используйте SSH/VPN-туннель. Спецификация протокола: [RFC 6143](https://www.rfc-editor.org/rfc/rfc6143.html).

## Параметры и жизненный цикл

| Параметр | Значение по умолчанию | Назначение |
| --- | --- | --- |
| `--vnc-port` | `5900` | Порт удалённого RFB-сервера |
| `--vnc-connect-timeout` | `10000` | Дедлайн TCP-подключения и VNC handshake, мс |
| `--vnc-max-fps` | `15` | Ограничение частоты JPEG, 1–60 |
| `--screen-jpeg-quality` | `80` | Качество JPEG, 1–100 |
| `--screen-ping-interval` | `30000` | WebSocket ping, мс |
| `--secret` | `SECRET` либо общий dev default | JWT-секрет DeviceHub |

Разрешение ограничено 16 777 216 пикселями. Пароль VNC и JWT-секрет не выводятся в стартовом логе модуля. Прежний default пароля `Password` удалён; при необходимости задавайте его явно. Прежний default порта `9001` заменён стандартным `5900`; явно указанный порт сохраняет поведение.

Регистрация использует общие `DeviceIntroductionMessage`, `DeviceRegisteredMessage`, `DeviceIdentityMessage`, `DevicePresentMessage` и `DeviceReadyMessage`. Производитель — `VNC`, платформа задаётся `--device-os`. До первого подключения экран имеет служебный размер 1×1: реальный размер становится известен после VNC handshake. Сообщение `SizeIosDevice` сохраняется как существующий общий механизм обновления размеров; URL экрана передаётся вместе с ним.

VNC открывается только после проверки JWT и текущего владельца устройства. Все подключённые экраны владельца используют один сеанс. Закрытие последнего экрана, освобождение аренды и остановка процесса закрывают VNC и отпускают удерживаемые клавиши/кнопки. Обработчики команд регистрируются один раз. Медленные зрители пропускают кадры, чтобы очередь отправки не росла.

При сетевой ошибке или неподдерживаемом handshake закрываются экраны текущего сеанса; следующее подключение создаёт новый VNC-сеанс. Готовность в каталоге означает готовность моста DeviceHub: доступность удалённого VNC проверяется при открытии экрана. Модуль не выполняет фоновое обнаружение устройств.

## Проверка

```sh
npm run test:unit -- test/unit/units/vnc-device
npm run build
```

Тесты проверяют wire-регистрацию, CLI, авторизацию экранов, общий сеанс, освобождение ресурсов, сборку кадров, клавиатуру и указатель. Локальные TCP-серверы проверяют handshake RFB 3.3/3.7/3.8, парольный challenge, формат пикселей, JPEG и ошибки подключения. Для них требуется разрешение слушать временный localhost-порт. Проверка на реальном оборудовании и с MongoDB/ZeroMQ в unit-тесты не входит; полный стек проверяется отдельным e2e-набором ниже.


## Браузерные e2e

Выделенный стенд использует настоящие MongoDB replica set, processor, API, командный WebSocket, CLI `vnc-device` и браузерный UI. Только удалённое оборудование заменено управляемым RFB-сервером. Android-эмулятор не нужен.

На Linux с Docker Compose:

```sh
docker compose -f docker-compose-vnc-e2e.yaml up --build --abort-on-container-exit --exit-code-from tests tests
docker compose -f docker-compose-vnc-e2e.yaml down --volumes --remove-orphans
```

Порты 7100, 7409 и 5911 должны быть свободны. `network_mode: host` тестового контейнера рассчитан на Linux. База стенда — `vnc_e2e`; внешние устройства и аккаунты не используются. Тестовый HTTP endpoint RFB-сервера управляет только тестовым экраном и недоступен в production-конфигурации. Используйте этот compose только как локальный/CI-стенд.

При локальном запуске без Docker сначала соберите проект (`npm run build && npm run copy-assets`, `npm run build:prod --prefix ui`), подготовьте отдельную MongoDB с replica set и задайте одинаковые `MONGODB_PORT_27017_TCP`, `MONGODB_DB_NAME=vnc_e2e`, `SECRET=vnc-e2e-secret` для DeviceHub и VNC-provider. Запустите в отдельных терминалах:

```sh
node .build/bin/stf.mjs local --without-provider --public-ip 127.0.0.1
node test/e2e/vnc/fake-rfb.mjs
node .build/bin/stf.mjs vnc-device \
  --serial vnc-e2e --device-name 'VNC E2E Desktop' --device-os Linux \
  --vnc-host 127.0.0.1 --vnc-port 5905 --screen-port 7409 \
  --provider vnc-e2e-lab --public-ip 127.0.0.1 \
  --storage-url http://127.0.0.1:7100/ --connect-processor tcp://127.0.0.1:7160
```

Затем:

```sh
npm ci --prefix test/e2e
cd test/e2e
npx playwright install chrome
npm run test:vnc
```

Набор проверяет регистрацию и метаданные, JPEG и частичные обновления, смену разрешения, координаты/перетаскивание/отпускание, ввод Unicode и специальных клавиш, общий RFB-сеанс двух экранов, освобождение аренды, отказ недействительному JWT и чужому владельцу, восстановление после разрыва TCP. `VNC_E2E_BASE_URL` и `VNC_E2E_FIXTURE_URL` позволяют изменить HTTP-адреса стенда. Набор запускается отдельно от Android e2e и не вызывает их `removeAllDevices`.

Workflow `.github/workflows/vnc_e2e_tests.yaml` запускает этот стенд для PR, сохраняет Playwright traces/скриншоты при сбое и логи сервисов. Локальные результаты находятся в `test/e2e/test-results/vnc/`.
