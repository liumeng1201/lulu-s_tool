# LuLu 番茄钟（tools-for-lulu）

给女儿写作业用的番茄钟，以 PWA 网页形式提供接近原生 App 的体验，部署在 Altare 沙箱 `sg-sgp02` 上，地址 `https://lulu.altare.bhawk.de5.net`。

## 功能（v1.0）

- **快速计时**：10 / 15 / 20 / 25 / 30 / 45 分钟一键开始
- **自定义计时**：步进按钮 + 滑块，1~90 分钟
- **计时中**：倒计时圆环 + 番茄小人吉祥物（专注 / 暂停 / 开心 / 休息表情），可暂停 / 继续，屏幕常亮（Wake Lock），到点响铃 + 震动
- **提前结束**：必须二次确认（"继续加油" / "确定结束"），记录标记为"提前结束"
- **结束页**：彩纸 + 随机鼓励语（完成 / 提前结束各一组，不连续重复）+ 自我评价四选一（🤩 超级专注 / 😊 认真专注 / 😅 有点分心 / 😴 有点累啦），可跳过评价
- **历史记录**：今天 / 本周统计卡片、按天分组、全部 / 已完成 / 未完成筛选、显示计划与实际时长、评价表情、可删除（同样二次确认）
- **跨端同步**：打开网页即用、无登录。离线也能计时和记录（先存本机 outbox），联网后自动同步；服务端按 `updated_at` 做 LWW 合并，删除用 tombstone 防复活
- **儿童友好**：暖色圆润卡片、大按钮、中文提示语、PWA 可"添加到主屏幕"全屏运行、桌面/移动自适应

## 目录结构

```
docs/需求分析与技术选型报告.md   需求拆解 + 技术选型调研（2026-12-29）
docs/screenshots/                部署实测截图（首页 / 计时 / 二次确认 / 结束页 / 历史）
server/server.py                 后端 v0.2.0（Python 3.12 标准库 + sqlite3，零第三方依赖）
server/start.sh / stop.sh        服务器上的启停脚本（nohup + pid）
app/                             前端源码（Vue 3 + Vite 5 + TypeScript + vite-plugin-pwa）
  src/views/                     HomeView（首页）TimerPanel（计时中）DoneView（结束页）HistoryView（历史）
  src/components/                Mascot TimerRing EvalPicker ConfirmDialog BottomNav
  src/lib/                       store.ts（核心状态/计时/同步）encourage sound eval format id
  public/icons/                  PWA 图标（192 / 512 / 512-maskable / apple-touch-icon）
web/                             前端构建产物（npm run build 输出到这里，由 deploy.sh 上传）
deploy/deploy.sh                 一键上传 server/ 与 web/ 到 /opt/lulu 并重启
deploy/make_icons.ps1            用 PowerShell GDI+ 重新生成图标
deploy/patch_nginx.py            往 /etc/nginx/conf.d/altare-dispatch.conf 登记 lulu 分发（幂等）
tests/test_api.py                后端自测（20 项：校验 / 幂等 / LWW / 删除 tombstone / 备份 / 重启持久化 等）
tests/e2e.mjs                    真实浏览器 E2E（Edge headless + CDP，22 项）
```

## 服务器上的布局（/opt/lulu）

```
/opt/lulu/
  server.py          后端服务，监听 127.0.0.1:12180
  web/               前端静态资源（index.html / assets / sw.js / manifest.webmanifest / icons）
  data/lulu.db       SQLite 数据库（WAL）
  backup/            每日自动备份 lulu-YYYYMMDD.db，保留 14 份
  start.sh stop.sh   启停脚本；pid 写 /opt/lulu/lulu.pid，日志写 /opt/lulu/lulu.log
```

- 入口链路：`lulu.altare.bhawk.de5.net` → Cloudflare（bhawk.de5.net 区域）→ CNAME `edge.go.altare.global` → 容器 nginx `:25346`（按 `X-Forwarded-Host`/Host 分发）→ `127.0.0.1:12180`
- nginx 分发表 `/etc/nginx/conf.d/altare-dispatch.conf` 已加：`lulu.altare.bhawk.de5.net → lulu`、`lulu → 12180`（备份 `*.bak-20261229125457`）
- 平台重启恢复链 `/opt/webnote/start.sh` 末尾已追加 `/opt/lulu/start.sh`（备份 `start.sh.bak-*`）

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ok, service:"lulu", version, time}` |
| GET | `/api/sessions` | `{ok, sessions:[...]}`，按 startedAt 倒序，最多 2000 条 |
| POST | `/api/sync` | 请求 `{ops:[{op:"upsert",data:Session}\|{op:"delete",id,deletedAt}]}`；返回 `{ok, serverTime, result:{applied,deleted,skipped}, sessions}` |

Session 字段（camelCase）：`id, plannedSec, actualSec, startedAt, endedAt, completed, evaluation(1~4|null), device, createdAt, updatedAt`。
写入策略：`id` 不存在则插入；`tombstones` 里有的 id 拒绝复活；同 id 旧数据 `updatedAt` 更大则跳过（LWW）。请求体上限 512KB、单次最多 300 条 op。

## 开发与验证

```bash
# 前端构建（输出到 D:/tools-for-lulu/web）
cd D:/tools-for-lulu/app && npm run build

# 本地起后端（可选，默认数据写到 .tmpdata）
python D:/tools-for-lulu/server/server.py

# 后端自测（临时目录 + 12189 端口，不影响正式数据）
python D:/tools-for-lulu/tests/test_api.py

# 浏览器 E2E（默认测 http://127.0.0.1:12180，第 1 个参数可换地址，第 2 个参数为截图输出目录）
node D:/tools-for-lulu/tests/e2e.mjs

# 多尺寸一屏自适应走查（8 种尺寸 × 首页/倒计时页，外加极矮屏兜底滚动检查）
E2E_HOST_IP=104.18.0.106 node D:/tools-for-lulu/tests/responsive.mjs https://lulu.altare.bhawk.de5.net

# 公网 E2E（走真实 Cloudflare 边缘；默认把域名映射到 127.0.0.1，这里用 E2E_HOST_IP 改指 Cloudflare 任一边缘 IP）
E2E_HOST_IP=104.18.0.106 API_BASE=https://lulu.altare.bhawk.de5.net \
  node D:/tools-for-lulu/tests/e2e.mjs https://lulu.altare.bhawk.de5.net D:/tools-for-lulu/.tmpdata/shots-public

# 部署（本机 Git Bash；上传 server/ 与 web/ 到 /opt/lulu 并重启）
bash D:/tools-for-lulu/deploy/deploy.sh
```

```bash
# 远端查看状态
ALT="C:/Users/Administrator/.workbuddy/skills/altare-server/scripts/altare.sh"
bash "$ALT" run "ss -tlnp | grep 12180; tail -5 /opt/lulu/lulu.log; curl -fsS http://127.0.0.1:12180/api/health; echo"

# 经 nginx 入口验证（不走公网）
bash "$ALT" run "curl -fsS -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/api/health; echo"
```

## 一屏自适应（v1.0.1）

针对手机浏览器地址栏/工具栏占用可视高度后首页与倒计时页需要上下滑动的问题：
- 应用外壳改为 `100dvh` + 固定底栏高度变量 `--nav-space`，首页与倒计时页 `min-height: 100%` 并用 `flex + space-between` 分配剩余空间；
- 卡片内边距、快捷按钮、步进器、滑块、圆环直径、按钮高度与间距全部改用 `clamp()` 结合 `dvh`（并按 ≤680px / ≤640px 可视高度分档压缩），矮屏自动收紧、大屏舒展，不隐藏任何功能；
- 历史页在底栏之上独立滚动；极矮横屏等场景下内容自然增高并允许滚动兜底，避免裁切；
- 详见 `tests/responsive.mjs` 与 `docs/screenshots/home-390x680.png`、`timer-390x680.png`。

## 当前状态（2026-12-29 晚，已公网可用）

- ✅ Cloudflare DNS：`CNAME lulu.altare.bhawk.de5.net → edge.go.altare.global`（仅 DNS，proxied=false），记录 id `b17cbefa1900641de4dd6456eee5d0e3`
- ✅ 应用 v1.0.1 已部署：`/opt/lulu` 运行中，`/api/health` → `{"ok": true, "service": "lulu", "version": "0.2.0"}`；一屏自适应已上线
- ✅ 本地验证：`tests/test_api.py` 20/20 通过；`tests/e2e.mjs` 22/22 通过
- ✅ 部署环境验证：经 SSH 隧道走真实 nginx 入口跑 E2E 22/22 通过，截图见 `docs/screenshots/`
- ✅ **公网已开通（19:57 复核）**：Altare 边缘已登记 `lulu.altare.bhawk.de5.net`（端口 25346）。公网实测：`https://lulu.altare.bhawk.de5.net/api/health` 200 且带 `Server: cloudflare` + `CF-Ray`；首页 200、证书校验通过；`http://` 301 跳 `https://`；`/assets/*` 命中 1 年 immutable 缓存、`index.html` 为 `no-cache`。用无头 Edge 走公网 HTTPS 跑完整 E2E **22/22 通过**
- ✅ **一屏自适应验证（21:5x 公网复核）**：`tests/responsive.mjs` 在 360×640、375×667、390×680、390×844、430×932、768×1024、1280×800 共 7 种正常尺寸下，首页与倒计时页均 `scrollHeight ≤ clientHeight`、无按钮越界或被底栏遮挡（14/14）；390×480 极矮屏兜底可滚动（2/2）；本地完整 E2E 22/22 通过。测试产生的 Windows 记录已清理，保留了用户手机上的真实记录
- ℹ️ 备注：`/sw.js`、`/registerSW.js` 被 Cloudflare 区域级"浏览器缓存 TTL"改成 `public, max-age=14400`（边缘本身 BYPASS 不缓存），不影响功能，只是新版本 Service Worker 生效最多延迟约 4 小时；`index.html` 与接口无缓存，页面内容更新不受影响
- 📱 使用方式：iPad Safari 打开后「分享 → 添加到主屏幕」；Android Chrome 打开后菜单「安装应用 / 添加到主屏幕」，即可以全屏 App 形态运行
