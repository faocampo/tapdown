#!/bin/sh
set -e

PID_DIR="${CURVE_PID_DIR:-/tmp}"
WEB_PID="$PID_DIR/curve-web.pid"
WORKER_PID="$PID_DIR/curve-worker.pid"

stop_service() {
  pid_file=$1
  name=$2
  if [ ! -f "$pid_file" ]; then
    echo "$name is not running."
    return
  fi
  pid=$(cat "$pid_file")
  rm -f "$pid_file"
  if ! kill -0 "$pid" 2>/dev/null && ! pgrep -P "$pid" >/dev/null 2>&1; then
    echo "$name is not running."
    return
  fi
  echo "Stopping $name (PID $pid)..."
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if ! kill -0 "$pid" 2>/dev/null && ! pgrep -P "$pid" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null || pgrep -P "$pid" >/dev/null 2>&1; then
    echo "Force stopping $name..."
    pkill -KILL -P "$pid" 2>/dev/null || true
    kill -KILL "$pid" 2>/dev/null || true
  fi
  echo "$name stopped."
}

stop_service "$WEB_PID" "web"
stop_service "$WORKER_PID" "worker"
