#!/bin/sh
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
. "$SCRIPT_DIR/lib.sh"

PID_DIR="${CURVE_PID_DIR:-/tmp}"
WEB_PID="$PID_DIR/curve-web.pid"
WORKER_PID="$PID_DIR/curve-worker.pid"

stop_service() {
  pid_file="$1"
  name="$2"
  if ! is_same_process "$pid_file"; then
    rm -f "$pid_file"
    echo "$name is not running."
    return
  fi
  pid=$(pid_of "$pid_file")
  rm -f "$pid_file"
  echo "Stopping $name (PID $pid)..."
  kill_tree "$pid" TERM
  attempt=0
  while [ "$attempt" -lt 10 ]; do
    kill -0 "$pid" 2>/dev/null || break
    attempt=$((attempt + 1))
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "Force stopping $name..."
    kill_tree "$pid" KILL
  fi
  echo "$name stopped."
}

stop_service "$WEB_PID" "web"
stop_service "$WORKER_PID" "worker"
