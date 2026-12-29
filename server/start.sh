#!/bin/bash
# LuLu 番茄钟 启动脚本（幂等；pid 文件 + cmdline 校验防复用误判；带进程看护与健康检查）
DIR=/opt/lulu
PIDFILE="$DIR/lulu.pid"
PORT="${LULU_PORT:-12180}"

is_running() {
  [ -f "$PIDFILE" ] || return 1
  local pid cmd
  pid=$(cat "$PIDFILE" 2>/dev/null || true)
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
  case "$cmd" in
    *"$DIR/run.sh"*) return 0 ;;
    *) return 1 ;;
  esac
}

if is_running; then
  echo "lulu already running (supervisor pid $(cat "$PIDFILE"))"
  exit 0
fi

rm -f "$PIDFILE" "$DIR/.stop_requested"
cd "$DIR" || exit 1
chmod +x "$DIR/run.sh" "$DIR/server.py" 2>/dev/null || true
nohup bash "$DIR/run.sh" >/dev/null 2>&1 &
echo $! > "$PIDFILE"
sleep 1
if ! is_running; then
  echo "lulu supervisor failed to start"
  rm -f "$PIDFILE"
  exit 1
fi

for _ in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "lulu started (supervisor pid $(cat "$PIDFILE"), healthy)"
    exit 0
  fi
  sleep 1
done
echo "lulu supervisor running but backend not healthy; see $DIR/data/lulu.log"
exit 1
