# stf

`stf` is the command-line entry point of rehub: every unit is a subcommand. This file is generated from `stf <command> --help`.

## Install

```sh
npm ci
npm run build
npm link
```

## Usage

```sh
stf --help
```

Help output:

```
Usage: stf <command> [options]

Commands:
  stf api                           Start an API unit.
  stf app                           Start an app unit.
  stf auth                          Start an auth unit with one or more login
                                    methods.
  stf appium-hub                    Start a WebDriver endpoint that runs Appium
                                    sessions on rehub devices.
  stf auth-ldap                     Start an LDAP auth unit.
  stf auth-mock                     Start a mock auth unit that accepts any
                                    user.
  stf auth-oauth2                   Start an OAuth 2.0 auth unit.
  stf auth-openid                   Start an OpenID auth unit.
  stf auth-saml2                    Start a SAML 2.0 auth unit.
  stf ios-device                    Start an ios device provider.
  stf tizen-device                  Start an tizen device unit.
  stf vnc-device                    Start a provider for a compatible VNC/RFB
                                    device.
  stf fake-device                   Start a device that answers device commands
                                    without any hardware (test stacks only).
  stf doctor                        Diagnose potential issues with your
                                    installation.
  stf local [serial..]              Start a complete local development
                                    environment.
  stf migrate                       Migrates the database to the latest version.
  stf migrate-to-mongo              Migrates the database to mongoDB.
  stf processor [name]              Start a processor unit.
  stf provider [serial..]           Start a provider unit.
  stf ios-provider [serial..]       Start an ios-provider unit.
  stf storage-plugin-apk            Start an APK storage plugin unit.
  stf storage-plugin-image          Start an image storage plugin unit.
  stf storage-s3                    Start an S3 storage unit.
  stf storage-temp                  Start a temp storage unit.
  stf proxy [name]                  Start a proxy unit.
  stf websocket                     Start a websocket unit.

Options:
  -h, --help     Show help.                                            [boolean]
  -V, --version  Show version number                                   [boolean]
```

## Available commands

* [api](#api)
* [app](#app)
* [auth](#auth)
* [appium-hub](#appium-hub)
* [auth-ldap](#auth-ldap)
* [auth-mock](#auth-mock)
* [auth-oauth2](#auth-oauth2)
* [auth-openid](#auth-openid)
* [auth-saml2](#auth-saml2)
* [ios-device](#ios-device)
* [tizen-device](#tizen-device)
* [vnc-device](#vnc-device)
* [fake-device](#fake-device)
* [doctor](#doctor)
* [local](#local)
* [migrate](#migrate)
* [migrate-to-mongo](#migrate-to-mongo)
* [processor](#processor)
* [provider](#provider)
* [ios-provider](#ios-provider)
* [storage-plugin-apk](#storage-plugin-apk)
* [storage-plugin-image](#storage-plugin-image)
* [storage-s3](#storage-s3)
* [storage-temp](#storage-temp)
* [proxy](#proxy)
* [websocket](#websocket)

### api

```sh
stf api --help
```

```
stf api

Start an API unit.

Options:
  -h, --help                Show help.                                 [boolean]
  -c, --connect-proxy       Proxy ROUTER endpoint(s) to connect to.
                                                              [array] [required]
  -p, --port                The port to bind to.        [number] [default: 7106]
  -s, --secret              The secret to use for auth JSON Web Tokens. Anyone
                            who knows this token can freely enter the system if
                            they want, so keep it safe.      [string] [required]
  -i, --ssid                The name of the session ID cookie.
                                                      [string] [default: "ssid"]
  -r, --storage-url         The URL to the storage unit.                [string]
      --allow-fake-devices  Enable GET /api/v1/devices/fake, which creates fake
                            devices in the database. For test environments only.
                                                      [boolean] [default: false]
  -V, --version             Show version number                        [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_` (e.g. `DH_PORT`).
```

### app

```sh
stf app --help
```

```
stf app

Start an app unit.

Options:
  -h, --help                  Show help.                               [boolean]
  -a, --auth-url              URL to the auth unit.          [string] [required]
  -p, --port                  The port to bind to.      [number] [default: 7105]
  -s, --secret                The secret to use for auth JSON Web Tokens. Anyone
                              who knows this token can freely enter the system
                              if they want, so keep it safe. [string] [required]
  -i, --ssid                  The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --user-profile-url      URL to an external user profile page.     [string]
  -w, --websocket-url         URL to the websocket unit.     [string] [required]
      --frame-ancestors       Origins that may show the app in a frame, e.g.
                              https://portal.example.com. Other sites cannot
                              frame it (clickjacking).     [array] [default: []]
      --additional-url, --au  URL to button near logo     [string] [default: ""]
  -V, --version               Show version number                      [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_APP_` (e.g. `STF_APP_AUTH_URL`).
```

### auth

```sh
stf auth --help
```

```
stf auth

Start an auth unit with one or more login methods.

Options:
  -h, --help                                Show help.                 [boolean]
      --strategy                            Login methods, comma-separated or
                                            repeated: ldap, mock, oauth2,
                                            openid, saml2. With several, /auth/
                                            shows a page to pick one; point the
                                            app's --auth-url at it.
                                                              [array] [required]
  -a, --app-url                             URL to the app unit.
                                                             [string] [required]
  -p, --port                                The port to bind to.
                                                        [number] [default: 7120]
  -s, --secret                              The secret to use for auth JSON Web
                                            Tokens. Anyone who knows this token
                                            can freely enter the system if they
                                            want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                                The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --support                             URL users can go to for support.
                                               [string] [default: "example.com"]
      --docsUrl                             URL of the documentation.
                                               [string] [default: "example.com"]
      --ldap-bind-credentials               LDAP bind credentials.      [string]
      --ldap-bind-dn                        LDAP bind DN.               [string]
      --ldap-search-class                   LDAP search objectClass.
                                                       [string] [default: "top"]
      --ldap-search-dn                      LDAP search DN.             [string]
      --ldap-search-field                   LDAP search field.          [string]
      --ldap-search-scope                   LDAP search scope.
                       [string] [choices: "sub", "base", "one"] [default: "sub"]
      --ldap-search-filter                  LDAP search filter.         [string]
  -t, --ldap-timeout                        LDAP timeout.
                                                        [number] [default: 1000]
  -u, --ldap-url                            URL to the LDAP server (e.g.
                                            `ldap://127.0.0.1`).        [string]
      --ldap-username-field                 LDAP username field.
                                                        [string] [default: "cn"]
      --ldap-privilege-mapping              LDAP group to privilege mapping in
                                            JSON format (e.g. '{"admin_group":"a
                                            dmin","user_group":"user"}').
                                                        [string] [default: "{}"]
      --basic-auth-password                 Basic auth password (if enabled).
                                                                        [string]
      --basic-auth-username                 Basic auth username (if enabled).
                                                                        [string]
      --use-basic-auth                      Whether to "secure" the login page
                                            with basic authentication. [boolean]
      --oauth-authorization-url             OAuth 2.0 authorization URL.[string]
      --oauth-token-url                     OAuth 2.0 token URL.        [string]
      --oauth-userinfo-url                  OAuth 2.0 user info URL.    [string]
      --oauth-client-id                     OAuth 2.0 client ID.        [string]
      --oauth-client-secret                 OAuth 2.0 client secret.    [string]
      --oauth-callback-url                  OAuth 2.0 callback URL.     [string]
      --oauth-scope                         Space-separated OAuth 2.0 scope.
                                                                        [string]
      --oauth-state                         Check the OAuth 2.0 state, which
                                            stops login CSRF. Turn it off with
                                            --no-oauth-state only for a provider
                                            that does not return the state.
                                                       [boolean] [default: true]
      --oauth-domain                        Optional email domain to allow
                                            authentication for, e.g.
                                            "example.org". Subdomains are
                                            allowed too.                [string]
      --openid-identifier-url               OpenID identifier URL.      [string]
      --openid-domain                       Only e-mail addresses of this domain
                                            (and its subdomains) may sign in.
                                                                        [string]
      --scopes                              Scopes to request the openid
                                            provider
                                                 [string] [default: "user_info"]
      --openid-client-id                    openid-connect clientId     [string]
      --openid-client-secret                openid-connect client secret[string]
      --saml-id-provider-entry-point-url    SAML 2.0 identity provider URL.
                                                                        [string]
      --saml-id-provider-issuer             SAML 2.0 identity provider issuer.
                                                                        [string]
      --saml-id-provider-cert-path          SAML 2.0 identity provider
                                            certificate file path.      [string]
      --saml-id-provider-callback-url       SAML 2.0 identity provider callback
                                            URL in the form of scheme://host[:po
                                            rt]/auth/saml/callback.     [string]
      --saml-id-provider-audience           SAML 2.0 audience expected in the
                                            assertions. Defaults to the issuer.
                                                                        [string]
      --saml-id-provider-want-assertions-s  Whether the identity provider must
      igned                                 sign the assertions. Negate with
                                            --no-saml-id-provider-want-assertion
                                            s-signed.  [boolean] [default: true]
      --saml-id-provider-want-authn-respon  Whether the identity provider must
      se-signed                             sign the authentication responses.
                                            Negate with --no-saml-id-provider-wa
                                            nt-authn-response-signed.
                                                       [boolean] [default: true]
  -V, --version                             Show version number        [boolean]

Each option can be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_` (e.g. `DH_STRATEGY`).
```

### appium-hub

```sh
stf appium-hub --help
```

```
stf appium-hub

Start a WebDriver endpoint that runs Appium sessions on rehub devices.

Options:
  -h, --help               Show help.                                  [boolean]
  -p, --port               The port to bind to.         [number] [default: 4723]
      --api-url            The rehub REST API, e.g.
                           https://rehub.example.com/api/v1. [string] [required]
      --appium-url         The Appium server that runs the sessions.
                                     [string] [default: "http://127.0.0.1:4724"]
      --adb-host           The ADB server that Appium uses; the hub connects the
                           devices to it.        [string] [default: "127.0.0.1"]
      --adb-port           The port of that ADB server. [number] [default: 5037]
      --system-port-start  The first port handed out to UiAutomator2 sessions as
                           appium:systemPort.           [number] [default: 8200]
      --system-port-count  How many such ports, which is also how many sessions
                           run at once.                  [number] [default: 100]
      --create-timeout     How long Appium may take to start a session, in
                           seconds.                      [number] [default: 600]
  -V, --version            Show version number                         [boolean]

Each option can be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_` (e.g. `DH_API_URL`).
```

### auth-ldap

```sh
stf auth-ldap --help
```

```
stf auth-ldap

Start an LDAP auth unit.

Options:
  -h, --help                    Show help.                             [boolean]
  -a, --app-url                 URL to the app unit.         [string] [required]
      --ldap-bind-credentials   LDAP bind credentials.                  [string]
      --ldap-bind-dn            LDAP bind DN.                           [string]
      --ldap-search-class       LDAP search objectClass.
                                                       [string] [default: "top"]
      --ldap-search-dn          LDAP search DN.              [string] [required]
      --ldap-search-field       LDAP search field.           [string] [required]
      --ldap-search-scope       LDAP search scope.
                       [string] [choices: "sub", "base", "one"] [default: "sub"]
      --ldap-search-filter      LDAP search filter.                     [string]
  -t, --ldap-timeout            LDAP timeout.           [number] [default: 1000]
  -u, --ldap-url                URL to the LDAP server (e.g.
                                `ldap://127.0.0.1`).         [string] [required]
      --ldap-username-field     LDAP username field.
                                             [string] [required] [default: "cn"]
      --ldap-privilege-mapping  LDAP group to privilege mapping in JSON format
                                (e.g.
                                '{"admin_group":"admin","user_group":"user"}').
                                                        [string] [default: "{}"]
  -p, --port                    The port to bind to.    [number] [default: 7120]
  -s, --secret                  The secret to use for auth JSON Web Tokens.
                                Anyone who knows this token can freely enter the
                                system if they want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                    The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --support, --sl           url which needed to access support      [string]
      --docsUrl, --du           url which needed to access docs         [string]
  -V, --version                 Show version number                    [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_AUTH_LDAP_` (e.g. `STF_AUTH_LDAP_SECRET`). Legacy environment variables
like LDAP_USERNAME_FIELD are still accepted, too, but consider them deprecated.
```

### auth-mock

```sh
stf auth-mock --help
```

```
stf auth-mock

Start a mock auth unit that accepts any user.

Options:
  -h, --help                 Show help.                                [boolean]
  -a, --app-url              URL to the app unit.            [string] [required]
      --basic-auth-password  Basic auth password (if enabled).          [string]
      --basic-auth-username  Basic auth username (if enabled).          [string]
  -p, --port                 The port to bind to.       [number] [default: 7120]
  -s, --secret               The secret to use for auth JSON Web Tokens. Anyone
                             who knows this token can freely enter the system if
                             they want, so keep it safe.     [string] [required]
  -i, --ssid                 The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --use-basic-auth       Whether to "secure" the login page with basic
                             authentication.                           [boolean]
      --support, --sl        url which needed to access support
                                               [string] [default: "example.com"]
      --docsUrl, --du        url which needed to access docs
                                               [string] [default: "example.com"]
  -V, --version              Show version number                       [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_` (e.g. `DH_SECRET`). With NODE_ENV=production the unit refuses to start
without --use-basic-auth. Legacy environment variables like BASIC_AUTH_USERNAME
are still accepted, too, but consider them deprecated.
```

### auth-oauth2

```sh
stf auth-oauth2 --help
```

```
stf auth-oauth2

Start an OAuth 2.0 auth unit.

Options:
  -h, --help                     Show help.                            [boolean]
  -a, --app-url                  URL to the app unit.        [string] [required]
      --oauth-authorization-url  OAuth 2.0 authorization URL.[string] [required]
      --oauth-token-url          OAuth 2.0 token URL.        [string] [required]
      --oauth-userinfo-url       OAuth 2.0 user info URL.    [string] [required]
      --oauth-client-id          OAuth 2.0 client ID.        [string] [required]
      --oauth-client-secret      OAuth 2.0 client secret.    [string] [required]
      --oauth-callback-url       OAuth 2.0 callback URL.     [string] [required]
      --oauth-scope              Space-separated OAuth 2.0 scope.
                                                             [string] [required]
      --oauth-state              Check the OAuth 2.0 state, which stops login
                                 CSRF. Turn it off with --no-oauth-state only
                                 for a provider that does not return the state.
                                                       [boolean] [default: true]
      --oauth-domain             Optional email domain to allow authentication
                                 for, e.g. "example.org". Subdomains are allowed
                                 too.                                   [string]
  -p, --port                     The port to bind to.   [number] [default: 7120]
  -s, --secret                   The secret to use for auth JSON Web Tokens.
                                 Anyone who knows this token can freely enter
                                 the system if they want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                     The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --support, --sl            url which needed to access support
                                               [string] [default: "example.com"]
      --docsUrl, --du            url which needed to access docs
                                               [string] [default: "example.com"]
  -V, --version                  Show version number                   [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_AUTH_OAUTH2_` (e.g. `STF_AUTH_OAUTH2_SECRET`). Legacy environment variables
like OAUTH_SCOPE are still accepted, too, but consider them deprecated.
```

### auth-openid

```sh
stf auth-openid --help
```

```
stf auth-openid

Start an OpenID auth unit.

Options:
  -h, --help                   Show help.                              [boolean]
  -a, --app-url                URL to the app unit.          [string] [required]
      --openid-identifier-url  OpenID identifier URL.        [string] [required]
      --openid-domain          Only e-mail addresses of this domain (and its
                               subdomains) may sign in.                 [string]
      --scopes                 Scopes to request the openid provider
                                                 [string] [default: "user_info"]
  -p, --port                   The port to bind to.     [number] [default: 7120]
  -s, --secret                 The secret to use for auth JSON Web Tokens.
                               Anyone who knows this token can freely enter the
                               system if they want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                   The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --openid-client-id       openid-connect clientId       [string] [required]
      --openid-client-secret   openid-connect client secret  [string] [required]
      --support, --sl          url which needed to access support
                                               [string] [default: "example.com"]
      --docsUrl, --du          url which needed to access docs
                                               [string] [default: "example.com"]
  -V, --version                Show version number                     [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_AUTH_OPENID_` (e.g. `STF_AUTH_OPENID_SECRET`). Legacy environment variables
like OPENID_IDENTIFIER_URL are still accepted, too, but consider them
deprecated.
```

### auth-saml2

```sh
stf auth-saml2 --help
```

```
stf auth-saml2

Start a SAML 2.0 auth unit.

Options:
  -h, --help                                Show help.                 [boolean]
  -a, --app-url                             URL to the app unit.
                                                             [string] [required]
  -p, --port                                The port to bind to.
                                                        [number] [default: 7120]
      --saml-id-provider-entry-point-url    SAML 2.0 identity provider URL.
                                                             [string] [required]
      --saml-id-provider-issuer             SAML 2.0 identity provider issuer.
                                                             [string] [required]
      --saml-id-provider-cert-path          SAML 2.0 identity provider
                                            certificate file path.
                                                             [string] [required]
      --saml-id-provider-callback-url       SAML 2.0 identity provider callback
                                            URL in the form of scheme://host[:po
                                            rt]/auth/saml/callback.
                                                             [string] [required]
      --saml-id-provider-audience           SAML 2.0 audience expected in the
                                            assertions. Defaults to the issuer.
                                                                        [string]
      --saml-id-provider-want-assertions-s  Whether the identity provider must
      igned                                 sign the assertions. Negate with
                                            --no-saml-id-provider-want-assertion
                                            s-signed.  [boolean] [default: true]
      --saml-id-provider-want-authn-respon  Whether the identity provider must
      se-signed                             sign the authentication responses.
                                            Negate with --no-saml-id-provider-wa
                                            nt-authn-response-signed.
                                                       [boolean] [default: true]
  -s, --secret                              The secret to use for auth JSON Web
                                            Tokens. Anyone who knows this token
                                            can freely enter the system if they
                                            want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                                The name of the session ID cookie.
                                                      [string] [default: "ssid"]
      --support, --sl                       url which needed to access support
                                               [string] [default: "example.com"]
      --docsUrl, --du                       url which needed to access docs
                                               [string] [default: "example.com"]
  -V, --version                             Show version number        [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_AUTH_SAML2_` (e.g. `STF_AUTH_SAML2_SECRET`). Legacy environment variables
like SAML_ID_PROVIDER_ISSUER are still accepted, too, but consider them
deprecated.
```

### ios-device

```sh
stf ios-device --help
```

```
stf ios-device

Start an ios device provider.

Options:
  -h, --help                       Show help.                          [boolean]
      --device-name                                       [string] [default: ""]
      --cleanup                    Attempt to reset the device between uses by
                                   uninstallingapps, resetting accounts and
                                   clearing caches. Does not do a perfect job
                                   currently. Negate with --no-cleanup.
                                                       [boolean] [default: true]
  -p, --connect-processor          Processor ZeroMQ ROUTER endpoint to connect
                                   to.                        [array] [required]
      --connect-url-pattern        Public WDA API URL pattern
                                [string] [default: "${publicIp}:${connectPort}"]
  -t, --group-timeout              Timeout in seconds for automatic release of
                                   inactive devices.     [number] [default: 900]
      --heartbeat-interval         Send interval in milliseconds for heartbeat
                                   messages.           [number] [default: 10000]
      --lock-rotation              Whether to lock rotation when devices are
                                   being used. Otherwise changing device
                                   orientation may not always work due to
                                   sensitive sensors quickly or immediately
                                   reverting it back to the physical
                                   orientation.                        [boolean]
  -n, --provider                   Name of the provider.     [string] [required]
      --public-ip                  The IP or hostname to use in URLs.
                                                             [string] [required]
      --screen-jpeg-quality        The JPG quality to use for the screen.
                                                          [number] [default: 80]
      --screen-ping-interval       The interval at which to send ping messages
                                   to keep the screen WebSocket alive.
                                                       [number] [default: 30000]
      --screen-port                Port allocated to the screen WebSocket.
                                                             [number] [required]
      --screen-reset               Go back to home screen and reset screen
                                   rotation when user releases device. Negate
                                   with --no-screen-reset.
                                                       [boolean] [default: true]
      --screen-ws-url-pattern      The URL pattern to use for the screen
                                   WebSocket.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
      --serial                     The USB serial number of the device.
                                                             [string] [required]
  -r, --storage-url                The URL to the storage unit.
                                                             [string] [required]
      --wda-path                   Full path for WebDriverAgent repository to
                                   build upon           [string] [default: null]
      --wda-host                   iOS device host ip address where WDA is
                                   started.                  [string] [required]
      --wda-port                   The port the WDA should run et.
                                                        [number] [default: 8100]
      --mjpeg-port                 The port the WDA mjpeg is started.
                                             [number] [required] [default: 9001]
      --host                       Provider hostname.
                                      [string] [required] [default: "127.0.0.1"]
      --esp-32-path                Path to ESP32 serial device
                                                        [string] [default: null]
      --silent                     Expose devices by direct provider/serial link
                                   without registering them in MongoDB.
                                                      [boolean] [default: false]
      --silent-allowed-email       Email allowed to access a silent device
                                   (repeatable; empty allows all authenticated
                                   users).                 [array] [default: []]
      --secret                     The secret to use for auth JSON Web Tokens.
                                   Anyone who knows this token can freely enter
                                   the system if they want, so keep it safe.
                                                             [string] [required]
      --wda-bundle-id              WDA Bundle ID
                  [string] [required] [default: "com.dhub.WebDriverAgentRunner"]
      --connect-port               Port allocated to wda connections.
                                                             [number] [required]
      --is-simulator               Define ios device type              [boolean]
      --ios-backend                How to drive real iPhones: xcode (macOS:
                                   Xcode and idb) or go-ios (experimental, works
                                   on Linux: go-ios starts a WebDriverAgent
                                   runner already installed on the iPhone). See
                                   doc/ios-docs/ios-linux.md.
                                 [choices: "xcode", "go-ios"] [default: "xcode"]
      --go-ios-path                The go-ios executable, for --ios-backend
                                   go-ios.             [string] [default: "ios"]
      --wda-test-runner-bundle-id  Bundle ID of the installed WDA test runner,
                                   for --ios-backend go-ios (default:
                                   <wda-bundle-id>.xctrunner).          [string]
      --wda-xctest-config          XCTest bundle of the WDA runner, for
                                   --ios-backend go-ios.
                               [string] [default: "WebDriverAgentRunner.xctest"]
      --disable-logs-over-wire     Disable sending logs over wire
                                                      [boolean] [default: false]
  -V, --version                    Show version number                 [boolean]
```

### tizen-device

```sh
stf tizen-device --help
```

```
stf tizen-device

Start an tizen device unit.

Options:
  -h, --help                   Show help.                              [boolean]
      --device-name            Device name.                             [string]
      --serial                 The serial number of the device.         [string]
  -n, -n, --provider           Name of the provider.         [string] [required]
  -r, --storage-url            The URL to the storage unit.
                                    [string] [default: "http://localhost:7100/"]
      --public-ip              The IP or hostname to use in URLs.
                                                             [string] [required]
      --public-port            Port of webinspector plugin server.
                                                             [number] [required]
  -p, --connect-processor      Processor ZeroMQ ROUTER endpoint to connect to.
                                                              [array] [required]
      --connect-url-pattern    Public SDB API URL pattern
                                [string] [default: "${publicIp}:${connectPort}"]
  -t, --group-timeout          Timeout in seconds for automatic release of
                               inactive devices.         [number] [default: 900]
      --heartbeat-interval     Send interval in milliseconds for heartbeat
                               messages.               [number] [default: 10000]
      --ping-frequency         Checking the sdb connection of the Tizen device.
                               1 ping per N heartbeat messages. 0 - no ping.
                                                           [number] [default: 0]
      --device-host            Device host.
                                      [string] [required] [default: "127.0.0.1"]
      --device-port            Device port  [number] [required] [default: 26101]
      --app-inspect-port       Tizen web inspector port of the running
                               application.            [number] [default: 18101]
      --update-ws-url-pattern  The URL pattern to use for ws update server.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
      --connect-port           Port allocated to sdb connections.
                                                             [number] [required]
  -V, --version                Show version number                     [boolean]
```

### vnc-device

```sh
stf vnc-device --help
```

```
stf vnc-device

Start a provider for a compatible VNC/RFB device.

Options:
  -h, --help                             Show help.                    [boolean]
      --cleanup                                       [boolean] [default: false]
      --screen-reset                                  [boolean] [default: false]
  -p, --connect-processor                Processor ZeroMQ ROUTER endpoint to
                                         connect to.          [array] [required]
      --connect-url-pattern              The URL pattern to use for `adb
                                         connect`.
                                [string] [default: "${publicIp}:${connectPort}"]
  -t, --group-timeout                    Timeout in seconds for automatic
                                         release of inactive devices.
                                                         [number] [default: 900]
      --heartbeat-interval               Send interval in milliseconds for
                                         heartbeat messages.
                                                       [number] [default: 10000]
      --lock-rotation                    Whether to lock rotation when devices
                                         are being used. Otherwise changing
                                         device orientation may not always work
                                         due to sensitive sensors quickly or
                                         immediately reverting it back to the
                                         physical orientation.         [boolean]
  -n, --provider                         Name of the provider.
                                                             [string] [required]
      --public-ip                        The IP or hostname to use in URLs.
                                                             [string] [required]
      --screen-jpeg-quality              The JPG quality to use for the screen.
                                                          [number] [default: 80]
      --screen-ping-interval             The interval at which to send ping
                                         messages to keep the screen WebSocket
                                         alive.        [number] [default: 30000]
      --screen-port                      Port allocated to the screen WebSocket.
                                                             [number] [required]
      --screen-ws-url-pattern            The URL pattern to use for the screen
                                         WebSocket.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
      --serial                           Unique stable identifier of the VNC
                                         device.             [string] [required]
  -r, --storage-url                      The URL to the storage unit.
                                                             [string] [required]
      --vnc-port                         The port where vnc is started.
                                                        [number] [default: 5900]
      --device-url, --vnc-host           VNC server hostname or IP address
                                         (including IPv6).
                                      [string] [required] [default: "127.0.0.1"]
      --device-name                      Device name
                                        [string] [default: "Generic VNC Device"]
      --device-os                        Device os
                                                [string] [default: "VNC Device"]
      --device-password, --vnc-password  VNC password. Omit for servers without
                                         authentication.                [string]
      --device-type                      device type   [string] [default: "VNC"]
      --vnc-connect-timeout              VNC handshake timeout in milliseconds.
                                                       [number] [default: 10000]
      --vnc-max-fps                      Maximum JPEG frame rate.
                                                          [number] [default: 15]
      --secret                           JWT secret shared with the API and
                                         WebSocket units.    [string] [required]
      --host                             Provider hostname.
                                      [string] [required] [default: "127.0.0.1"]
  -V, --version                          Show version number           [boolean]
```

### fake-device

```sh
stf fake-device --help
```

```
stf fake-device

Start a device that answers device commands without any hardware (test stacks
only).

Options:
  -h, --help                  Show help.                               [boolean]
  -p, --connect-processor     Processor ROUTER endpoint to connect to.
                                                              [array] [required]
      --serial                The serial of the device.      [string] [required]
  -n, --provider              The name of the provider the device claims.
                                             [string] [default: "fake-provider"]
      --model                 The model the device reports.
                                          [string] [default: "fake-live-device"]
      --public-ip             The address its remote connect URL names.
                                                 [string] [default: "127.0.0.1"]
      --connect-port          The port its remote connect URL names; nothing
                              listens there.            [number] [default: 7399]
  -t, --group-timeout         Timeout in seconds for automatic release of
                              inactive devices.          [number] [default: 900]
      --heartbeat-interval    Send interval in milliseconds for heartbeat
                              messages.                [number] [default: 10000]
      --provider-control      Also answer connection diagnostics as the provider
                              of the device.          [boolean] [default: false]
      --silent                Be a silent device.     [boolean] [default: false]
      --silent-allowed-email  Users who may see the silent device.
                                                           [array] [default: []]
  -V, --version               Show version number                      [boolean]
```

### doctor

```sh
stf doctor --help
```

```
stf doctor

Diagnose potential issues with your installation.

Options:
  -h, --help     Show help.                                            [boolean]
  -V, --version  Show version number                                   [boolean]
```

### local

```sh
stf local --help
```

```
stf local [serial..]

Start a complete local development environment.

Positionals:
  serial  Only use devices with these serial numbers.      [array] [default: []]

Options:
  -h, --help                       Show help.                          [boolean]
      --adb-host                   The ADB server host.
                                                 [string] [default: "127.0.0.1"]
      --adb-port                   The ADB server port. [number] [default: 5037]
      --adb-autostart              Automatically (re)start the ADB server if it
                                   is down or crashes. Only works when the ADB
                                   server runs on this host. Disabled by
                                   default.           [boolean] [default: false]
      --adb-path                   Path to the adb binary used by
                                   --adb-autostart. Defaults to looking up `adb`
                                   in PATH.            [string] [default: "adb"]
      --idle-device-reconnect      Force a reconnect of a device after it has
                                   been idle (not in use) for the specified
                                   number of minutes. 0 disables the feature.
                                                           [number] [default: 0]
      --ios-host                   The Ios server host.
                                                 [string] [default: "127.0.0.1"]
      --ios-port                   The Ios server port. [number] [default: 5555]
  -R, --allow-remote               Whether to allow remote devices in STF.
                                   Highly unrecommended due to almost
                                   unbelievable slowness on the ADB side and
                                   duplicate device issues when used locally
                                   while having a cable connected at the same
                                   time.                               [boolean]
      --api-port                   The port the api unit should run at.
                                                        [number] [default: 7106]
      --app-port                   The port the app unit should run at.
                                                        [number] [default: 7105]
      --app-url                    Publicly accessible URL to the app unit.
                                                                        [string]
      --auth-options               JSON array of options to pass to the auth
                                   unit.                [string] [default: "[]"]
      --auth-port                  The port the auth unit should run at.
                                                        [number] [default: 7120]
      --auth-secret                The secret to use for auth JSON Web Tokens.
                                   Anyone who knows this token can freely enter
                                   the system if they want, so keep it safe.
                                             [string] [default: "kute kittykat"]
      --auth-type                  The type of auth unit to start.
       [string] [choices: "mock", "ldap", "oauth2", "saml2", "openid"] [default:
                                                                         "mock"]
  -a, --auth-url                   URL to the auth unit.                [string]
      --bind-proxy-router          The address to bind the proxy ZeroMQ ROUTER
                                   endpoint to (the single public entrypoint for
                                   all app-side units). NOTE: must not collide
                                   with the websocket HTTP port (7110) — 7150 is
                                   used here.
                                      [string] [default: "tcp://127.0.0.1:7150"]
      --bind-processor-router      The address to bind the processor
                                   device-facing ZeroMQ ROUTER endpoint to
                                   (providers/devices connect here).
                                      [string] [default: "tcp://127.0.0.1:7160"]
      --cleanup                    Attempt to reset the device between uses by
                                   uninstallingapps, resetting accounts and
                                   clearing caches. Does not do a perfect job
                                   currently. Negate with --no-cleanup.
                                                       [boolean] [default: true]
      --cleanup-disable-bluetooth  Whether to disable Bluetooth during cleanup.
                                                      [boolean] [default: false]
      --cleanup-bluetooth-bonds    Whether to remove Bluetooth bonds during
                                   cleanup.           [boolean] [default: false]
      --cleanup-folder             Folder on the device whose contents are
                                   removed during cleanup, e.g.
                                   "--cleanup-folder /sdcard/Download
                                   /data/local/tmp". Can be given several times.
                                   System folders are refused.
                                                           [array] [default: []]
  -t, --group-timeout              Timeout in seconds for automatic release of
                                   inactive devices.     [number] [default: 900]
      --auto-restore-owner         Keep a device for the same user whenever it
                                   disappears while in use (for example, to
                                   reboot), and hand it back when it returns.
                                   Off by default.    [boolean] [default: false]
      --lock-rotation              Whether to lock rotation when devices are
                                   being used. Otherwise changing device
                                   orientation may not always work due to
                                   sensitive sensors quickly or immediately
                                   reverting it back to the physical
                                   orientation.                        [boolean]
      --mute-master                Whether to mute master volume.
                        [choices: "always", "inuse", "never"] [default: "never"]
  -p, --port, --poorxy-port        The port STF should run at.
                                                        [number] [default: 7100]
      --provider                   An easily identifiable name for the UI and/or
                                   log output.          [string] [default: "vm"]
      --provider-ios               An easily identifiable name for the UI and/or
                                   log output.      [string] [default: "vm-ios"]
      --provider-enable-api        Start the provider HTTP API for connecting
                                   remote ADB devices on demand.
                                                      [boolean] [default: false]
      --provider-api-port          Port the provider API listens on.
                                                        [number] [default: 7130]
      --provider-max-port          Highest port number for device workers to
                                   use.                 [number] [default: 7700]
      --provider-min-port          Lowest port number for device workers to use.
                                                        [number] [default: 7400]
      --public-ip                  The IP or hostname to use in URLs.
                                                 [string] [default: "localhost"]
      --screen-reset               Go back to home screen and reset screen
                                   rotation when user releases device. Negate
                                   with --no-screen-reset.
                                                       [boolean] [default: true]
      --screen-ws-url-pattern      Publicly accessible URL pattern to use for
                                   the screen WebSocket.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
      --storage-options            JSON array of options to pass to the storage
                                   unit.                [string] [default: "[]"]
      --storage-plugin-apk-port    The port the storage-plugin-apk unit should
                                   run at.              [number] [default: 7104]
      --storage-plugin-image-port  The port the storage-plugin-image unit should
                                   run at.              [number] [default: 7103]
      --storage-port               The port the storage unit should run at.
                                                        [number] [default: 7102]
      --storage-type               The type of storage unit to start.
                              [string] [choices: "temp", "s3"] [default: "temp"]
      --user-profile-url           URL to external user profile page    [string]
      --vnc-initial-size           The initial size to use for the experimental
                                   VNC server.     [string] [default: "600x800"]
      --websocket-port             The port the websocket unit should run at.
                                                        [number] [default: 7110]
      --allow-fake-devices         Enable GET /api/v1/devices/fake in the api
                                   unit. For test environments only.
                                                      [boolean] [default: false]
      --need-scrcpy                Stream Android screens as H.264 with scrcpy
                                   instead of JPEG frames with minicap.
                                                      [boolean] [default: false]
      --wda-host                   iOS device host ip address where WDA is
                                   started.  [string] [default: "192.168.88.78"]
      --wda-port                   The port the WDA should run et.
                                                       [number] [default: 20001]
      --mjpeg-port                 The port the WDA mjpeg is started.
                                                       [number] [default: 20002]
      --udid-storage               The path for ip information of devoces
                                                       [string] [default: false]
      --websocket-url              Publicly accessible URL to the websocket
                                   unit.                                [string]
      --url-without-adb-port       If there isnt adbPort in DB use baseUrl.
                                                       [boolean] [default: true]
      --without-provider           Start without provider unit
                                                      [boolean] [default: false]
      --without-poorxy             Start without poorxy unit
                                                      [boolean] [default: false]
  -V, --version                    Show version number                 [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_` (e.g. `DH_ALLOW_REMOTE`).
```

### migrate

```sh
stf migrate --help
```

```
stf migrate

Migrates the database to the latest version.

Options:
  -h, --help     Show help.                                            [boolean]
  -V, --version  Show version number                                   [boolean]
```

### migrate-to-mongo

```sh
stf migrate-to-mongo --help
```

```
stf migrate-to-mongo

Migrates the database to mongoDB.

Options:
  -h, --help     Show help.                                            [boolean]
  -V, --version  Show version number                                   [boolean]
```

### processor

```sh
stf processor --help
```

```
stf processor [name]

Start a processor unit.

Options:
  -h, --help                       Show help.                          [boolean]
  -p, --connect-proxy              Proxy ZeroMQ DEALER endpoint to connect to.
                                                              [array] [required]
  -r, --bind-router                The address to bind the device-facing ZeroMQ
                                   ROUTER endpoint to.
                                              [string] [default: "tcp://*:7160"]
      --name                       An easily identifiable name for log output
                                   and the DEALER routing id.
                                                        [string] [default: "vm"]
      --heartbeat-timeout          How long to wait for a heartbeat (in
                                   milliseconds) until marking a device absent.
                                                       [number] [default: 30000]
      --public-ip, --pi            Defined public ip for stf
                                                 [string] [default: "localhost"]
      --auto-restore-owner         Keep a device for the same user whenever it
                                   disappears while in use (for example, to
                                   reboot), and hand it back when it returns
                                   within two minutes. Off by default: a device
                                   that disappears is released. Set it the same
                                   way on every processor.
                                                      [boolean] [default: false]
      --quarantine-min-battery     Take a device out of automatic selection
                                   (/autotests, booking by amount) while its
                                   battery is below this percent; it returns at
                                   10 points above. 0 turns the rule off.
                                                          [number] [default: 10]
      --quarantine-max-temp        Take a device out of automatic selection
                                   while its battery is hotter than this
                                   (degrees Celsius); it returns at 5 degrees
                                   below. 0 turns the rule off.
                                                          [number] [default: 50]
      --notify-webhook-url         POST a JSON event to this URL on device
                                   events (quarantine, disconnect).     [string]
      --notify-webhook-secret      Sign webhook bodies with HMAC-SHA256 using
                                   this secret (X-Rehub-Signature header).
                                                                        [string]
      --notify-slack-webhook-url   Slack incoming webhook URL for device events.
                                                                        [string]
      --notify-telegram-bot-token  Telegram bot token for device events; needs
                                   --notify-telegram-chat-id.           [string]
      --notify-telegram-chat-id    Telegram chat to send device events to.
                                                                        [string]
      --notify-events              Only send these events (default: all):
                                   device.quarantined, device.quarantine_lifted,
                                   device.lost_in_use, device.absent.    [array]
      --notify-public-url          Public address of the UI, for links in
                                   notifications (e.g.
                                   https://rehub.example.org).          [string]
  -V, --version                    Show version number                 [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_PROCESSOR_` (e.g. `DH_PROCESSOR_CONNECT_PROXY`).
```

### provider

```sh
stf provider --help
```

```
stf provider [serial..]

Start a provider unit.

Positionals:
  serial                                                   [array] [default: []]

Options:
  -h, --help                       Show help.                          [boolean]
      --adb-host                   The ADB server host.
                                                 [string] [default: "127.0.0.1"]
      --adb-port                   The ADB server port. [number] [default: 5037]
      --adb-autostart              Automatically (re)start the ADB server if it
                                   is down or crashes. Only works when the ADB
                                   server runs on this host. Disabled by
                                   default.           [boolean] [default: false]
      --adb-path                   Path to the adb binary used by
                                   --adb-autostart. Defaults to looking up `adb`
                                   in PATH.            [string] [default: "adb"]
      --idle-device-reconnect      Force a reconnect of a device after it has
                                   been idle (not in use) for the specified
                                   number of minutes. 0 disables the feature.
                                                           [number] [default: 0]
  -R, --allow-remote               Whether to allow remote devices in STF.
                                   Highly unrecommended due to almost
                                   unbelievable slowness on the ADB side and
                                   duplicate device issues when used locally
                                   while having a cable connected at the same
                                   time.                               [boolean]
      --boot-complete-timeout      How long to wait for boot to complete during
                                   device setup.       [number] [default: 60000]
      --cleanup                    Attempt to reset the device between uses by
                                   uninstallingapps, resetting accounts and
                                   clearing caches. Does not do a perfect job
                                   currently.          [boolean] [default: true]
      --cleanup-disable-bluetooth  Whether to disable Bluetooth during cleanup.
                                                      [boolean] [default: false]
      --cleanup-bluetooth-bonds    Whether to remove Bluetooth bonds during
                                   cleanup.           [boolean] [default: false]
      --cleanup-clear-packages     Packages whose data is cleared (pm clear)
                                   during cleanup, e.g.
                                   "--cleanup-clear-packages
                                   com.android.chrome". System packages are
                                   refused.                [array] [default: []]
      --cleanup-reset-settings     Whether to reset font size, animation scales
                                   and rotation during cleanup.
                                                      [boolean] [default: false]
      --cleanup-reboot-every       Reboot the device after every this many
                                   sessions as part of cleanup. 0 never.
                                                           [number] [default: 0]
      --emulator-avd               Android emulator (AVD name) to start and keep
                                   running; give it several times for several
                                   emulators. Each runs headless and read-only
                                   on its own console port from 5554 on, so it
                                   shows up as emulator-5554, emulator-5556 and
                                   so on.                  [array] [default: []]
      --emulator-binary            The emulator binary.
                                                  [string] [default: "emulator"]
      --emulator-args              More arguments for every emulator, e.g. "-gpu
                                   swiftshader_indirect -memory 2048".
                                                          [string] [default: ""]
      --emulator-reset-on-release  Restart an emulator from its clean state each
                                   time a user releases it.
                                                       [boolean] [default: true]
      --cleanup-folder             Folder on the device whose contents are
                                   removed during cleanup, e.g.
                                   "--cleanup-folder /sdcard/Download
                                   /data/local/tmp". Can be given several times.
                                   System folders are refused.
                                                           [array] [default: []]
  -p, --connect-processor          Processor ZeroMQ ROUTER endpoint the forked
                                   devices connect to.        [array] [required]
      --connect-url-pattern        The URL pattern to use for `adb connect`.
                                 [string] [default: "${publicIp}:${publicPort}"]
  -t, --group-timeout              Timeout in seconds for automatic release of
                                   inactive devices.     [number] [default: 900]
      --heartbeat-interval         Send interval in milliseconds for heartbeat
                                   messages.           [number] [default: 10000]
      --lock-rotation              Whether to lock rotation when devices are
                                   being used. Otherwise changing device
                                   orientation may not always work due to
                                   sensitive sensors quickly or immediately
                                   reverting it back to the physical
                                   orientation.       [boolean] [default: false]
      --max-port                   Highest port number for device workers to
                                   use.                 [number] [default: 7700]
      --min-port                   Lowest port number for device workers to use.
                                                        [number] [default: 7400]
      --mute-master                Whether to mute master volume.
                        [choices: "always", "inuse", "never"] [default: "never"]
  -n, --name                       An easily identifiable name for the UI and/or
                                   log output.          [string] [default: "vm"]
      --public-ip                  The IP or hostname to use in URLs.
                                                 [string] [default: "192.0.2.2"]
      --screen-frame-rate          The frame rate (frames/s) to be used for
                                   screen transport on the network. Float value
                                   must be > 0.0 otherwise the default behavior
                                   is kept                [number] [default: 20]
      --screen-jpeg-quality        The JPG quality to use for the screen.
                                                          [number] [default: 80]
      --screen-grabber             The tool to be used for screen capture. Value
                                   must be either: minicap-bin (default) or
                                   minicap-apk [string] [default: "minicap-bin"]
      --screen-ping-interval       The interval at which to send ping messages
                                   to keep the screen WebSocket alive.
                                                       [number] [default: 30000]
      --screen-reset               Go back to home screen and reset screen
                                   rotation when user releases device.
                                                       [boolean] [default: true]
      --screen-ws-url-pattern      The URL pattern to use for the screen
                                   WebSocket.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
  -r, --storage-url                The URL to the storage unit.
                                                             [string] [required]
      --vnc-initial-size           The initial size to use for the experimental
                                   VNC server.     [string] [default: "600x800"]
      --need-scrcpy                Stream the screen as H.264 with scrcpy
                                   instead of JPEG frames with minicap. Falls
                                   back to minicap when scrcpy cannot start.
                                   Needs WebCodecs in the browser.
                                                      [boolean] [default: false]
      --scrcpy-bit-rate            Video bit rate (bits/s) of the scrcpy screen
                                   stream at screen quality 80, the highest in
                                   the UI; lower qualities scale it down.
                                                     [number] [default: 4000000]
      --vnc-port                   Port allocated to VNC connections.
                                             [number] [required] [default: 5900]
      --device-name                Device name            [string] [default: ""]
      --device-type                Device type     [string] [default: "Android"]
      --host                       Provider hostname.
                                      [string] [required] [default: "127.0.0.1"]
      --url-without-adb-port       If there isnt adbPort in DB use baseUrl.
                                                       [boolean] [default: true]
      --device-code                device pin or graph code needed for device
                                   unlock             [string] [default: "0000"]
      --silent                     Expose devices by direct provider/serial link
                                   without registering them in MongoDB.
                                                      [boolean] [default: false]
      --silent-allowed-email       Email allowed to access a silent device
                                   (repeatable; empty allows all authenticated
                                   users).                 [array] [default: []]
      --secret                     The secret to use for auth JSON Web Tokens.
                                   Anyone who knows this token can freely enter
                                   the system if they want, so keep it safe.
                                                             [string] [required]
      --disable-logs-over-wire     Disable sending logs over wire
                                                      [boolean] [default: false]
      --enable-api                 Start the HTTP API for connecting remote ADB,
                                   VNC and Tizen devices on demand.
                                                      [boolean] [default: false]
      --api-host                   Address the provider API listens on.
                                                 [string] [default: "127.0.0.1"]
      --api-token                  Bearer token for the provider API. Required
                                   outside loopback.                    [string]
      --api-port                   Port the provider API listens on.
                                                        [number] [default: 7130]
      --api-recovery-timeout       Seconds an API device may stay offline or
                                   without a working device process before it is
                                   disconnected.          [number] [default: 30]
  -V, --version                    Show version number                 [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_PROVIDER_` (e.g. `STF_PROVIDER_NAME`).
```

### ios-provider

```sh
stf ios-provider --help
```

```
stf ios-provider [serial..]

Start an ios-provider unit.

Positionals:
  serial                                                   [array] [default: []]

Options:
  -h, --help                       Show help.                          [boolean]
      --usbmux-path                Path to usbmux sock file. (note: doesnt do
                                   anything at the moment)
                                          [string] [default: "/var/run/usbmuxd"]
      --wda-path                   Full path for WebDriverAgent repository to
                                   build upon           [string] [default: null]
      --cleanup                    Attempt to reset the device between uses by
                                   uninstallingapps, resetting accounts and
                                   clearing caches. Does not do a perfect job
                                   currently.          [boolean] [default: true]
      --port-range-min             Min port for forwarding to the ios device
                                                        [number] [default: 8100]
      --port-range-max             Max port for forwarding to the ios device
                                                        [number] [default: 8200]
      --screen-ws-range-min        Min port for screen websocket.
                                                       [number] [default: 18000]
      --screen-ws-range-max        Max port for screen websocket
                                                       [number] [default: 18100]
      --wda-range-min              Min wda public port.[number] [default: 18200]
      --wda-range-max              Max wda public port [number] [default: 18300]
  -p, --connect-processor          Processor ZeroMQ ROUTER endpoint the forked
                                   ios-devices connect to.    [array] [required]
      --connect-url-pattern        The URL pattern to use for `adb connect`.
                                 [string] [default: "${publicIp}:${publicPort}"]
  -t, --group-timeout              Timeout in seconds for automatic release of
                                   inactive devices.     [number] [default: 900]
      --heartbeat-interval         Send interval in milliseconds for heartbeat
                                   messages.           [number] [default: 10000]
      --lock-rotation              Whether to lock rotation when devices are
                                   being used. Otherwise changing device
                                   orientation may not always work due to
                                   sensitive sensors quickly or immediately
                                   reverting it back to the physical
                                   orientation.                        [boolean]
  -n, --provider                   Name of the provider.     [string] [required]
      --public-ip                  The IP or hostname to use in URLs.
                                                             [string] [required]
      --screen-jpeg-quality        The JPG quality to use for the screen.
                                                          [number] [default: 80]
      --screen-ping-interval       The interval at which to send ping messages
                                   to keep the screen WebSocket alive.
                                                       [number] [default: 30000]
      --screen-reset               Go back to home screen and reset screen
                                   rotation when user releases device.
                                                       [boolean] [default: true]
      --screen-ws-url-pattern      The URL pattern to use for the screen
                                   WebSocket.
                            [string] [default: "ws://${publicIp}:${publicPort}"]
  -r, --storage-url                The URL to the storage unit.
                                                             [string] [required]
      --host                       Provider hostname.
                                      [string] [required] [default: "127.0.0.1"]
      --silent                     Expose devices by direct provider/serial link
                                   without registering them in MongoDB.
                                                      [boolean] [default: false]
      --silent-allowed-email       Email allowed to access a silent device
                                   (repeatable; empty allows all authenticated
                                   users).                 [array] [default: []]
      --secret                     The secret to use for auth JSON Web Tokens.
                                   Anyone who knows this token can freely enter
                                   the system if they want, so keep it safe.
                                                             [string] [required]
      --ios-backend                How to drive real iPhones: xcode (macOS:
                                   Xcode and idb) or go-ios (experimental, works
                                   on Linux: go-ios starts a WebDriverAgent
                                   runner already installed on the iPhone). See
                                   doc/ios-docs/ios-linux.md.
                                 [choices: "xcode", "go-ios"] [default: "xcode"]
      --go-ios-path                The go-ios executable, for --ios-backend
                                   go-ios.             [string] [default: "ios"]
      --wda-test-runner-bundle-id  Bundle ID of the installed WDA test runner,
                                   for --ios-backend go-ios (default:
                                   <wda-bundle-id>.xctrunner).          [string]
      --wda-xctest-config          XCTest bundle of the WDA runner, for
                                   --ios-backend go-ios.
                               [string] [default: "WebDriverAgentRunner.xctest"]
      --wda-bundle-id              WDA Bundle ID
                  [string] [required] [default: "com.dhub.WebDriverAgentRunner"]
  -V, --version                    Show version number                 [boolean]
```

### storage-plugin-apk

```sh
stf storage-plugin-apk --help
```

```
stf storage-plugin-apk

Start an APK storage plugin unit.

Options:
  -h, --help         Show help.                                        [boolean]
  -p, --port         The port to bind to.               [number] [default: 7100]
  -r, --storage-url  URL to the storage unit.                [string] [required]
      --cache-dir    The location where to cache APK files.
                                                      [string] [default: "/tmp"]
  -s, --secret       The secret to use for auth JSON Web Tokens. Anyone who
                     knows this token can freely enter the system if they want,
                     so keep it safe.                        [string] [required]
  -i, --ssid         The name of the session ID cookie.
                                                      [string] [default: "ssid"]
  -V, --version      Show version number                               [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_STORAGE_PLUGIN_APK_` (e.g. `STF_STORAGE_PLUGIN_APK_CACHE_DIR`).
```

### storage-plugin-image

```sh
stf storage-plugin-image --help
```

```
stf storage-plugin-image

Start an image storage plugin unit.

Options:
  -h, --help         Show help.                                        [boolean]
  -c, --concurrency  Maximum number of simultaneous transformations.    [number]
  -p, --port         The port to bind to.               [number] [default: 7100]
  -r, --storage-url  URL to the storage unit.                [string] [required]
      --cache-dir    The location where to cache images.
                                                      [string] [default: "/tmp"]
  -s, --secret       The secret to use for auth JSON Web Tokens. Anyone who
                     knows this token can freely enter the system if they want,
                     so keep it safe.                        [string] [required]
  -i, --ssid         The name of the session ID cookie.
                                                      [string] [default: "ssid"]
  -V, --version      Show version number                               [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_STORAGE_PLUGIN_IMAGE_` (e.g. `STF_STORAGE_PLUGIN_IMAGE_CONCURRENCY`).
```

### storage-s3

```sh
stf storage-s3 --help
```

```
stf storage-s3

Start an S3 storage unit.

Options:
  -h, --help           Show help.                                      [boolean]
      --bucket         S3 bucket name.                       [string] [required]
      --endpoint       S3 bucket endpoint.                   [string] [required]
      --max-file-size  Maximum file size to allow for uploads. Note that nginx
                       may have a separate limit, meaning you should change
                       both.                      [number] [default: 1073741824]
  -p, --port           The port to bind to.             [number] [default: 7100]
      --profile        AWS credentials profile name.         [string] [required]
  -s, --secret         The secret to use for auth JSON Web Tokens. Anyone who
                       knows this token can freely enter the system if they
                       want, so keep it safe.                [string] [required]
  -V, --version        Show version number                             [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_STORAGE_S3_` (e.g. `STF_STORAGE_S3_PROFILE`).
```

### storage-temp

```sh
stf storage-temp --help
```

```
stf storage-temp

Start a temp storage unit.

Options:
  -h, --help                     Show help.                            [boolean]
      --max-file-size            Maximum file size to allow for uploads. Note
                                 that nginx may have a separate limit, meaning
                                 you should change both.
                                                  [number] [default: 1073741824]
      --allow-private-downloads  Let POST /s/download fetch from private
                                 networks (10/8, 172.16/12, 192.168/16,
                                 fc00::/7), e.g. an internal build server.
                                 Loopback and link-local addresses (cloud
                                 metadata) stay blocked.
                                                      [boolean] [default: false]
  -p, --port                     The port to bind to.   [number] [default: 7100]
      --save-dir                 The location where files are saved to.
                                                      [string] [default: "/tmp"]
      --bundletool-path          The path to bundletool binary.
                            [string] [default: "/app/bundletool/bundletool.jar"]
      --ks                       The name of the keystore to sign APKs built
                                 from AAB.         [string] [default: "openstf"]
      --ks-key-alias             Indicates the alias to be used in the future to
                                 refer to the keystore.
                                                     [string] [default: "mykey"]
      --ks-pass                  The password of the keystore.
                                                   [string] [default: "openstf"]
      --ks-key-pass              The password of the private key contained in
                                 keystore.         [string] [default: "openstf"]
      --ks-keyalg                The algorithm that is used to generate the key.
                                                       [string] [default: "RSA"]
      --ks-validity              Number of days of keystore validity.
                                                          [number] [default: 90]
      --ks-keysize               Key size of the keystore.
                                                        [number] [default: 2048]
      --ks-dname                 Keystore Distinguished Name, contain Common
                                 Name(CN), Organizational Unit (OU),
                                 Oranization(O), Locality (L), State (S) and
                                 Country (C).
           [string] [default: "CN=openstf.io, OU=openstf, O=openstf, L=PaloAlto,
                                                            S=California, C=US"]
  -s, --secret                   The secret to use for auth JSON Web Tokens.
                                 Anyone who knows this token can freely enter
                                 the system if they want, so keep it safe.
                                                             [string] [required]
  -i, --ssid                     The name of the session ID cookie.
                                                      [string] [default: "ssid"]
  -V, --version                  Show version number                   [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_STORAGE_TEMP_` (e.g. `STF_STORAGE_TEMP_SAVE_DIR`).
```

### proxy

```sh
stf proxy --help
```

```
stf proxy [name]

Start a proxy unit.

Options:
  -h, --help         Show help.                                        [boolean]
  -r, --bind-router  The address to bind the ZeroMQ ROUTER endpoint to.
                                              [string] [default: "tcp://*:7110"]
      --name         An easily identifiable name for log output.
                                                        [string] [default: "vm"]
  -V, --version      Show version number                               [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`DH_PROXY_` (e.g. `DH_PROXY_BIND_ROUTER`).
```

### websocket

```sh
stf websocket --help
```

```
stf websocket

Start a websocket unit.

Options:
  -h, --help           Show help.                                      [boolean]
  -c, --connect-proxy  Proxy ROUTER endpoint(s) to connect to.[array] [required]
  -p, --port           The port to bind to.             [number] [default: 7110]
  -s, --secret         The secret to use for auth JSON Web Tokens. Anyone who
                       knows this token can freely enter the system if they
                       want, so keep it safe.                [string] [required]
  -i, --ssid           The name of the session ID cookie.
                                                      [string] [default: "ssid"]
  -r, --storage-url    URL to the storage unit.              [string] [required]
  -V, --version        Show version number                             [boolean]

Each option can be be overwritten with an environment variable by converting the
option to uppercase, replacing dashes with underscores and prefixing it with
`STF_WEBSOCKET_` (e.g. `STF_WEBSOCKET_STORAGE_URL`).
```

## License

See [LICENSE](LICENSE).
