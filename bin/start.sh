#!/bin/sh
set -e

cd "$(dirname "$0")/.."

if [ ! -f .env.local ]; then
  echo "Missing .env.local. Run bin/install.sh first." >&2
  exit 1
fi

PID_DIR="${CURVE_PID_DIR:-/tmp}"
WEB_PID="$PID_DIR/curve-web.pid"
WORKER_PID="$PID_DIR/curve-worker.pid"

load_env() {
  while IFS= read -r line; do
    case "$line" in
      ''|\#*) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      *[![:alnum:]_]*) continue ;;
    esac
    export "$key=$value"
  done < .env.local
}

start_service() {
  name=$1
  pid_file=$2
  role=$3
  shift 3
  if [ -f "$pid_file" ] && kill -0 "$(cat "$pid_file")" 2>/dev/null; then
    echo "$name is already running (PID $(cat "$pid_file"))."
    return
  fi
  echo "Starting $name..."
  load_env
  CURVE_RUNTIME_ROLE="$role" nohup "$@" > "$PID_DIR/curve-$role.log" 2>&1 &
  echo $! > "$pid_file"
  echo "$name started (PID $(cat "$pid_file")). Logs: $PID_DIR/curve-$role.log"
  if [ "$role" = "web" ]; then
    port="${PORT:-3000}"
    url="${NEXT_PUBLIC_APP_URL:-http://localhost:$port}"
    echo "Open $url in your browser."
  fi
}

start_service "web" "$WEB_PID" "web" npm run dev
start_service "worker" "$WORKER_PID" "worker" npm run worker
