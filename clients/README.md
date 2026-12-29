# rehub API clients

Clients for the rehub REST API, generated from the OpenAPI spec
[`lib/units/api/swagger/api_v1.yaml`](../lib/units/api/swagger/api_v1.yaml). The generated code
is not committed: it is made from the spec at build time, so the clients always match it.

| Package | Directory | Generator |
|---|---|---|
| `rehub-client` (Python 3.11+) | [python](python) | [openapi-python-client](https://github.com/openapi-generators/openapi-python-client) |
| `@daniilsmirnov/rehub-client` (TypeScript, Node 18+ and browsers) | [typescript](typescript) | [openapi-typescript](https://openapi-ts.dev) + [openapi-fetch](https://openapi-ts.dev/openapi-fetch/) |

## Installing

**Python.** From PyPI once it is enabled (see below):

```bash
pip install rehub-client
```

Every release also carries the wheel as an asset, which installs without PyPI:

```bash
pip install https://github.com/DaniilSmirnov/rehub/releases/download/<tag>/rehub_client-<version>-py3-none-any.whl
```

**TypeScript.** From GitHub Packages, which needs a GitHub token with `read:packages` even for
public packages:

```bash
echo "@daniilsmirnov:registry=https://npm.pkg.github.com" >> .npmrc
echo "//npm.pkg.github.com/:_authToken=\${GITHUB_TOKEN}" >> .npmrc
npm install @daniilsmirnov/rehub-client
```

Once npmjs.org publishing is enabled, a plain `npm install @daniilsmirnov/rehub-client` works.
The release assets carry the `.tgz` too (`npm install ./daniilsmirnov-rehub-client-<version>.tgz`).

## Versions

A package's version is the rehub release it was generated from: the release tag without its
`v`/`re` prefix (`v1.6.0` gives `1.6.0`). Pre-releases use PEP 440 (`1.6.1rc1`), and npm gets the
semver form (`1.6.1-rc.1`, dist-tag `next`).

## Building locally

```bash
# Python
pip install -r clients/python/requirements-build.txt
REHUB_CLIENT_VERSION=1.6.0 clients/python/generate.sh
python -m build clients/python            # clients/python/dist/*.whl, *.tar.gz

# TypeScript
cd clients/typescript
npm ci
npm run build                             # dist/
npm test
```

## Publishing

[`.github/workflows/clients.yaml`](../.github/workflows/clients.yaml) builds and tests both clients
on every pull request that touches the spec or `clients/`. When a GitHub release is published it
also publishes them; **Actions → API clients → Run workflow** does the same by hand for any
version.

| Where | When | One-time setup |
|---|---|---|
| GitHub Packages (npm) | always | none, `GITHUB_TOKEN` is enough |
| Release assets (wheel, sdist, `.tgz`) | on a release | none |
| PyPI | repository variable `PYPI_PUBLISH` = `true` | on pypi.org add a trusted publisher: owner `DaniilSmirnov`, repository `rehub`, workflow `clients.yaml`, environment `pypi`; create the `pypi` environment in the repository settings |
| npmjs.org | repository variable `NPM_PUBLISH` = `true` | create the `@daniilsmirnov` scope on npmjs.com, publish the package once by hand, then add a trusted publisher: repository `DaniilSmirnov/rehub`, workflow `clients.yaml` |

A version can be published only once in each registry, so publish a fixed version with a new
patch or pre-release number.
