#!/bin/sh
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/.."
. "$SCRIPT_DIR/lib.sh"

if [ ! -f .env.local ]; then
  echo "Missing .env.local. Run bin/install.sh first." >&2
  exit 1
fi

PID_DIR="${CURVE_PID_DIR:-/tmp}"
mkdir -p "$PID_DIR"
WEB_PID="$PID_DIR/curve-web.pid"
WORKER_PID="$PID_DIR/curve-worker.pid"

set -a
. ./.env.local
set +a

wait_for_web() {
  url="$1"
  if ! command -v curl >/dev/null 2>&1; then
    echo "Open $url in your browser once the server finishes starting."
    return
  fi
  echo "Waiting for $url to respond..."
  attempt=0
  while [ "$attempt" -lt 30 ]; do
    if curl -sf -o /dev/null "$url"; then
      echo "Curve web is running at $url"
      return
    fi
    attempt=$((attempt + 1))
    sleep 1
  done
  echo "Curve web has not responded yet; it should become available shortly at $url"
}

start_service() {
  name="$1"
  pid_file="$2"
  role="$3"
  shift 3
  if is_same_process "$pid_file"; then
    echo "$name is already running (PID $(pid_of "$pid_file"))."
    return
  fi
  echo "Starting $name..."
  CURVE_RUNTIME_ROLE="$role" nohup "$@" > "$PID_DIR/curve-$role.log" 2>&1 &
  pid=$!
  record_pid "$pid_file" "$pid"
  echo "$name started (PID $pid). Logs: $PID_DIR/curve-$role.log"
  if [ "$role" = "web" ]; then
    port="${PORT:-3000}"
    url="${NEXT_PUBLIC_APP_URL:-http://localhost:$port}"
    wait_for_web "$url"
  fi
}

start_service "web" "$WEB_PID" "web" npm run dev
start_service "worker" "$WORKER_PID" "worker" npm run worker
