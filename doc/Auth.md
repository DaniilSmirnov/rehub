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

## Mock auth

`stf auth-mock` signs in anyone who enters an e-mail, without a password. The default compose files use it so a new installation works right away. For real users use `auth-oauth2`, `auth-openid`, `auth-saml2` or `auth-ldap`.

- The unit logs a warning at every start.
- With `NODE_ENV=production` it refuses to start unless it is protected with `--use-basic-auth` (and `--basic-auth-username`, `--basic-auth-password`).
