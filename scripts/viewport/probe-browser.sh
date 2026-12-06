#!/usr/bin/env bash
# Browser-only profile against a disposable instance. Never points at a live database.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
python=${PYTHON:-"$root/backend/.venv/bin/python"}
chromium=${CHROMIUM:-chromium}
fixture=${PROBE_FIXTURE:-smoke}
case "$fixture" in smoke|wide|dense) ;; *) printf 'Unknown fixture: %s\n' "$fixture" >&2; exit 2 ;; esac
if [[ ${PROBE_BODY_BATCH_SIZE:-} && ( -z ${PROBE_APP_REVISION:-} || $PROBE_BODY_BATCH_SIZE != 8 ) ]]; then
  printf '%s\n' 'The eight-section trial requires PROBE_APP_REVISION and PROBE_BODY_BATCH_SIZE=8.' >&2
  exit 2
fi
if [[ ! -x $python ]]; then
  printf '%s\n' 'Set PYTHON to the backend virtualenv Python.' >&2
  exit 2
fi
for bin in initdb pg_ctl openssl node "$chromium"; do command -v "$bin" >/dev/null; done
scratch=$(mktemp -d "${PROBE_TMP_ROOT:-/tmp/opencode}/cc-viewport-probe.XXXXXX")
db= api= frontend= browser=
cleanup() {
  for pid in "$browser" "$frontend" "$api"; do
    if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; fi
  done
  wait || true
  if [[ -n $db ]]; then pg_ctl -D "$scratch/db" -m fast -w stop >/dev/null; fi
  printf 'Isolated artifacts: %s\n' "$scratch" >&2
}
trap cleanup EXIT
read -r db_port api_port web_port < <(
  "$python" -c 'import socket; sockets=[socket.socket() for _ in range(3)]; [s.bind(("127.0.0.1",0)) for s in sockets]; print(*(s.getsockname()[1] for s in sockets))'
)
export PROBE_BROWSER_SCRATCH=$scratch
export PROBE_BROWSER_PASSWORD=$(openssl rand -hex 24)
export PROBE_FIXTURE=$fixture
export PROBE_MANIFEST="$root/scripts/viewport/wide-castle.json"
app=$root
if [[ -n ${PROBE_APP_REVISION:-} ]]; then
  app="$scratch/app"
  mkdir "$app"
  export PROBE_APPLICATION=$(git rev-parse --verify "$PROBE_APP_REVISION^{commit}")
  git archive "$PROBE_APPLICATION" frontend backend computers | tar -x -C "$app"
  ln -s "$root/frontend/node_modules" "$app/frontend/node_modules"
  if [[ ${PROBE_BODY_BATCH_SIZE:-} == 8 ]]; then
    loader="$app/frontend/src/renderer/src/lib/terrainChunks.ts"
    if ! grep -qx 'const BATCH_SIZE = 4' "$loader"; then
      printf '%s\n' 'The archived loader must have four-section requests.' >&2
      exit 2
    fi
    sed -i 's/^const BATCH_SIZE = 4$/const BATCH_SIZE = 8/' "$loader"
    export PROBE_APPLICATION="$PROBE_APPLICATION+body-batch-8"
  fi
else
  export PROBE_APPLICATION="worktree/$(git rev-parse --short HEAD)"
fi
export PYTHONPATH="$app/backend"
export PYTHONDONTWRITEBYTECODE=1
export DATABASE_URL="postgresql+psycopg://postgres@/postgres?host=$scratch&port=$db_port"
export API_PROXY_TARGET="http://127.0.0.1:$api_port"
export PUBLIC_BASE_URL="http://127.0.0.1:$web_port"
export COMPUTERS_FOLDER_PATH="$app/computers"
export CORS_ORIGINS="[\"$PUBLIC_BASE_URL\"]"
initdb -D "$scratch/db" --auth=trust --username=postgres --no-locale --encoding=UTF8 >"$scratch/init.log"
pg_ctl -D "$scratch/db" -o "-p $db_port -h '' -k $scratch -c shared_buffers=32MB" -l "$scratch/postgres.log" -w start >/dev/null
db=started
"$python" scripts/viewport/probe-browser-seed.py >&2
build_options=()
if [[ ${PROBE_LOADING_CPU_PROFILE:-0} == 1 ]]; then build_options+=(--sourcemap); fi
"$root/frontend/node_modules/.bin/vite" build --config "$app/frontend/vite.web.config.ts" --outDir "$scratch/dist" --emptyOutDir "${build_options[@]}" >"$scratch/build.log" 2>&1
"$python" -m uvicorn app.main:app --host 127.0.0.1 --port "$api_port" >"$scratch/api.log" 2>&1 &
api=$!
"$root/frontend/node_modules/.bin/vite" preview --config "$app/frontend/vite.web.config.ts" --outDir "$scratch/dist" --host 127.0.0.1 --port "$web_port" --strictPort >"$scratch/vite.log" 2>&1 &
frontend=$!
case ${PROBE_NATIVE_GPU:-0} in
  1) graphics=(--ozone-platform=wayland --window-size=1280,960 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding) ;;
  offscreen) graphics=(--headless=new --no-sandbox --disable-dev-shm-usage --enable-gpu --use-gl=angle --use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface) ;;
  *) graphics=(--headless=new --no-sandbox --disable-dev-shm-usage --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader) ;;
esac
"$chromium" "${graphics[@]}" --no-first-run --no-default-browser-check --disable-background-networking --remote-debugging-port=0 --user-data-dir="$scratch/chromium" about:blank >"$scratch/chromium.log" 2>&1 &
browser=$!
export PROBE_CHROMIUM_PID=$browser
curl -fs --retry 8 --retry-connrefused "$API_PROXY_TARGET/" >/dev/null
curl -fs --retry 8 --retry-connrefused "$PUBLIC_BASE_URL/api/v1/auth/options" >/dev/null
for ((attempt = 0; attempt < 50; attempt++)); do
  [[ -s $scratch/chromium/DevToolsActivePort ]] && break
  kill -0 "$browser" 2>/dev/null || break
  sleep .2
done
if [[ ! -s $scratch/chromium/DevToolsActivePort ]]; then
  cat "$scratch/chromium.log" >&2
  exit 1
fi
read -r cdp_port <"$scratch/chromium/DevToolsActivePort"
curl -fs --max-time 5 "http://127.0.0.1:$cdp_port/json/version" >/dev/null
node scripts/viewport/probe-browser.mjs "http://127.0.0.1:$cdp_port" "$PUBLIC_BASE_URL" | tee "$scratch/results.jsonl"
