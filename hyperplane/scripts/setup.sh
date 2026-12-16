#!/usr/bin/env bash
# Run through ./lab setup. All runtime builds and databases stay out of vendor/.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$PWD/.lab"
if [[ -L "$work" || -f "$work/state/running" || -f "$work/state/supervisor.pid" ]]; then
  echo 'Stop the lab first and use a real .lab directory.' >&2
  exit 1
fi
mkdir -p "$work/bin"
chmod 700 "$work"
export PATH="$work/go/bin:$work/bin:$PATH"
export GOCACHE="$work/gocache" GOPATH="$work/gopath"
export PLAYWRIGHT_BROWSERS_PATH="$work/browsers"
export npm_config_audit=false npm_config_fund=false
if ! command -v go >/dev/null || ! go env GOVERSION | grep -Eq '^go1\.(2[6-9]|[3-9][0-9])([.]|$)'; then
  if [[ "$(uname -s)-$(uname -m)" != 'Linux-x86_64' ]]; then
    echo 'Install Go 1.26+ for this architecture and rerun ./lab setup.' >&2
    exit 1
  fi
  archive='go1.26.12.linux-amd64.tar.gz'
  curl --proto '=https' --proto-redir '=https' -fsSL "https://go.dev/dl/$archive" -o "$work/$archive"
  echo "625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f  $work/$archive" | sha256sum --check
  tar -xzf "$work/$archive" -C "$work"
fi
npm ci --include=optional
node_modules/.bin/playwright install --only-shell chromium
if [[ "$(uname -s)-$(uname -m)" == 'Linux-x86_64' ]] && command -v dpkg-deb >/dev/null; then
  shell=$(find "$work/browsers" -type f -name chrome-headless-shell -print -quit)
  if [[ -n "$shell" ]] && ldd "$shell" | grep 'libasound.so.2 => not found'; then
    # Minimal Ubuntu installations can lack this single runtime library.
    (cd "$work"
      apt-get download libasound2t64 || apt-get download libasound2
      for deb in libasound2*.deb; do dpkg-deb --extract "$deb" libs; done)
  fi
fi
node --input-type=module -e '
  import {browser,renderer} from "./scripts/browser.mjs"
  const b=await browser()
  try {
    const device=await renderer(await b.newPage())
    console.log(device)
    if(!device.includes("SwiftShader"))throw Error("Expected software WebGL2")
  }finally{await b.close()}'
if [[ -L "$work/runtime" ]]; then echo 'Refusing a linked build directory' >&2; exit 1; fi
stage=$(mktemp -d "$work/build.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -R vendor/hyperplane/. "$stage/"
(cd "$stage/packages/agents" && npm ci)
(cd "$stage/apps/web" && npm ci && npm run build)
(cd "$stage"
  go build -trimpath -p 6 -o "$work/bin/api" ./apps/api
  go build -trimpath -p 6 -o "$work/bin/hyperplane" ./apps/cli)
rm -rf -- "$work/runtime"
mv "$stage" "$work/runtime"
trap - EXIT
node scripts/presentation.mjs
echo 'Live tools are ready. Run ./lab run to launch the supervised workflow.'
