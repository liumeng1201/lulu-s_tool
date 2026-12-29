#!/bin/bash
# 上传 server/ 与 web/ 到 Altare 服务器 /opt/lulu 并重启服务
# 用法: bash deploy/deploy.sh   （在 Git Bash 下执行）
set -euo pipefail

ALTARE="$HOME/.workbuddy/skills/altare-server/scripts/altare.sh"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE=/opt/lulu

echo "==> 准备远端目录"
bash "$ALTARE" run "mkdir -p $REMOTE/web $REMOTE/data $REMOTE/backup"

echo "==> 上传 server.py / start.sh / stop.sh"
bash "$ALTARE" put "$REPO/server/server.py" "$REMOTE/server.py"
bash "$ALTARE" put "$REPO/server/start.sh" "$REMOTE/start.sh"
bash "$ALTARE" put "$REPO/server/stop.sh" "$REMOTE/stop.sh"

echo "==> 清理并上传 web/"
bash "$ALTARE" run "find $REMOTE/web -mindepth 1 -maxdepth 1 -exec rm -rf {} +"
bash "$ALTARE" put "$REPO/web" "$REMOTE/web"

echo "==> 修正权限并重启"
bash "$ALTARE" run "chmod +x $REMOTE/start.sh $REMOTE/stop.sh; $REMOTE/stop.sh; $REMOTE/start.sh; sleep 1; \
  echo '--- direct ---'; curl -fsS http://127.0.0.1:12180/api/health; echo; \
  echo '--- via nginx ---'; curl -fsS -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/api/health; echo; \
  echo '--- index ---'; curl -s -o /dev/null -w 'http=%{http_code} type=%{content_type} size=%{size_download}\n' -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/"
