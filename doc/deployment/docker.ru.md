# Запуск rehub в Docker Compose

[English version](docker.md) · [Выбор способа развёртывания](DEPLOYMENT.ru.md) · [Kubernetes](kubernetes.ru.md)

Эта инструкция ведёт от пустого Linux-сервера до работающей фермы. В ней два варианта:

- **[Всё в одном](#всё-в-одном)**: три контейнера на одном хосте. Быстро запускается, работает по
  обычному HTTP, подходит чтобы попробовать или для небольшой команды.
- **[Полная установка](#полная-установка)**: каждый юнит в своём контейнере за nginx с HTTPS.
  Для фермы, на которую полагаются люди, для настоящих логинов и для хостов с устройствами в
  других местах.

Команды ниже выполняются из корня репозитория, если не сказано другое.

## Содержание

- [Требования](#требования)
- [Где взять файлы](#где-взять-файлы)
- [Всё в одном](#всё-в-одном)
- [Полная установка](#полная-установка)
  - [1. Секреты](#1-секреты)
  - [2. Настройки](#2-настройки)
  - [3. Запуск](#3-запуск)
  - [4. Проверка](#4-проверка)
  - [5. Подключение устройств](#5-подключение-устройств)
- [Настоящий вход](#настоящий-вход)
- [Свой сертификат](#свой-сертификат)
- [macOS](#macos)
- [Go-агент устройств](#go-агент-устройств)
- [Устройства на других хостах](#устройства-на-других-хостах)
- [Обновление](#обновление)
- [Резервные копии и восстановление](#резервные-копии-и-восстановление)
- [Масштабирование](#масштабирование)
- [Остановка и удаление](#остановка-и-удаление)
- [Если что-то не работает](#если-что-то-не-работает)
- [Справочник по файлам](#справочник-по-файлам)

## Требования

- Linux-хост x86-64. Образ собирается только под `linux/amd64`, на ARM-хосте он падает с
  `exec format error`.
- Docker Engine 24 или новее с плагином Compose 2.24 или новее (`docker compose version`).
  Override-файлу для macOS 2.24 нужен из-за тега `!override`.
- Память для серверных юнитов (для начала хватит нескольких ГБ) и память на устройства:
  Node-провайдер запускает по процессу на каждое подключённое устройство,
  [Go-агент](#go-агент-устройств) обходится одним процессом на всех.
- 20 ГБ диска под образы, базу и загруженные файлы.
- Доступ к USB на хосте с устройствами: контейнер `adbd` работает в привилегированном режиме и
  монтирует `/dev/bus/usb`.
- `openssl`, чтобы сгенерировать секреты.

На устройствах должна быть включена отладка по USB (*Настройки > Для разработчиков > Отладка по
USB*). Root не нужен.

## Где взять файлы

Compose-файлы используют скрипты и конфигурацию nginx из репозитория, поэтому склонируйте его:

```bash
git clone https://github.com/DaniilSmirnov/rehub.git
cd rehub
git checkout v1.6.0   # или оставайтесь на develop ради свежих изменений
```

Образ скачивается из `ghcr.io/daniilsmirnov/rehub`. На вашем хосте ничего не собирается, пока
вы сами не попросите об этом командой `docker compose build`.

## Всё в одном

Один контейнер `rehub` запускает все серверные юниты (`stf local`) и провайдер для USB-устройств
этого хоста. Рядом работают MongoDB и ADB-сервер.

1. Задайте секрет для токенов входа в `scripts/variables.env`:

   ```bash
   sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
   ```

   Если rehub будут открывать с других компьютеров, укажите также в `STF_DOMAIN` имя или IP
   этого хоста так, как его будут набирать в браузере, например `STF_DOMAIN=farm.example.com`.

2. Запустите:

   ```bash
   docker compose -f docker-compose-allinone.yaml --env-file scripts/variables.env up -d
   ```

3. Откройте `http://<STF_DOMAIN>:7100/`. С mock-входом по умолчанию введите любое имя и e-mail.
   Чтобы получить права администратора, войдите как `administrator@fakedomain.com`.

4. Подключите устройство и подтвердите на его экране запрос *Разрешить отладку по USB*. Через
   несколько секунд оно появится в списке устройств.

### Настройки «всё в одном»

Указываются в `scripts/variables.env`:

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `STF_SECRET` | (обязательна) | Секрет, которым подписываются токены входа |
| `STF_DOMAIN` | `localhost` | Имя хоста или IP, по которому браузеры заходят на этот хост |
| `REHUB_AUTH_TYPE` | `mock` | `mock`, `ldap`, `oauth2`, `saml2` или `openid` |
| `REHUB_AUTH_OPTIONS` | `[]` | Параметры этого способа входа JSON-массивом без пробелов, например `["--ldap-url","ldap://ldap.example.com"]` |
| `REHUB_MAX_PORT` | `7499` | Последний порт устройств: по 2 порта на устройство, то есть 7400-7499 хватает на 50 устройств |
| `REHUB_TAG` | `develop` | Тег образа |

Контейнер `rehub` публикует 7100 (интерфейс, API, вход) и 7400-`REHUB_MAX_PORT` (экраны устройств
и `adb connect`). Оба должны быть доступны из браузеров пользователей. Шина остаётся внутри
контейнера, поэтому `ZMQ_SECRET` здесь не нужен.

### Ограничения «всё в одном»

- Нет HTTPS. Поставьте перед ним свой TLS-прокси или используйте полную установку.
- Один хост: устройства с других машин подключить нельзя.
- Юниты нельзя масштабировать и перезапускать по одному.

Чтобы позже перейти на полную установку, [сделайте резервную копию](#резервные-копии-и-восстановление)
базы, запустите полную установку и восстановите копию в неё. Схема базы та же.

## Полная установка

`docker-compose-prod.yaml` запускает:

| Сервис | Роль |
|---|---|
| `nginx` | Точка входа HTTPS на 443 (и 80), раздаёт запросы юнитам ниже |
| `devicehub-ssl` | Разовый: создаёт самоподписанный сертификат в томе `certs` |
| `devicehub-mongo` | MongoDB 7 как replica set из одного участника |
| `devicehub-mongosetup` | Разовый: инициализирует replica set |
| `devicehub-migrate` | Разовый: создаёт и обновляет базу (`stf migrate`) |
| `devicehub-app`, `-auth`, `-api`, `-websocket` | Веб-юниты |
| `devicehub-storage-temp`, `-storage-plugin-apk`, `-storage-plugin-image` | Загрузки |
| `devicehub-proxy`, `devicehub-processor` | Шина |
| `devicehub-provider`, `adbd` | Устройства этого хоста |

Юниты стартуют по очереди: MongoDB, затем replica set, затем миграция, затем всё остальное.
Разовые сервисы после работы показывают `Exited (0)`, так и должно быть.

### 1. Секреты

Сгенерируйте оба секрета и запишите их в `scripts/variables.env`:

```bash
sed -i "s/^STF_SECRET=.*/STF_SECRET=$(openssl rand -hex 32)/" scripts/variables.env
echo "ZMQ_SECRET=$(openssl rand -hex 32)" >> scripts/variables.env
sed -i "s/^MOCK_LOGIN_USERNAME=.*/MOCK_LOGIN_USERNAME=rehub/" scripts/variables.env
sed -i "s/^MOCK_LOGIN_PASSWORD=.*/MOCK_LOGIN_PASSWORD=$(openssl rand -hex 16)/" scripts/variables.env
```

Mock-вход пускает любого под любым пользователем, поэтому в этой установке он закрыт паролем
basic auth (`MOCK_LOGIN_USERNAME`, `MOCK_LOGIN_PASSWORD`): браузер спросит его до страницы входа.
Давайте его только тем, кто пробует rehub, а для остальных включите настоящий способ входа.

Без `STF_SECRET`, `ZMQ_SECRET` и пароля mock-входа Compose не запустится. При
`NODE_ENV=production` юниты не запустятся и с известным или коротким `STF_SECRET`. Не коммитьте этот файл с настоящими значениями: держите
копию вне репозитория, например `/etc/rehub/variables.env`, и передавайте этот путь в
`--env-file`.

### 2. Настройки

`scripts/variables.env` читается дважды: Compose подставляет значения в команды, и каждый юнит
получает их как переменные окружения.

| Переменная | Пример | Смысл |
|---|---|---|
| `STF_SECRET` | 64 hex-символа | Подписывает токены входа. Одинаковый на всех хостах |
| `ZMQ_SECRET` | 64 hex-символа | Шифрует шину. Одинаковый на всех хостах и провайдерах |
| `MOCK_LOGIN_USERNAME`, `MOCK_LOGIN_PASSWORD` | `rehub`, 32 hex-символа | Basic auth перед mock-входом |
| `STF_DOMAIN` | `farm.example.com` | То, что пользователи набирают в браузере. Используется в редиректах входа и в адресах экранов, поэтому `localhost` работает только на этой машине |
| `STF_PORT` | `443` | HTTPS-порт для пользователей. Если меняете его, поменяйте и проброс `443:443` у `nginx` |
| `AUTH_URL` | `auth/mock/` | Страница входа, на которую отправляет app: `auth/mock/`, `auth/ldap/`, `auth/oauth/`, `auth/openid/`, `auth/saml/` или `auth/`, если способов несколько |
| `MONGODB_PORT_27017_TCP` | `mongodb://devicehub-mongo:27017` | Адрес MongoDB. Укажите свою MongoDB (replica set), чтобы использовать её |
| `MONGODB_DB_NAME` | `stf` (по умолчанию) | Имя базы. На существующих установках не меняйте |
| `REHUB_TAG` | `v1.6.0` | Тег образа; если не задан, `develop` |

Имена администратора и корневой группы можно поменять до первого запуска переменными
`STF_ADMIN_NAME`, `STF_ADMIN_EMAIL` и `STF_ROOT_GROUP_NAME`.

Любой флаг юнита можно задать и переменной окружения с префиксом `DH_`:
`--ldap-bind-credentials` превращается в `DH_LDAP_BIND_CREDENTIALS`. Так удобно передавать
пароли, чтобы они не светились в `docker ps`.

### 3. Запуск

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env pull
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d
```

Первый запуск занимает минуту-две.

> Совет: чтобы не набирать оба флага каждый раз, заведите алиас
> `alias rc='docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env'`,
> дальше `rc ps`, `rc logs -f`, `rc up -d`.

### 4. Проверка

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env ps -a
```

Все сервисы должны быть `running`, кроме `devicehub-ssl`, `devicehub-mongosetup` и
`devicehub-migrate`: у них должно быть `Exited (0)`. Затем:

```bash
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/          # 200: интерфейс
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/auth/mock/ # 200: страница входа
curl -k -o /dev/null -w '%{http_code}\n' https://localhost/api/v1/devices # 401: API работает и ждёт входа
```

Откройте `https://<STF_DOMAIN>/`. Сертификат самоподписанный, поэтому браузер один раз
предупредит: примите его или [поставьте свой](#свой-сертификат). С mock-входом введите пароль
basic auth из `scripts/variables.env`, затем войдите как `administrator@fakedomain.com`, чтобы
получить права администратора.

### 5. Подключение устройств

1. Подключите устройство к хосту по USB и подтвердите на его экране *Разрешить отладку по USB*.
   Отметьте *Всегда разрешать с этого компьютера*, чтобы запрос не появлялся снова.
2. Проверьте, что ADB его видит:

   ```bash
   docker exec adbd adb devices
   ```

   `device` означает, что всё хорошо. `unauthorized` означает, что запрос на телефоне не
   подтвердили.
3. Устройство появится в интерфейсе за секунды и станет доступно после короткой первой
   подготовки.

В образе `devicefarmer/adb` лежит общеизвестный ADB-ключ, поэтому после перезапуска устройства
принимают его без повторного запроса. Любой, у кого есть этот ключ и физический доступ к
устройству, может им пользоваться; если для вас это важно, передайте контейнеру свой ключ (см.
документацию образа).

По умолчанию провайдер запускается с `--no-cleanup`: приложения, установленные за сессию,
остаются на устройстве. Для общей фермы посмотрите [очистку устройств](../DEVICE_CLEANUP.md).

## Настоящий вход

Вход по умолчанию (`auth-mock`) пускает любого, кто введёт e-mail. Замените его до того, как
давать адрес другим людям. Создайте `docker-compose.override.yaml` рядом с остальными файлами;
для LDAP:

```yaml
services:
    devicehub-auth:
        command: >-
            stf auth --strategy ldap --port 3000
            --app-url https://${STF_DOMAIN}:${STF_PORT}
            --secret=${STF_SECRET}
            --ldap-url ldaps://ldap.example.com
            --ldap-search-dn ou=people,dc=example,dc=com
            --ldap-search-field uid
            --ldap-username-field cn
        environment:
            DH_LDAP_BIND_DN: cn=rehub,ou=services,dc=example,dc=com
            DH_LDAP_BIND_CREDENTIALS: ${LDAP_PASSWORD}
```

Для OAuth2 (Google, GitLab, Keycloak и другие) адрес возврата
`https://<STF_DOMAIN>/auth/oauth/callback`:

```yaml
services:
    devicehub-auth:
        command: >-
            stf auth --strategy oauth2 --port 3000
            --app-url https://${STF_DOMAIN}:${STF_PORT}
            --secret=${STF_SECRET}
            --oauth-authorization-url https://sso.example.com/oauth/authorize
            --oauth-token-url https://sso.example.com/oauth/token
            --oauth-userinfo-url https://sso.example.com/oauth/userinfo
            --oauth-client-id rehub
            --oauth-callback-url https://${STF_DOMAIN}:${STF_PORT}/auth/oauth/callback
            --oauth-scope "openid email"
        environment:
            DH_OAUTH_CLIENT_SECRET: ${OAUTH_CLIENT_SECRET}
```

Затем укажите в `AUTH_URL` в `scripts/variables.env` страницу способа (`auth/ldap/`,
`auth/oauth/`) или `auth/`, если в `--strategy` перечислено несколько способов. Добавьте пароли,
на которые ссылается override (`LDAP_PASSWORD`, `OAUTH_CLIENT_SECRET`), в тот же файл и
запускайте с обоими файлами:

```bash
docker compose -f docker-compose-prod.yaml -f docker-compose.override.yaml \
    --env-file scripts/variables.env up -d
```

Все способы и их параметры: [Auth.md](../Auth.md) и `stf auth-<способ> --help`.

Если оставить mock-вход и выставить `NODE_ENV=production`, юнит auth откажется запускаться, пока
mock не закрыт через `--use-basic-auth --basic-auth-username ... --basic-auth-password ...`.

## Свой сертификат

nginx читает `cert.pem` и `key.pem` из `/etc/nginx/ssl`. По умолчанию там том `certs` с
самоподписанным сертификатом. Чтобы поставить свой, положите полную цепочку в `cert.pem`, ключ в
`key.pem` в папку на хосте и подключите её в override-файле:

```yaml
services:
    nginx:
        volumes:
            - /etc/rehub/tls:/etc/nginx/ssl:ro
```

После продления сертификата перезапустите nginx: `docker compose ... restart nginx`. С Let's
Encrypt укажите эту команду в `--deploy-hook` у certbot.

## macOS

Docker Desktop не умеет передавать USB-устройства в контейнеры, поэтому на Mac провайдер
использует ADB-сервер самого Mac. Поставьте Android platform tools
(`brew install android-platform-tools`), затем:

```bash
adb start-server
docker compose -f docker-compose-prod.yaml -f docker-compose-macos.yaml \
    --env-file scripts/variables.env up -d
```

Override выключает контейнер `adbd` и направляет провайдер на `host.docker.internal:5037`.

## Go-агент устройств

`rehub-agent` это провайдер на Go: он обслуживает все устройства одним процессом вместо
Node-процесса на каждое устройство. Он уже есть в образе. Чтобы использовать его вместо
`stf provider`:

```bash
docker compose -f docker-compose-prod.yaml -f docker-compose-go-agent.yaml \
    --env-file scripts/variables.env up -d
```

Устройства Tizen и iPhone на бэкенде xcode остаются на Node-провайдере. Подробности и все флаги:
[go-agent.md](../go-agent.md).

## Устройства на других хостах

Одна центральная установка может обслуживать устройства, подключённые к другим машинам. На каждом
таком *хосте-провайдере* работают только `adbd` и провайдер из `docker-compose-provider.yaml`.

```mermaid
flowchart LR
    browser([Браузер]) -- HTTPS --> nginx
    subgraph central[Центральный хост]
        nginx --> units[app, api, ...]
        processor[processor :7160]
    end
    subgraph lab2[Хост-провайдер lab-2]
        provider --> adbd --> phones[[USB-устройства]]
    end
    provider -- "ZeroMQ + CURVE, 7160" --> processor
    nginx -- "экраны: /d/lab-2/port/" --> provider
    browser -- "adb connect lab-2:port" --> provider
```

**На центральном хосте:**

1. Откройте порт processor для хостов-провайдеров. В `docker-compose.override.yaml`:

   ```yaml
   services:
       devicehub-processor:
           ports: !override
               - "7160:7160"
   ```

   И разрешите 7160 в файрволе только с хостов-провайдеров. Шина зашифрована, и подключиться
   могут только юниты с `ZMQ_SECRET`, но открывать её шире незачем. Если открывать порт не
   хочется, подойдёт SSH-туннель или VPN.

2. Разрешите nginx пересылать экраны на новый хост. В `scripts/nginx.conf` добавьте его имя в
   map:

   ```nginx
   map $stfprovider $allowed_screen_provider {
     default 0;
     devicehub-provider 1;
     lab-2.example.com 1;
   }
   ```

   Имя должно резолвиться из контейнера nginx (DNS или `extra_hosts`). Затем
   `docker compose ... restart nginx`.

**На хосте-провайдере:**

1. Склонируйте репозиторий (или скопируйте `docker-compose-provider.yaml`) и создайте
   `provider.env`:

   ```env
   STF_SECRET=<тот же, что на центральном хосте>
   ZMQ_SECRET=<тот же, что на центральном хосте>
   STF_DOMAIN=farm.example.com
   STF_PORT=443
   REHUB_PROCESSOR=tcp://farm.example.com:7160
   PROVIDER_NAME=lab-2.example.com
   PROVIDER_PUBLIC_IP=lab-2.example.com
   ```

   `PROVIDER_NAME` это имя, по которому nginx достаёт до этого хоста; `PROVIDER_PUBLIC_IP` это
   адрес, который компьютеры пользователей используют для `adb connect` (по умолчанию то же
   самое).

2. Запустите:

   ```bash
   docker compose -f docker-compose-provider.yaml --env-file provider.env up -d
   docker compose -f docker-compose-provider.yaml --env-file provider.env logs -f provider
   ```

   В логе будет `devices will connect to processor "tcp://farm.example.com:7160"`.

3. Порты 12010-12100 хоста-провайдера должны быть доступны с центрального nginx (экраны) и с
   компьютеров пользователей (`adb connect`).

У каждого хоста-провайдера должен быть свой `PROVIDER_NAME`. Хост-провайдер можно подключить и к
[установке в Kubernetes](kubernetes.ru.md#устройства-вне-кластера).

## Обновление

1. [Сделайте резервную копию базы](#резервные-копии-и-восстановление).
2. Прочитайте заметки к релизу: нет ли изменений, требующих действий.
3. Укажите новый тег и перезапустите:

   ```bash
   sed -i 's/^#\? *REHUB_TAG=.*/REHUB_TAG=v1.7.0/' scripts/variables.env
   git fetch && git checkout v1.7.0     # compose-файлы и скрипты той же версии
   docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env pull
   docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env up -d
   ```

`devicehub-migrate` запустится снова и обновит базу до старта остальных юнитов. Обновите
хосты-провайдеры до той же версии: юниты и провайдеры должны говорить на одном протоколе.

## Резервные копии и восстановление

Всё состояние лежит в MongoDB: пользователи, группы, бронирования, устройства, токены.
Загруженные APK хранятся в `storage-temp` в `/tmp` его контейнера и пропадают, когда контейнер
пересоздаётся, например при обновлении: они задуманы временными.

Резервная копия:

```bash
docker exec devicehub-mongo mongodump --archive --gzip --db stf > rehub-$(date +%F).gz
```

Восстановление (заменяет текущие данные):

```bash
docker exec -i devicehub-mongo mongorestore --archive --gzip --drop < rehub-2026-12-26.gz
```

В «всё в одном» у контейнера MongoDB нет фиксированного имени: вместо
`docker exec devicehub-mongo ...` используйте
`docker compose -f docker-compose-allinone.yaml exec -T devicehub-mongo ...`.

## Масштабирование

Один хост без изменений тянет несколько десятков устройств. Если какой-то юнит упирается в
ресурсы:

- Можно запускать в нескольких копиях: `devicehub-api`, `devicehub-processor`, `devicehub-storage-plugin-apk`,
  `devicehub-storage-plugin-image`. Копии api делят расписание групп и по очереди рассылают события
  изменений (аренды в MongoDB), так что каждый переход брони случается один раз. У каждого сервиса задан фиксированный `container_name`, а с ним
  Compose не разрешает `--scale`: сначала уберите его в override, затем
  `docker compose ... up -d --scale devicehub-processor=3`.
- Держите в одной копии: `devicehub-proxy`, `devicehub-mongo`,
  `devicehub-storage-temp`, `nginx`.
- Провайдеры на одном хосте не масштабируются: каждый публикует один и тот же диапазон портов.
  Добавляйте устройства на новых [хостах-провайдерах](#устройства-на-других-хостах).

## Остановка и удаление

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env stop    # остановить, всё сохранить
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env down    # удалить контейнеры, данные сохранить
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env down -v # удалить и данные
```

## Если что-то не работает

Начните с логов нужного юнита:

```bash
docker compose -f docker-compose-prod.yaml --env-file scripts/variables.env logs --tail 100 devicehub-provider
```

| Что видно | Причина и что делать |
|---|---|
| `Set ZMQ_SECRET in scripts/variables.env` | Нет секрета шины: см. [Секреты](#1-секреты) |
| `adbd` в состоянии `unhealthy` или перезапускается | Нет доступа к USB: проверьте, что `/dev/bus/usb` существует и Docker может запускать привилегированные контейнеры. В Docker Desktop используйте [override для macOS](#macos). `could not install *smartsocket* listener: Address family not supported by protocol` в его логе значит, что на хосте нет IPv6, а эта сборка ADB его ожидает |
| Остальные сервисы висят в `Created` | Ждут зависимость: найдите в `docker compose ps -a` первую упавшую, чаще всего `devicehub-migrate` или `adbd` |
| `devicehub-migrate` завершается с ошибкой | MongoDB не готова или replica set не инициализирован: смотрите `logs devicehub-mongosetup` |
| Устройства нет в списке | `docker exec adbd adb devices`: `unauthorized` значит подтвердите запрос на телефоне; пустой список значит проблема с кабелем или правами на USB |
| Устройство в списке, но висит в *Preparing* | Смотрите лог провайдера по его серийному номеру и [восстановление устройств](../operations/device-recovery.md) |
| Страница входа перезагружается или отправляет на `localhost` | `STF_DOMAIN` (и `STF_PORT`) не совпадают с адресом в браузере |
| Экран чёрный или висит *connecting* | Браузер не смог открыть `wss://<STF_DOMAIN>/d/<провайдер>/<порт>/`: адрес должен совпадать с `STF_DOMAIN`, сертификат должен быть принят, а имя провайдера должно быть в map в nginx |
| `adb connect` со своего компьютера не проходит | Порты 12010-12100 хоста-провайдера закрыты файрволом |
| `auth-mock ... NODE_ENV is production` | Настройте [настоящий вход](#настоящий-вход) или закройте mock через basic auth |
| `exec format error` | Хост не x86-64, а образ только amd64 |

Проблемы шины (таймауты между юнитами, `Undeliverable to processor`, которые не прекращаются
через минуту) разобраны в [ZEROMQ_SECURITY.ru.md](../ZEROMQ_SECURITY.ru.md). Несколько
предупреждений `Undeliverable` сразу после старта это нормально: юниты поднимаются в разное время.

## Справочник по файлам

| Файл | Что это |
|---|---|
| `docker-compose-allinone.yaml` | Установка «всё в одном» |
| `docker-compose-prod.yaml` | Полная установка |
| `docker-compose-macos.yaml` | Override: ADB самого Mac вместо контейнера `adbd` |
| `docker-compose-go-agent.yaml` | Override: Go-провайдер вместо `stf provider` |
| `docker-compose-provider.yaml` | Хост-провайдер для устройств на другой машине |
| `docker-compose-dev.yaml` | Только MongoDB, для разработки со `stf local` |
| `scripts/variables.env` | Настройки для всех вариантов выше |
| `scripts/nginx.conf` | Маршруты полной установки |
| `scripts/mongo_setup.sh` | Инициализирует replica set MongoDB |
| `docker-compose-*-tests.yaml`, `docker-compose-vnc-e2e.yaml` | Тестовые окружения для CI |
