#!/bin/sh
# Shared process-lifecycle helpers for Curve's bin/ scripts.
# Sourced by start.sh and stop.sh; not meant to be executed directly.

# record_pid <pid_file> <pid>
# Persists the PID plus its process start time so a later PID-reuse by an
# unrelated process cannot be mistaken for our still-running service.
record_pid() {
  local pid_file="$1"
  local pid="$2"
  local start
  start=$(ps -o lstart= -p "$pid" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
  printf '%s\n%s\n' "$pid" "$start" > "$pid_file"
}

# pid_of <pid_file>
pid_of() {
  [ -f "$1" ] && sed -n '1p' "$1"
}

# is_same_process <pid_file>
# True only if the PID in the file is alive AND its process start time still
# matches what we recorded, guarding against PID reuse.
is_same_process() {
  local pid_file="$1"
  local pid recorded_start current_start
  [ -f "$pid_file" ] || return 1
  pid=$(sed -n '1p' "$pid_file")
  recorded_start=$(sed -n '2p' "$pid_file")
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  current_start=$(ps -o lstart= -p "$pid" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
  [ -n "$current_start" ] && [ "$current_start" = "$recorded_start" ]
}

# kill_tree <pid> <signal>
# Recursively signals a process and all of its descendants (npm -> shell ->
# next/tsx -> further workers), leaf-first, so no orphans survive a stop.
kill_tree() {
  local target_pid="$1"
  local target_sig="$2"
  local child
  for child in $(pgrep -P "$target_pid" 2>/dev/null); do
    kill_tree "$child" "$target_sig"
  done
  kill "-$target_sig" "$target_pid" 2>/dev/null || true
}
