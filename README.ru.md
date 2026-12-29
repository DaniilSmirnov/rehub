# Добро пожаловать в rehub!
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/rehub-logo-dark.svg">
  <img src="doc/rehub-logo.svg" width="300" alt="reHub">
</picture>

[English version](README.md)

## О проекте

rehub это ферма устройств: команда работает с Android-телефонами, iPhone, планшетами, Tizen и
VNC-устройствами из браузера и из автотестов. rehub это форк
[VK DeviceHub](https://github.com/VKCOM/devicehub), который в свою очередь форк проекта
DeviceFarmer/stf, разработанный в компании VK.

rehub поддерживает Даниил, один из авторов DeviceHub.

Доклад об исходном проекте на Heisenbug 2024:
[Презентация на конференции Heisenbug 2024](https://heisenbug.ru/talks/cee3ec59796e43f6a3d4ae508db157d3/?referer=/schedule/days/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/control-dark.webp">
  <img src="doc/screenshots/control-light.webp" alt="rehub: управление устройством из браузера">
</picture>

## Скриншоты

Картинки подстраиваются под тему GitHub (светлую или тёмную). Экраны устройств нарисованы
моком, на котором делались снимки.

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/devices-dark.webp"><img src="doc/screenshots/devices-light.webp" alt="Список устройств"></picture> **Список устройств.** Плитки работают как фильтры, `/` ставит курсор в поиск. | <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/devices-cards-dark.webp"><img src="doc/screenshots/devices-cards-light.webp" alt="Карточки устройств"></picture> **Вид карточками** того же списка. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/control-advanced-dark.webp"><img src="doc/screenshots/control-advanced-light.webp" alt="Вкладка Advanced"></picture> **Эмуляция окружения:** часовой пояс, тема, геолокация, язык приложения. | <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/statistics-dark.webp"><img src="doc/screenshots/statistics-light.webp" alt="Статистика использования"></picture> **Статистика использования:** время в работе, сессии, часы пик, выгрузка в CSV. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/activity-dark.webp"><img src="doc/screenshots/activity-light.webp" alt="Журнал аудита"></picture> **Журнал аудита:** кто взял устройство, выполнил команду в shell или поставил приложение. | <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/devices-admin-quarantine-dark.webp"><img src="doc/screenshots/devices-admin-quarantine-light.webp" alt="Карантин устройств"></picture> **Карантин** устройств с перегретой, разряженной или сбоящей батареей. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/keys-token-scopes-dark.webp"><img src="doc/screenshots/keys-token-scopes-light.webp" alt="Права токенов"></picture> **Токены доступа** с правами: полный доступ, только устройства, только чтение. | <picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/sign-in-dark.webp"><img src="doc/screenshots/sign-in-light.webp" alt="Страница входа"></picture> **Вход** через mock, LDAP, OAuth 2.0, OpenID Connect или SAML. |

<p>
<picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/devices-dark-phone.webp"><img src="doc/screenshots/devices-light-phone.webp" width="260" alt="Список устройств на телефоне"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="doc/screenshots/control-dark-phone.webp"><img src="doc/screenshots/control-light-phone.webp" width="260" alt="Управление устройством с телефона"></picture>
</p>

Интерфейс работает и на телефоне, он переведён на 14 языков.

## Как запустить?

Самый быстрый способ попробовать rehub на Linux-хосте с подключёнными по USB устройствами:

```bash
git clone https://github.com/DaniilSmirnov/rehub.git && cd rehub
sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
docker compose -f docker-compose-allinone.yaml --env-file scripts/variables.env up -d
```

Затем откройте `http://localhost:7100` и войдите с любым именем и e-mail.

Для HTTPS, настоящих логинов, устройств на нескольких хостах или Kubernetes начните с
[doc/deployment/DEPLOYMENT.ru.md](doc/deployment/DEPLOYMENT.ru.md): она поможет выбрать способ, и в ней есть ссылки на
пошаговые инструкции для [Docker Compose](doc/deployment/docker.ru.md) и [Kubernetes](doc/deployment/kubernetes.ru.md).

Как добавить iOS-устройство, описано в [ios-device.md](doc/ios-docs/ios-device.md), а iPhone на
Linux-хосте в [ios-linux.md](doc/ios-docs/ios-linux.md) (оба на английском).

### Go-агент устройств

`rehub-agent` заменяет `stf provider` на Go: один процесс на провайдер вместо Node-процесса на каждое устройство. Протокол тот же, поэтому провайдеры можно переводить по одному.

- В Docker: `docker compose -f docker-compose-prod.yaml -f docker-compose-go-agent.yaml --env-file scripts/variables.env up -d` (Linux с USB; override работает через контейнер `adbd`).
- Android: `rehub-agent -connect-processor tcp://<processor>:7160 …`, флаги те же, что у `stf provider`, но с одним дефисом.
- iPhone: `rehub-agent ios …`, флаги как у `stf ios-provider --ios-backend go-ios`.
- Нужна libzmq (`libzmq5` или `brew install zeromq`): ZeroMQ подключается через cgo, потому что в чистом Go нет CURVE.
- Tizen и iPhone на xcode-бэкенде (и симуляторы) остаются на Node.
- На личном телефоне запускайте с `-cleanup=false`, иначе при освобождении устройства удалятся приложения, поставленные за сессию.

Сборка, все флаги, запуск рядом с `stf local` и что ещё не перенесено: [doc/go-agent.md](doc/go-agent.md) (на английском).

## Возможности

### Устройства и платформы
- **Android** от 2.3.3 (SDK 10) до 14 (SDK 34), Wear, Fire OS и другие системы на базе Android. **Root не нужен.**
- **iOS**: все устройства, которые поддерживает WebDriverAgent от Appium, на macOS с Xcode или на Linux через [go-ios](doc/ios-docs/ios-linux.md). Нажатия, жесты, физические кнопки и установка приложений; настоящий курсор мыши через [плату ESP32](doc/ios-docs/esp32.ru.md).
- **Tizen** через SDB и **любой VNC/RFB-сервер** как устройство ([VNC_DEVICE.ru.md](doc/VNC_DEVICE.ru.md)).
- **Пул эмуляторов**: провайдер сам запускает Android-эмуляторы и после каждой сессии сбрасывает их в чистое состояние ([EMULATORS.md](doc/EMULATORS.md)).
- **API провайдера**, чтобы подключать ADB-, VNC- и Tizen-устройства на лету, без перезапусков ([PROVIDER_API.md](doc/PROVIDER_API.md)).

### Удалённое управление
- Управление любым устройством из браузера, 30-40 кадров в секунду в зависимости от устройства и версии Android.
- **Стрим scrcpy H.264** вместо JPEG-кадров minicap ([ниже](#scrcpy)) и **звук устройства** в браузере ([ниже](#звук-android-устройства)).
- Поворот экрана, ввод с клавиатуры с мета-клавишами, копирование и вставка, мультитач и жесты.
- **Скриншоты и запись экрана** прямо с панели устройства ([SCREEN_RECORDING.md](doc/SCREEN_RECORDING.md)).
- **Shell** с историей команд; текущая папка сохраняется между командами, работают Ctrl+C и Ctrl+L.
- **Переключатели Wi‑Fi и Bluetooth**, которые показывают реальное состояние, а также тёмная тема, размер шрифта, «Не сохранять действия» и смена языка.
- **Эмуляция окружения** на Android: часовой пояс, тема, геолокация и язык отдельного приложения ([DEVICE_ENVIRONMENT.md](doc/DEVICE_ENVIRONMENT.md)).
- Установка `.apk` (и `.aab`) перетаскиванием, файловый менеджер, логи, открытие ссылок и диплинков в любом установленном браузере.
- Удалённая отладка по ADB и обратный проброс портов, даже между разными сетями.
- **Картинка в картинке** для экрана устройства ([device-picture-in-picture.md](doc/device-picture-in-picture.md)) и **просмотр без управления** устройства, на котором идут автотесты ([automation-viewer.md](doc/automation-viewer.md)).

### Управление устройствами
- Инвентарь с уровнем заряда, температурой и характеристиками, поиск по любым атрибутам.
- **Карантин**: устройство с перегретой, разряженной или сбоящей батареей автоматически выводится из работы, админ может отправить устройство в карантин вручную ([DEVICE_HEALTH.md](doc/DEVICE_HEALTH.md)).
- **Очистка после каждой сессии**: удаление поставленных пакетов, сброс настроек, перезагрузка по расписанию ([DEVICE_CLEANUP.md](doc/DEVICE_CLEANUP.md)) и восстановление зависших устройств ([device-recovery.md](doc/operations/device-recovery.md)).
- Вывод идентификационной информации на экран, чтобы найти устройство на полке.

### Бронирование, группы и команды
- **Разделение**: выделяйте устройства проектам или командам на неограниченный срок.
- **Бронирование**: резервируйте устройства для пользователей на заданные окна времени, разово или по расписанию.
- **Команды** пользователей с общими группами. Изменения групп идут в транзакциях MongoDB, поэтому сбой не оставит группу изменённой наполовину ([group-roles.md](doc/groups/group-roles.md)).

### Автоматизация
- **API автотестов**: CI-прогон захватывает устройства и освобождает их в конце; с `wait` он встаёт в очередь за свободными устройствами вместо ошибки ([HowToUseForAutotests.ru.md](doc/howto/HowToUseForAutotests.ru.md)).
- **Appium hub**: WebDriver-эндпоинт, который подбирает устройство по capabilities и освобождает его в конце сессии ([APPIUM_HUB.md](doc/APPIUM_HUB.md)).
- **REST API** со спецификацией OpenAPI ([API.md](doc/API.md)), токены доступа с правами и готовые [клиенты для Python и TypeScript](clients/README.md).

### Администрирование
- **Журнал аудита**: кто что сделал: захват и освобождение устройства, shell, установка, файлы, сеть, админские действия ([AUDIT.md](doc/AUDIT.md)).
- **Статистика использования**: время в работе, сессии, загрузка парка, по дням и часам пик, по устройствам, моделям и пользователям, с выгрузкой в CSV.
- **Уведомления** в Slack, Telegram и webhooks ([NOTIFICATIONS.md](doc/NOTIFICATIONS.md)).
- **Метрики** для Prometheus и трейсы OpenTelemetry по желанию ([METRICS.md](doc/METRICS.md)).
- Пользователи, права, квоты групп и сервисные пользователи из интерфейса или CLI.
- **Вход** через LDAP, OAuth 2.0, OpenID Connect, SAML 2.0 или mock, несколько способов сразу ([Auth.md](doc/Auth.md)).

### База данных
- **MongoDB** вместо RethinkDB ([mongo.md](mongo.md)).

## Коротко о безопасности

STF начинался как внутренний проект без серьёзной защиты. В rehub исправлено много проблем и
CVE, зависимости регулярно обновляются; последний аудит добавил проверки прав токенов, защиту от
SSRF, Content Security Policy и усилил авторизацию. Мы рады любому вкладу в безопасность проекта.

### Внутренняя шина сообщений
Юниты общаются через ZeroMQ (ROUTER прокси на 7110, ROUTER процессора на 7160). Задайте одинаковую переменную окружения `ZMQ_SECRET` всем юнитам, включая провайдеры на других хостах, чтобы включить CURVE: трафик шифруется, и подключиться могут только юниты, знающие секрет. Без секрета разрешены только loopback/IPC-соединения; для сетевых адресов запуск блокируется. Настройка и ограничения описаны в [защите шины ZeroMQ](doc/ZEROMQ_SECURITY.ru.md).

Как юниты связаны между собой, описано в [doc/units.md](doc/units.md), что делает каждый в
[doc/units-describe.md](doc/units-describe.md), а все флаги всех юнитов в [units.md](units.md)
(на английском).

## Разработка

Нужны Node.js 22.22.2 или новее (в CI и Dockerfile используется Node.js 22) с npm 10, Python с
setuptools (нужен одной из npm-зависимостей) и Go для Go-агента.

```bash
npm ci        # заодно собирает бэкенд в .build и UI
npm link      # добавляет команду `stf` в PATH
```

Для `stf local` нужна MongoDB в режиме replica set:

```bash
docker run --rm -d -p 27017:27017 -h 127.0.0.1 --name mongo mongo:7.0 --replSet=test && sleep 4 && docker exec mongo mongosh --eval "rs.initiate();"
```

Затем запустите все юниты с mock-входом:

```bash
stf local
```

rehub будет доступен на [http://localhost:7100](http://localhost:7100). Устройства, подключённые
до запуска, сразу доступны, подключать и отключать их можно в любой момент. Чтобы открыть rehub с
других машин, передайте `--public-ip <ваш внутренний IP>`.

### Провайдер на своей машине рядом с установкой в Docker

Нужно работающее adb-соединение с устройством.
1) Добавьте строчку `127.0.0.1 devicehub-mongo` в файл `/etc/hosts` (или `%systemroot%\system32\drivers\etc\hosts` на Windows)
2) Выполните `npm ci` и `npm link --force`, как описано выше
3) Задайте локально тот же `ZMQ_SECRET`, что указан в `scripts/variables.env` (см. [защиту шины](doc/ZEROMQ_SECURITY.ru.md)), и запустите:

`MONGODB_PORT_27017_TCP=mongodb://localhost:27017 stf provider --connect-processor "tcp://localhost:7160" --storage-url "http://localhost/"`

Части функций нужен прямой доступ браузера к провайдеру, поэтому в сложных установках передайте
доступный снаружи адрес в `--public-ip`.

### Встроенные объекты

Кроме обычных пользователей в rehub есть уровень администратора с дополнительными правами
(бронирование и разделение, управление пользователями и устройствами). Встроенный администратор:
- Имя: `administrator`
- Email: `administrator@fakedomain.com`

Корневая группа, в которую попадают пользователи и устройства при первой регистрации,
называется `Common`.

Эти объекты создаются в базе, если их там ещё нет. Чтобы изменить их, задайте переменные до
того, как `stf local` или `stf migrate` создаст базу:
- Имя корневой группы: `STF_ROOT_GROUP_NAME`
- Имя администратора: `STF_ADMIN_NAME`
- Email администратора: `STF_ADMIN_EMAIL`

### Обновление

Скачайте свежую версию репозитория и снова выполните `npm ci`.

## FAQ

### Я уже использую STF с RethinkDB. Как перейти на MongoDB?

Поднимите MongoDB и выполните:

```bash
stf migrate-to-mongo
```

### Можно ли развернуть rehub на настоящих серверах?

Да, см. [DEPLOYMENT.ru.md](doc/deployment/DEPLOYMENT.ru.md).

### Придётся ли постоянно менять аккумуляторы?

Аккумуляторы в устройствах, которые постоянно в работе, обычно живут от 4 до 8 месяцев, потом
начинают вздуваться. Вздувшийся аккумулятор нужно заменить как можно скорее. Это не особенность
rehub, так со временем происходит с любым аккумулятором. Карантин rehub сам выводит из работы
устройство с перегретой или сбоящей батареей.

Настройте устройства так, чтобы экран гас после короткого таймаута, около 30 секунд. rehub
разбудит его, когда нужно. Иначе срок службы устройства сократится.

Проблемы бывают, если USB-хаб не может одновременно и заряжать, и держать соединение для данных
(передаче данных тоже нужно питание). Тогда устройство перестаёт заряжаться во время работы, и
циклов зарядки становится много. В таком случае нужен хаб получше.

### Можно ли оставить запущенную систему как есть, или нужно вмешиваться вручную?

По нашему опыту система почти всегда работает спокойно, изредка бывают проблемы, в основном с
USB-соединениями. Обычно вмешиваться приходится примерно раз в неделю.

Чаще всего устройство на мгновение теряет все USB-соединения. В логах могут появиться ошибки, но
процесс устройства обычно восстанавливается или перезапускается сам, делать ничего не нужно.

Однако некоторые частые ошибки требуют вмешательства:

* **Процесс одного устройства постоянно перезапускается**
  - Обычно помогает перезагрузить устройство. Если оно держится онлайн достаточно долго, перезагрузите его из интерфейса, иначе выполните `adb reboot` на хосте провайдера.
  - Это может говорить о проблемах с USB, и устройство стоит переподключить в другое место. Чем проще схема подключения, тем реже такие проблемы. Ошибки устройства смотрите в логах провайдера.
  - Автоматическое восстановление и диагностика для админов описаны в [device-recovery.md](doc/operations/device-recovery.md).

* **Сразу отваливается целая группа устройств**
  - Скорее всего, они подключены к одному USB-хабу, который неисправен или несовместим. Часто так бывает с хабами USB 3.0 и платами расширения USB. По возможности не используйте их.

* **Устройство, которое должно быть онлайн, не видно в списке или показано отключённым**
  - Смотрите ошибки устройства в логах провайдера.

### Как удалить rehub с устройства?

Когда устройство отключено, все утилиты rehub, кроме STFService, останавливаются сами. Его можно
спокойно остановить или удалить:

```bash
adb uninstall jp.co.cyberagent.stf
```

Можно удалить и вспомогательные бинарники, хотя без подключения к rehub они не запускаются:

```bash
adb shell rm /data/local/tmp/minicap \
  /data/local/tmp/minicap.so \
  /data/local/tmp/minitouch \
  /data/local/tmp/minirev \
  '/data/local/tmp/devicehub-scrcpy-server-*.jar'
```

Теперь устройство чистое.

### Scrcpy

С `--need-scrcpy` (у `stf provider`, `stf device` или `stf local`) экран Android передаётся
потоком H.264 через [scrcpy](https://github.com/Genymobile/scrcpy), а не JPEG-кадрами minicap: та
же картинка занимает меньше трафика, а кодирует её железо устройства. Ввод по-прежнему идёт через
minitouch и STFService.

```bash
stf local --need-scrcpy
```

- Браузер декодирует поток через WebCodecs: нужен свежий Chrome, Edge, Safari или Firefox, по HTTPS (или на `localhost`).
- `--scrcpy-bit-rate` задаёт битрейт при качестве 80, верхней точке ползунка качества (по умолчанию 4 Мбит/с); на меньшем качестве битрейт ниже, а смена качества перезапускает поток. `--screen-frame-rate` ограничивает частоту кадров.
- В Docker-образе scrcpy-сервер уже есть. В остальных случаях скачайте его один раз командой `node --import tsx scripts/fetch-scrcpy-server.mts`, она проверяет SHA-256. Если сервера нет или scrcpy не стартует на устройстве, устройство переключается на minicap.

### Звук Android-устройства

На панели Android-устройства есть кнопка **Слушать устройство**. Она по запросу запускает
отдельную общую scrcpy-сессию только для звука; видео при этом не перезапускается, и звук
работает, даже если экран идёт через minicap. Слушать может только тот, кто держит устройство.
Выключение звука, уход со страницы, скрытая вкладка браузера, конец или смена аренды
останавливают воспроизведение, а захват звука освобождается, когда уходит последний слушатель.

Провайдеру нужен scrcpy-сервер (см. выше). Нужен Android 11 или новее; на Android 11 перед
включением звука разблокируйте устройство. Ограничения системы и приложений на захват звука
остаются в силе, звук звонков не гарантируется. Источник `output` уводит звук с динамика
телефона, пока идёт захват. Звук iOS и передача микрофона на устройство не реализованы.

Звук идёт через авторизованный WebSocket по адресу экрана с `audio=1` и тем же
subprotocol-токеном, что и видео. После `auth_success` сообщение `audio_start` объявляет
`pcm-s16le`, 48000 Гц, два чередующихся канала. Каждое бинарное сообщение содержит целые
PCM-кадры. Web Audio воспроизводит звук после клика пользователя, расширения для кодеков не
нужны. PCM занимает примерно 1,54 Мбит/с на слушателя без учёта транспорта. Очереди
воспроизведения ограничены, медленные слушатели отключаются, а не копят задержку. У звука свои
часы, он не синхронизирован с видео точно.

## Тестирование

См. [TESTING.md](doc/TESTING.md) (на английском).

## Участие в разработке

См. [CONTRIBUTING.md](CONTRIBUTING.md). Вопросы, идеи и сообщения об ошибках оставляйте в
[GitHub issues](https://github.com/DaniilSmirnov/rehub/issues).

## Лицензия

Сведения о лицензии в файле [LICENSE](LICENSE).

Copyright © 2024 V Kontakte LLC. Распространяется по лицензии Apache License 2.0 (полный список правообладателей в файле [LICENSE](LICENSE)).
