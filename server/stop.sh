#!/bin/bash
# LuLu 番茄钟 停止脚本（先停看护防止自动拉起，再优雅停后端；用 [.] 防止匹配到自身 shell 命令行）
DIR=/opt/lulu
PIDFILE="$DIR/lulu.pid"

touch "$DIR/.stop_requested"

if [ -f "$PIDFILE" ]; then
  pid=$(cat "$PIDFILE" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
    case "$cmd" in
      *"$DIR/run.sh"*) kill -TERM "$pid" 2>/dev/null || true ;;
    esac
  fi
fi

pkill -TERM -f "python3 $DIR/server[.]py" 2>/dev/null || true
for _ in 1 2 3 4 5 6 7 8 9 10; do
  pgrep -f "python3 $DIR/server[.]py" >/dev/null 2>&1 || break
  sleep 1
done
pkill -KILL -f "python3 $DIR/server[.]py" 2>/dev/null || true
rm -f "$PIDFILE" "$DIR/.stop_requested"
echo "lulu stopped"
