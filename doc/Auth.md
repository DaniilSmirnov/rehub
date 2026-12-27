# Authorization flow


```mermaid
sequenceDiagram
browser ->> app: GET /
app -->> browser: Returns SPA
browser ->> api: GET /api/v1/(anything)
api -->> browser: 401 Unauthorized
browser ->> auth: GET /auth/%selected_auth_type%
Note over auth,browser: Authorization flow happens here
browser ->> browser: Stores the jwt in localStorage while on /auth
browser ->> app: GET /
```

## Login methods

One auth unit can offer several login methods at once:

```bash
stf auth --strategy ldap,oauth2 --app-url https://rehub.example.com/ --secret "$SECRET" \
  --ldap-url ldap://ldap.example.com --ldap-search-dn dc=example,dc=com \
  --ldap-search-field uid --ldap-username-field cn \
  --oauth-authorization-url ... --oauth-token-url ... --oauth-userinfo-url ... \
  --oauth-client-id ... --oauth-client-secret ... --oauth-callback-url ... --oauth-scope "openid email"
```

| `--strategy` | Login page | Options |
|---|---|---|
| `ldap` | `/auth/ldap/` | those of `stf auth-ldap` |
| `mock` | `/auth/mock/` | those of `stf auth-mock`; for development only |
| `oauth2` | `/auth/oauth/` | those of `stf auth-oauth2` |
| `openid` | `/auth/openid/` | those of `stf auth-openid` |
| `saml2` | `/auth/saml/` | those of `stf auth-saml2` |

Each method needs only its own required options, and only when it is chosen. With one method,
`/auth/` goes straight to its login page; with several, `/auth/` shows a page to pick one, so set
the app unit's `--auth-url` to `https://<host>/auth/`.

The `stf auth-ldap`, `auth-mock`, `auth-oauth2`, `auth-openid` and `auth-saml2` commands still
work and are the same as `stf auth --strategy <method>`.

## Mock auth

`stf auth-mock` (and `stf auth --strategy mock`) signs in anyone who enters an e-mail, without a password. The default compose files use it so a new installation works right away. For real users use `auth-oauth2`, `auth-openid`, `auth-saml2` or `auth-ldap`.

- The unit logs a warning at every start.
- With `NODE_ENV=production` it refuses to start unless it is protected with `--use-basic-auth` (and `--basic-auth-username`, `--basic-auth-password`).
- `stf auth --strategy mock` (alone or with other methods) runs the same checks.

## OAuth 2.0

`stf auth-oauth2` checks the OAuth 2.0 `state`: the login gets a random state, kept in an httpOnly cookie, and the callback must bring the same one back. Without it, someone could sign your browser in as their own account (login CSRF). Turn it off with `--no-oauth-state` only for a provider that does not return the state. Addresses the provider marks unverified (`email_verified: false`) are refused; `--oauth-domain` limits sign-in to one domain.

## OpenID Connect

`stf auth-openid` signs in only addresses the provider marks `email_verified`. Some corporate providers send no `email_verified` at all: their addresses are accepted only when `--openid-domain` limits sign-in to the company's domain (subdomains included).

## Failed sign-ins

LDAP and the basic auth in front of auth-mock allow 10 failed attempts per client and account in 15 minutes, then answer 429 until the window passes. Successful sign-ins are not counted.
## Login token and embedding

After a login the auth unit sends the browser to the app with the token in the URL fragment (`#/?jwt=...`). Browsers never send the fragment to a server, so the token stays out of access logs and Referer headers; the app takes it and removes it from the address bar. A page that embeds rehub may still pass `?jwt=`.

The app unit sends a Content-Security-Policy that allows scripts only from the app and lets no other site show it in a frame (clickjacking). To embed rehub in your own portal, list the portal's origin: `stf app --frame-ancestors https://portal.example.com` (repeat the option for more origins). The variable `DH_FRAME_ANCESTORS` sets it too, also for `stf local`.
