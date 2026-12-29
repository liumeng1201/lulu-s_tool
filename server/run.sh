#!/bin/bash
# LuLu 进程看护循环（替代 systemd，服务异常退出时自动拉起，正常停止不重启）
DIR=/opt/lulu
export LULU_DATA="${LULU_DATA:-$DIR/data}"
export LULU_BACKUP="${LULU_BACKUP:-$DIR/backup}"
export LULU_WEB="${LULU_WEB:-$DIR/web}"
# 可选私有配置（例如 LULU_API_KEY=...），不进 git
if [ -f "$DIR/.env" ]; then
  set -a
  . "$DIR/.env"
  set +a
fi
LOG="$DIR/data/lulu-supervisor.log"
STOPFLAG="$DIR/.stop_requested"
mkdir -p "$DIR/data"
rm -f "$STOPFLAG"
child=0

stop_child() {
  touch "$STOPFLAG"
  if [ "$child" -gt 0 ] 2>/dev/null && kill -0 "$child" 2>/dev/null; then
    kill -TERM "$child" 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8; do
      kill -0 "$child" 2>/dev/null || break
      sleep 1
    done
    kill -9 "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
  fi
}
trap 'stop_child; exit 0' TERM INT

cd "$DIR" || exit 1
# 日志按大小简单轮转（>1MB 切到 .1），防止 supervisor/stdout 日志无限增长
rotate() {
  local f="$1"
  if [ -f "$f" ] && [ "$(wc -c < "$f")" -gt 1048576 ]; then
    mv -f "$f" "$f.1"
  fi
}
while [ ! -f "$STOPFLAG" ]; do
  rotate "$LOG"
  rotate "$DIR/data/lulu-stdout.log"
  start_ts=$(date +%s)
  python3 "$DIR/server.py" >> "$DIR/data/lulu-stdout.log" 2>&1 &
  child=$!
  # 轮询 + 1s 睡眠，保证收到 SIGTERM 时 trap 能及时响应
  while kill -0 "$child" 2>/dev/null && [ ! -f "$STOPFLAG" ]; do
    sleep 1 &
    wait $! 2>/dev/null || true
  done
  if [ -f "$STOPFLAG" ]; then
    stop_child
    break
  fi
  wait "$child" 2>/dev/null
  code=$?
  end_ts=$(date +%s)
  if [ $((end_ts - start_ts)) -lt 5 ]; then
    echo "$(date '+%F %T') server exited quickly (code=$code), retry in 5s" >> "$LOG"
    sleep 5
  else
    echo "$(date '+%F %T') server exited (code=$code), restart in 2s" >> "$LOG"
    sleep 2
  fi
done
