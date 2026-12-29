#!/usr/bin/env bash
# LuLu 基础设施自举（幂等）：nginx 分发登记 + reload、容器启动恢复链追加、目录权限
# 用法：在服务器上执行 bash /opt/lulu/bootstrap.sh（或在本地用 deploy 脚本上传后执行）
set -euo pipefail

REMOTE=/opt/lulu
mkdir -p "$REMOTE/web" "$REMOTE/data" "$REMOTE/backup"
chmod 700 "$REMOTE/data" "$REMOTE/backup"
if [ -f "$REMOTE/.env" ]; then chmod 600 "$REMOTE/.env"; fi

# 1. nginx 分发表（幂等补丁脚本；如不存在则跳过）
if [ -f "$REMOTE/patch_nginx.py" ]; then
  python3 "$REMOTE/patch_nginx.py"
  if command -v nginx >/dev/null 2>&1; then
    if nginx -t 2>&1; then
      nginx -s reload || true
      echo "nginx reloaded"
    else
      echo "nginx config test failed — NOT reloading" >&2
      exit 1
    fi
  fi
fi

# 2. 启动恢复链 /opt/webnote/start.sh 幂等追加
CHAIN=/opt/webnote/start.sh
if [ -f "$CHAIN" ]; then
  if ! grep -q '/opt/lulu/start.sh' "$CHAIN"; then
    cp "$CHAIN" "$CHAIN.bak-$(date +%Y%m%d%H%M%S)"
    printf '\n/opt/lulu/start.sh\n' >> "$CHAIN"
    echo "appended /opt/lulu/start.sh to $CHAIN"
  else
    echo "$CHAIN already contains /opt/lulu/start.sh"
  fi
fi

chmod +x "$REMOTE/server.py" "$REMOTE/start.sh" "$REMOTE/stop.sh" "$REMOTE/run.sh" 2>/dev/null || true
"$REMOTE/start.sh"
