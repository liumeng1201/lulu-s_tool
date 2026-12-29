#!/bin/bash
# LuLu 番茄钟 停止脚本
DIR=/opt/lulu
PIDFILE="$DIR/lulu.pid"

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  kill "$(cat "$PIDFILE")" && echo "lulu stopped (pid $(cat "$PIDFILE"))"
  rm -f "$PIDFILE"
else
  echo "lulu not running"
  rm -f "$PIDFILE"
fi
