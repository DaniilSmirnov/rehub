# Запуск rehub в Kubernetes

[English version](kubernetes.md) · [Выбор способа развёртывания](DEPLOYMENT.ru.md) · [Docker Compose](docker.ru.md)

Манифесты в [`deploy/k8s`](../../deploy/k8s) запускают те же юниты, что и
[полная установка в Compose](docker.ru.md#полная-установка), в виде обычных объектов Kubernetes,
собранных kustomize (он встроен в `kubectl`). Helm-чарта нет: всё, что нужно менять, лежит в двух
небольших файлах, `config.env` и `kustomization.yaml`.

## Содержание

- [Что получится](#что-получится)
- [Требования](#требования)
- [1. Взять манифесты](#1-взять-манифесты)
- [2. Настройки](#2-настройки)
- [3. Секреты](#3-секреты)
- [4. Узлы с устройствами](#4-узлы-с-устройствами)
- [5. Применить](#5-применить)
- [6. Открыть доступ пользователям](#6-открыть-доступ-пользователям)
- [7. Проверить](#7-проверить)
- [Свои изменения отдельно: overlay](#свои-изменения-отдельно-overlay)
- [Настоящий вход](#настоящий-вход)
- [Удалённая отладка через adb connect](#удалённая-отладка-через-adb-connect)
- [Устройства вне кластера](#устройства-вне-кластера)
- [Go-агент устройств](#go-агент-устройств)
- [Своя MongoDB](#своя-mongodb)
- [Обновление](#обновление)
- [Резервные копии и восстановление](#резервные-копии-и-восстановление)
- [Масштабирование](#масштабирование)
- [Удаление](#удаление)
- [Если что-то не работает](#если-что-то-не-работает)

## Что получится

```mermaid
flowchart LR
    user([Браузер]) -- HTTPS --> ingress[Ingress или LoadBalancer]
    ingress --> gw[rehub-gateway<br/>nginx :8080]
    subgraph ns[namespace rehub]
        gw --> app[rehub-app] & auth[rehub-auth] & api[rehub-api] & ws[rehub-websocket] & st[rehub-storage-*]
        api & ws --> proxy[rehub-proxy :7110]
        processor[rehub-processor :7160] --> proxy
        mongo[(rehub-mongo-0)]
        subgraph node[Узел с USB-устройствами, сеть узла]
            prov[rehub-provider-N] --> adbd[adbd] --> usb[[USB]]
        end
        prov --> processor
        gw -- "/d/rehub-provider-N/port/" --> prov
    end
```

| Файл | Объекты |
|---|---|
| `namespace.yaml` | Namespace `rehub`, в котором разрешены привилегированные поды (они нужны контейнеру ADB) |
| `config.env` | Настройки, из них собирается ConfigMap `rehub-config` |
| `mongo.yaml` | MongoDB 7 как replica set из одного участника: StatefulSet `rehub-mongo` с томом на 10 Gi |
| `bus.yaml` | `rehub-proxy` (7110) и `rehub-processor` (7160) |
| `units.yaml` | `rehub-app`, `rehub-auth`, `rehub-api`, `rehub-websocket`. Init-контейнеры app настраивают replica set и запускают `stf migrate` |
| `storage.yaml` | `rehub-storage-temp` с томом на 20 Gi, `rehub-storage-plugin-apk`, `rehub-storage-plugin-image` |
| `gateway.yaml`, `nginx.conf` | `rehub-gateway`: nginx, который раздаёт все запросы, как nginx в Compose |
| `provider.yaml` | StatefulSet `rehub-provider`: по поду на узел с устройствами, в каждом ADB-сервер и провайдер |
| `ingress.example.yaml` | Пример Ingress, который нужно скопировать и поправить; по умолчанию не применяется |

## Требования

- Kubernetes 1.27 или новее, `kubectl` подходящей версии. Проверено на k3s 1.32.
- **Узлы x86-64**: образ собирается только под `linux/amd64`.
- StorageClass по умолчанию для двух томов (`kubectl get storageclass` показывает класс с пометкой
  `(default)`), иначе укажите `storageClassName` сами.
- Ingress-контроллер или LoadBalancer, чтобы пользователи заходили по HTTPS.
- Для каждой машины с USB-устройствами: Linux-узел, на котором разрешены привилегированные поды с
  сетью узла, и на котором ничто другое не слушает порты 5037 и 12010-12100.

На устройствах должна быть включена отладка по USB. Root не нужен.

## 1. Взять манифесты

```bash
git clone https://github.com/DaniilSmirnov/rehub.git
cd rehub
git checkout v1.6.0
```

Выберите образ. В `kustomization.yaml` стоит `develop`; для фермы, на которую полагаются люди,
закрепите релиз:

```bash
cd deploy/k8s
kubectl kustomize . >/dev/null   # проверяет, что kustomize читает папку
sed -i 's/newTag: develop/newTag: v1.6.0/' kustomization.yaml
```

Чтобы держать свои настройки вне репозитория, см. [overlay](#свои-изменения-отдельно-overlay);
для первой пробы можно править прямо на месте.

## 2. Настройки

Отредактируйте `deploy/k8s/config.env`:

| Переменная | Пример | Смысл |
|---|---|---|
| `REHUB_PUBLIC_URL` | `https://farm.example.com` | Адрес, который открывают пользователи, без слеша в конце. Используется в редиректах входа |
| `REHUB_SCREEN_WS_URL` | `wss://farm.example.com` | Тот же хост для экранов устройств: `wss://` при `https://`, `ws://` при `http://` |
| `REHUB_AUTH_PATH` | `auth/mock/` | Страница входа: `auth/mock/`, `auth/ldap/`, `auth/oauth/`, `auth/openid/`, `auth/saml/` или `auth/`, если способов несколько |
| `MONGODB_PORT_27017_TCP` | `mongodb://rehub-mongo-0.rehub-mongo:27017/?replicaSet=rehub-rs` | Адрес MongoDB |
| `MONGODB_DB_NAME` | `stf` | Имя базы; не меняйте, если переносите данные из Compose |

Каждая переменная отсюда попадает во все юниты, поэтому флаги юнитов можно задавать здесь же с
префиксом `DH_`: `DH_LDAP_URL=ldaps://ldap.example.com` равносильно `--ldap-url`.

Для первой пробы без домена укажите `http://localhost:8080` и `ws://localhost:8080` и используйте
[port-forward](#6-открыть-доступ-пользователям).

## 3. Секреты

Создайте namespace и Secret `rehub-secrets` с этими ключами. Каждый генерируется один раз; тот же
`ZMQ_SECRET` нужно отдать провайдерам вне кластера.

```bash
kubectl apply -f namespace.yaml
kubectl -n rehub create secret generic rehub-secrets \
    --from-literal=STF_SECRET="$(openssl rand -hex 32)" \
    --from-literal=ZMQ_SECRET="$(openssl rand -hex 32)" \
    --from-literal=BASIC_AUTH_USERNAME=rehub \
    --from-literal=BASIC_AUTH_PASSWORD="$(openssl rand -hex 16)"
```

- `STF_SECRET` подписывает токены входа. Кто его знает, может войти под любым пользователем.
- `ZMQ_SECRET` шифрует шину между юнитами и провайдерами (CURVE).
- `BASIC_AUTH_USERNAME`, `BASIC_AUTH_PASSWORD` закрывают mock-вход по умолчанию, который пускает
  любого под любым пользователем. Браузер спросит их до страницы входа. Не нужны, когда
  `rehub-auth` работает с настоящим способом входа.

Сохраните копию в надёжном месте (менеджер паролей, Vault, SOPS). Если секреты у вас управляются
через External Secrets или Sealed Secrets, создайте Secret с тем же именем и ключами.

Пароли для входа (пароль bind в LDAP, client secret в OAuth) можно положить в тот же Secret:
каждый юнит читает все его ключи как переменные окружения.

## 4. Узлы с устройствами

Провайдер запускается только на узлах с меткой `rehub.io/devices=true`, не больше одного на узел.
Подключите устройства к этим машинам, затем:

```bash
kubectl label node lab-node-1 rehub.io/devices=true
kubectl label node lab-node-2 rehub.io/devices=true
```

Укажите в `provider.yaml` в `replicas` число узлов с меткой (сейчас там 1). Поды называются
`rehub-provider-0`, `rehub-provider-1` и так далее; это же имя провайдера в интерфейсе.

Под провайдера работает в сети узла, потому что каждое устройство занимает два порта из
12010-12100 на узле: один для экрана, второй для `adb connect`. Его контейнер `adbd`
привилегированный и монтирует `/dev/bus/usb` узла.

Устройств пока нет? Пропустите метки: под провайдера останется в `Pending`, а всё остальное
заработает.

## 5. Применить

```bash
kubectl apply -k deploy/k8s
kubectl -n rehub get pods -w
```

Через минуту-две все поды в состоянии `Running` и готовы:

```
rehub-api-...                    1/1   Running
rehub-app-...                    1/1   Running
rehub-auth-...                   1/1   Running
rehub-gateway-...                1/1   Running
rehub-mongo-0                    1/1   Running
rehub-processor-...              1/1   Running
rehub-provider-0                 2/2   Running
rehub-proxy-...                  1/1   Running
rehub-storage-plugin-apk-...     1/1   Running
rehub-storage-plugin-image-...   1/1   Running
rehub-storage-temp-...           1/1   Running
rehub-websocket-...              1/1   Running
```

`rehub-app` ждёт в `Init:0/2`, пока не поднимется MongoDB, затем инициализирует replica set и
базу. Другие юниты могут разок-другой перезапуститься, пока стартует MongoDB, это нормально.

После изменения `config.env` примените манифесты снова: kustomize даст ConfigMap новое имя, и поды,
которые его используют, перезапустятся сами.

## 6. Открыть доступ пользователям

Единственная точка входа это gateway: Service `rehub-gateway`, порт 80. TLS терминируется перед
ним.

**Первая проба со своего компьютера:**

```bash
kubectl -n rehub port-forward svc/rehub-gateway 8080:80
```

Откройте `http://localhost:8080` (при `REHUB_PUBLIC_URL=http://localhost:8080` и
`REHUB_SCREEN_WS_URL=ws://localhost:8080` в `config.env`).

**Через Ingress** (рекомендуется): скопируйте `ingress.example.yaml`, укажите хост,
`ingressClassName` и TLS-секрет и примените:

```bash
cp deploy/k8s/ingress.example.yaml ingress.yaml
# поправьте host, ingressClassName, secretName
kubectl -n rehub apply -f ingress.yaml
```

Пример написан для ingress-nginx с cert-manager. С другим контроллером сохраните суть: пропускать
WebSocket, разрешать загрузки до 2 ГБ и держать простаивающие соединения открытыми час (экраны
открыты всю сессию). Без cert-manager создайте TLS-секрет сами:

```bash
kubectl -n rehub create secret tls rehub-tls --cert=fullchain.pem --key=privkey.pem
```

**Через LoadBalancer**: поменяйте тип Service патчем (см. [overlay](#свои-изменения-отдельно-overlay))
и терминируйте TLS на балансировщике.

## 7. Проверить

```bash
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/                 # 200
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/auth/mock/       # 200
curl -o /dev/null -w '%{http_code}\n' https://farm.example.com/api/v1/devices   # 401: работает и ждёт входа
```

Откройте адрес в браузере. С mock-входом войдите как `administrator@fakedomain.com`, чтобы
получить права администратора. Подключите устройство, подтвердите на нём *Разрешить отладку по
USB* и проверьте:

```bash
kubectl -n rehub exec rehub-provider-0 -c adbd -- adb devices
kubectl -n rehub logs rehub-provider-0 -c provider --tail 50
```

## Свои изменения отдельно: overlay

Вместо правок в `deploy/k8s` заведите свою папку (в репозитории вашей инфраструктуры), которая
ссылается на него и перечисляет только отличия. Тогда обновления приходят через `git pull`.

```
farm/
  kustomization.yaml
  config.env
  ingress.yaml
```

```yaml
# farm/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../rehub/deploy/k8s     # или https://github.com/DaniilSmirnov/rehub//deploy/k8s?ref=v1.6.0
  - ingress.yaml
namespace: rehub
configMapGenerator:
  - name: rehub-config
    behavior: replace
    envs:
      - config.env
images:
  - name: ghcr.io/daniilsmirnov/rehub
    newTag: v1.6.0
patches:
  # Три узла с устройствами
  - target: {kind: StatefulSet, name: rehub-provider}
    patch: |
      - op: replace
        path: /spec/replicas
        value: 3
```

Применяйте через `kubectl apply -k farm/`. Примеры ниже это патчи для этого файла.

## Настоящий вход

По умолчанию `rehub-auth` работает с mock-входом: войти может любой, кто введёт e-mail. Замените
его до того, как давать адрес другим людям. Для LDAP добавьте пароль в Secret:

```bash
kubectl -n rehub patch secret rehub-secrets --type merge \
    -p '{"stringData":{"DH_LDAP_BIND_CREDENTIALS":"<пароль>"}}'
```

и замените аргументы патчем в overlay:

```yaml
patches:
  - target: {kind: Deployment, name: rehub-auth}
    patch: |
      - op: replace
        path: /spec/template/spec/containers/0/args
        value:
          - stf
          - auth
          - --strategy
          - ldap
          - --port
          - "3000"
          - --app-url
          - $(REHUB_PUBLIC_URL)
          - --secret
          - $(STF_SECRET)
          - --ldap-url
          - ldaps://ldap.example.com
          - --ldap-bind-dn
          - cn=rehub,ou=services,dc=example,dc=com
          - --ldap-search-dn
          - ou=people,dc=example,dc=com
          - --ldap-search-field
          - uid
```

и укажите `REHUB_AUTH_PATH=auth/ldap/` в `config.env`. OAuth2, OpenID и SAML настраиваются так же
(`--strategy oauth2` и `DH_OAUTH_CLIENT_SECRET` в Secret; адрес возврата
`<REHUB_PUBLIC_URL>/auth/oauth/callback`). Все способы: [Auth.md](../Auth.md).

## Удалённая отладка через adb connect

Интерфейс может показать для устройства `adb connect <хост>:<порт>`, чтобы разработчики работали с
ним со своего компьютера. Хост это IP узла (`--public-ip $(NODE_IP)` в `provider.yaml`), порт из
диапазона 12010-12100. Чтобы это работало:

- компьютеры пользователей должны доставать до IP узла на портах 12010-12100 (файрвол, security
  groups);
- если пользователи знают узлы по имени, а не по IP, замените `$(NODE_IP)` на имя патчем (тогда
  по StatefulSet на узел или DNS-имя, которое резолвится для каждого узла своё).

Экранам это не нужно: они идут через gateway.

## Устройства вне кластера

Машина, которая не является узлом (Mac с iPhone, хост в другом офисе), тоже может обслуживать
устройства через [`docker-compose-provider.yaml`](docker.ru.md#устройства-на-других-хостах) или
вручную запущенный провайдер. Для этого нужны:

1. Порт 7160 processor снаружи кластера. Добавьте Service в overlay:

   ```yaml
   apiVersion: v1
   kind: Service
   metadata:
     name: rehub-processor-external
   spec:
     type: LoadBalancer        # или NodePort
     selector:
       app.kubernetes.io/name: rehub-processor
     ports:
       - port: 7160
   ```

   и разрешите 7160 только с хостов-провайдеров (`loadBalancerSourceRanges` или файрвол).
2. Те же `STF_SECRET` и `ZMQ_SECRET`, что в `rehub-secrets`.
3. Для экранов через gateway: имя провайдера в map в `nginx.conf` и отдельный `location`, который
   проксирует на этот хост, либо экраны, которые хост-провайдер отдаёт сам через свой TLS. map в
   `nginx.conf` пропускает только `rehub-provider-N`.

## Go-агент устройств

Чтобы запустить Go-провайдер (`rehub-agent`, он уже есть в образе) вместо `stf provider`,
поменяйте аргументы контейнера провайдера:

```yaml
patches:
  - target: {kind: StatefulSet, name: rehub-provider}
    patch: |
      - op: replace
        path: /spec/template/spec/containers/1/args
        value:
          - rehub-agent
          - -name
          - $(POD_NAME)
          - -adb-host
          - 127.0.0.1
          - -cleanup=false
          - -connect-processor
          - tcp://rehub-processor:7160
          - -storage-url
          - http://rehub-storage-plugin-apk:3000/
          - -public-ip
          - $(NODE_IP)
          - -min-port
          - "12010"
          - -max-port
          - "12100"
          - -heartbeat-interval
          - "10000"
          - -screen-ws-url-pattern
          - $(REHUB_SCREEN_WS_URL)/d/$(POD_NAME)/<%= publicPort %>/
          - -secret
          - $(STF_SECRET)
          - -resources-root
          - /app
```

Подробности: [go-agent.md](../go-agent.md).

## Своя MongoDB

Чтобы использовать MongoDB, которая у вас уже есть (оператор, Atlas, managed-сервис): она должна
быть replica set. Уберите `mongo.yaml` из `resources` (в overlay: патч с `$patch: delete` для
StatefulSet и Service) и укажите её URI в `MONGODB_PORT_27017_TCP`, с пользователем и паролем, если
нужно. Уберите и init-контейнер `mongo-replica-set` у `rehub-app`: он настраивает только
встроенную MongoDB.

## Обновление

1. [Сделайте резервную копию базы](#резервные-копии-и-восстановление) и прочитайте заметки к
   релизу.
2. Поменяйте тег (`newTag` в `kustomization.yaml` или в overlay) и примените:

   ```bash
   kubectl apply -k deploy/k8s
   kubectl -n rehub rollout status deploy/rehub-app
   ```

Новый под `rehub-app` до старта запускает `stf migrate` в init-контейнере, так что база
обновляется первой. `rehub-proxy`, `rehub-processor` и
`rehub-storage-temp` заменяются со стратегией `Recreate`: короткая пауза в управлении устройствами
во время обновления ожидаема. Провайдеры вне кластера обновите до той же версии.

## Резервные копии и восстановление

```bash
kubectl -n rehub exec rehub-mongo-0 -- mongodump --archive --gzip --db stf > rehub-$(date +%F).gz
kubectl -n rehub exec -i rehub-mongo-0 -- mongorestore --archive --gzip --drop < rehub-2026-12-26.gz
```

Для регулярных копий запускайте первую команду из CronJob или вашей системы бэкапов; снимки томов
вашего хранилища тоже подходят. Переезд из Compose: сделайте копию
[командой для Compose](docker.ru.md#резервные-копии-и-восстановление) и восстановите её здесь.

## Масштабирование

- Можно несколько реплик: `rehub-app`, `rehub-auth`, `rehub-api`, `rehub-storage-plugin-apk`,
  `rehub-storage-plugin-image`. Реплики api делят расписание групп и по очереди рассылают события
  изменений (аренды в MongoDB), так что каждый переход брони случается один раз.
- Держите по одной: `rehub-proxy`, `rehub-processor` (провайдеры подключаются к одному адресу
  processor), `rehub-storage-temp` (файлы на томе ReadWriteOnce),
  `rehub-mongo`, `rehub-websocket`.
- Больше устройств: больше узлов с меткой и больше `replicas` у `rehub-provider`.

## Удаление

```bash
kubectl delete -k deploy/k8s
```

Это удаляет namespace со всем содержимым, включая тома и базу. Чтобы сохранить данные, сначала
сделайте резервную копию.

## Если что-то не работает

| Что видно | Причина и что делать |
|---|---|
| Поды в `CreateContainerConfigError` | Нет Secret `rehub-secrets` или в нём не хватает ключа: [Секреты](#3-секреты) |
| `rehub-provider-0` в `Pending` | Ни у одного узла нет метки `rehub.io/devices=true` или реплик больше, чем узлов с меткой |
| `rehub-provider-0` не создаётся с `violates PodSecurity` | С namespace сняли метку `pod-security.kubernetes.io/enforce: privileged` или политика кластера запрещает там привилегированные поды |
| Поды в `Pending` с `unbound PersistentVolumeClaims` | Нет StorageClass по умолчанию: укажите `storageClassName` в `mongo.yaml` и `storage.yaml` |
| `rehub-app` висит в `Init:0/2` | MongoDB не поднялась: `kubectl -n rehub logs rehub-app-... -c mongo-replica-set`, `kubectl -n rehub describe pod rehub-mongo-0` |
| `rehub-gateway` перезапускается с `host not found in upstream` | Он стартовал раньше, чем появились Service; восстановится сам. Если нет, проверьте `kubectl -n rehub get svc` |
| Страница входа перезагружается или уводит на другой хост | `REHUB_PUBLIC_URL` не совпадает с адресом в браузере |
| Экран чёрный | Откройте консоль браузера: должен подключиться `wss://.../d/rehub-provider-0/<порт>/`. 403 значит имя или порт вне списка разрешённых в gateway; 502 значит gateway не достаёт до узла на этом порту |
| В логах gateway `could not be resolved` для экранов | DNS кластера называется не `kube-dns.kube-system`: поправьте `resolver` в `nginx.conf`. Если вы развернули в другой namespace, поменяйте `rehub` и в `proxy_pass` для экранов |
| `exec format error` | Узел на ARM, а образ только amd64 |
| Устройства нет | `kubectl -n rehub exec rehub-provider-0 -c adbd -- adb devices`: `unauthorized` значит подтвердите запрос на телефоне |

Логи всех юнитов сразу:
`kubectl -n rehub logs -l app.kubernetes.io/part-of=rehub --all-containers --tail 20`.
