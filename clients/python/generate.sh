#!/usr/bin/env bash
# Generates rehub_client/ from the OpenAPI spec and stamps the package version.
# Needs openapi-python-client (pip install -r requirements-build.txt).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
version="${REHUB_CLIENT_VERSION:-$(node -p "require('$root/package.json').version")}"

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
openapi-python-client generate \
    --path "$root/lib/units/api/swagger/api_v1.yaml" \
    --config "$here/openapi-python-client.yaml" \
    --meta none \
    --output-path "$out/rehub_client" \
    --overwrite
rm -rf "$here/rehub_client"
mv "$out/rehub_client" "$here/rehub_client"
touch "$here/rehub_client/py.typed"
sed -i.bak -E "s/^version = \".*\"/version = \"$version\"/" "$here/pyproject.toml" && rm "$here/pyproject.toml.bak"
echo "rehub-client $version generated in $here/rehub_client"
