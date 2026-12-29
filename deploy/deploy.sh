#!/bin/bash
# 上传 server/ 与 web/ 到 Altare 服务器 /opt/lulu（原子切换静态目录，后端按需重启）
# 用法: bash deploy/deploy.sh   （在 Git Bash 下执行；需先 cd app && npm run build）
set -euo pipefail

ALTARE="${ALTARE_SCRIPT:-$HOME/.workbuddy/skills/altare-server/scripts/altare.sh}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE=/opt/lulu

if [ ! -f "$REPO/web/index.html" ]; then
  echo "web/index.html 不存在，请先执行: cd app && npm run build" >&2
  exit 1
fi

echo "==> 记录部署前数据条数（用于校验部署不误删用户数据）"
BEFORE_COUNT=$(bash "$ALTARE" run "python3 -c 'import sqlite3,os; p=\"$REMOTE/data/lulu.db\"; print(sqlite3.connect(\"file:\"+p+\"?mode=ro\", uri=True).execute(\"select count(*) from sessions\").fetchone()[0] if os.path.exists(p) else 0)'" | tr -d '\r' | tail -1)
echo "部署前 sessions = $BEFORE_COUNT"

echo "==> 准备远端临时目录并上传文件"
bash "$ALTARE" run "mkdir -p $REMOTE/data $REMOTE/backup; rm -rf $REMOTE/web.new $REMOTE/.deploy_tmp; mkdir -p $REMOTE/.deploy_tmp"
bash "$ALTARE" put "$REPO/server/server.py" "$REMOTE/.deploy_tmp/server.py"
bash "$ALTARE" put "$REPO/server/run.sh" "$REMOTE/.deploy_tmp/run.sh"
bash "$ALTARE" put "$REPO/server/start.sh" "$REMOTE/.deploy_tmp/start.sh"
bash "$ALTARE" put "$REPO/server/stop.sh" "$REMOTE/.deploy_tmp/stop.sh"
bash "$ALTARE" put "$REPO/deploy/bootstrap.sh" "$REMOTE/.deploy_tmp/bootstrap.sh"
bash "$ALTARE" put "$REPO/deploy/patch_nginx.py" "$REMOTE/.deploy_tmp/patch_nginx.py"
bash "$ALTARE" put "$REPO/web" "$REMOTE/web.new"

echo "==> 远端校验新静态资源完整性并原子切换"
bash "$ALTARE" run "set -e; \
  test -s $REMOTE/web.new/index.html; test -s $REMOTE/web.new/sw.js; test -d $REMOTE/web.new/assets; \
  ls $REMOTE/web.new/assets | grep -q '\.js$'; \
  rm -rf $REMOTE/web.prev; \
  if [ -d $REMOTE/web ]; then mv $REMOTE/web $REMOTE/web.prev; fi; \
  if mv $REMOTE/web.new $REMOTE/web && [ -f $REMOTE/web/index.html ]; then \
    echo 'web switched atomically'; \
  else \
    echo 'web switch failed, rolling back' >&2; [ -d $REMOTE/web.prev ] && mv $REMOTE/web.prev $REMOTE/web; exit 1; \
  fi"

echo "==> 判断后端是否有变化并安装脚本"
NEED_RESTART=$(bash "$ALTARE" run "if [ -f $REMOTE/server.py ] && cmp -s $REMOTE/server.py $REMOTE/.deploy_tmp/server.py && cmp -s $REMOTE/run.sh $REMOTE/.deploy_tmp/run.sh 2>/dev/null; then echo no; else echo yes; fi" | tr -d '\r' | tail -1)
echo "后端代码变更: $NEED_RESTART"

if [ "$NEED_RESTART" = "yes" ]; then
  echo "==> 安装后端新文件并重启服务"
  bash "$ALTARE" run "cp $REMOTE/.deploy_tmp/server.py $REMOTE/server.py.new && mv $REMOTE/server.py.new $REMOTE/server.py; \
    cp $REMOTE/.deploy_tmp/run.sh $REMOTE/run.sh && cp $REMOTE/.deploy_tmp/start.sh $REMOTE/start.sh && cp $REMOTE/.deploy_tmp/stop.sh $REMOTE/stop.sh; \
    chmod +x $REMOTE/server.py $REMOTE/run.sh $REMOTE/start.sh $REMOTE/stop.sh; \
    $REMOTE/stop.sh && $REMOTE/start.sh"
else
  echo "==> 后端代码未变，不重启后端，仅刷新运维脚本（下次重启生效）"
  bash "$ALTARE" run "cp $REMOTE/.deploy_tmp/start.sh $REMOTE/start.sh && cp $REMOTE/.deploy_tmp/stop.sh $REMOTE/stop.sh; chmod +x $REMOTE/start.sh $REMOTE/stop.sh"
fi

echo "==> 同步自举脚本与 nginx 补丁脚本"
bash "$ALTARE" run "cp $REMOTE/.deploy_tmp/bootstrap.sh $REMOTE/bootstrap.sh && cp $REMOTE/.deploy_tmp/patch_nginx.py $REMOTE/patch_nginx.py && chmod +x $REMOTE/bootstrap.sh $REMOTE/patch_nginx.py"

bash "$ALTARE" run "rm -rf $REMOTE/.deploy_tmp $REMOTE/web.prev"

echo "==> 冒烟检查（直连 + nginx 分发 + 首页 + 数据条数不变）"
bash "$ALTARE" run "set -e; \
  echo '--- direct health ---'; curl -fsS http://127.0.0.1:12180/api/health; echo; \
  echo '--- via nginx health ---'; curl -fsS -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/api/health; echo; \
  echo '--- index ---'; curl -s -o /dev/null -w 'http=%{http_code} type=%{content_type} size=%{size_download}\n' -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/; \
  AFTER_COUNT=\$(python3 -c 'import sqlite3; print(sqlite3.connect(\"file:$REMOTE/data/lulu.db?mode=ro\", uri=True).execute(\"select count(*) from sessions\").fetchone()[0])'); \
  echo \"sessions after = \$AFTER_COUNT\"; \
  if [ \"\$AFTER_COUNT\" != \"$BEFORE_COUNT\" ]; then echo 'WARNING: sessions count changed!' >&2; exit 1; fi"
echo "部署完成"
