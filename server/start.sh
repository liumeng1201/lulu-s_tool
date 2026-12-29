#!/bin/bash
# LuLu 番茄钟 启动脚本（幂等；容器内无 systemd，靠 nohup + pid 文件）
DIR=/opt/lulu
PIDFILE="$DIR/lulu.pid"
LOG="$DIR/lulu.log"

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "lulu already running (pid $(cat "$PIDFILE"))"
  exit 0
fi

cd "$DIR" || exit 1
nohup python3 "$DIR/server.py" >> "$LOG" 2>&1 &
echo $! > "$PIDFILE"
sleep 1
if kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "lulu started (pid $(cat "$PIDFILE"))"
else
  echo "lulu failed to start; last log lines:"
  tail -n 20 "$LOG" 2>/dev/null
  exit 1
fi
