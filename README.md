# Lulu工具屋（tools-for-lulu）

给女儿用的学习工具集合网页 App（原「LuLu 番茄钟」升级为「Lulu工具屋」），以 PWA 网页形式提供接近原生 App 的体验，部署在 Altare 沙箱 `sg-sgp02` 上，公网地址 `https://lulu.altare.bhawk.de5.net`。底部有「番茄钟」与「古诗文」两个工具：番茄钟包含计时首页与独立的计时记录页；古诗文包含背诵进度首页（学段列表+进度条）、篇目网格与全文阅读详情（背诵进度跨设备同步）。

> 版本约定：**前端 v1.6.0**（`app/package.json`）、**后端 v0.4.1**（`server/server.py` 的 `VERSION`，`/api/health` 返回后端版本号）。配套变更与历史见 [`CHANGELOG.md`](CHANGELOG.md)，第一轮 42 项审查问题及逐项修复状态见 [`docs/代码审查报告.md`](docs/代码审查报告.md)，第二轮残留问题与修复见 [`docs/代码审查报告-第二轮.md`](docs/代码审查报告-第二轮.md)，古诗文开发计划见 [`docs/古诗文模块开发计划.md`](docs/古诗文模块开发计划.md)。

## 功能

- **快速计时**：5 / 10 / 15 / 20 / 25 / 30 分钟一键开始
- **自定义计时**：步进按钮（限制在 1~90 分钟）+ 滑块，记住上次选择
- **计时中（清爽专注版）**：默认细圆环 + 大数字简洁视图（去动画/去重复提示/计时中收起底栏与多余顶栏信息，常亮状态平时只一颗小太阳、异常才提示可点击重试）；右上角「极简」一键切到超大数字 + 细进度线的极简专注模式（运行时仅留「暂停」，暂停后才出现继续/提前结束，记住选择）；屏幕常亮 Wake Lock 异常释放自动重申请，到点响铃 + 震动；关屏/锁屏/休眠唤醒后按绝对截止时间到点结算
- **提前结束**：二次确认（"继续加油" / "确定结束"），弹窗支持 Esc 取消与焦点循环；记录标记为"提前结束"
- **结束页**：全屏固定彩纸 + 随机鼓励语 + 自我评价四选一（🤩 超级专注 / 😊 认真专注 / 😅 有点分心 / 😴 有点累啦），可"先不评价"跳过；后台唤醒无声时点击吉祥物可重播提示音
- **计时记录（独立页面）**：番茄钟标题行右侧的「计时记录 ›」按钮进入独立页面（带「‹ 返回番茄钟」返回按钮，功能不变）：今天 / 本周统计卡片、按天分组（跨午夜自动刷新）、全部 / 已完成 / 未完成筛选、计划与实际时长、**补评**（点"补评"按钮或已有评价表情可修改）、删除（二次确认）
- **底部工具栏与全局导航**：两个紧凑小按钮「番茄钟 / 古诗文」，**只在工具主界面显示**；子页面（计时记录、古诗文年级篇目、诗文详情）隐藏底栏、仅通过顶部返回键返回，并支持浏览器/安卓系统返回手势（`history.state` 栈深）。计时专注中同样自动隐藏底栏
- **古诗文背诵（学段列表 → 篇目网格 → 全文阅读）**：古诗文首页按学段（小学/初中/高中）列出总篇数、已背篇数与底部进度条；点击进入年级详情，1 行 2 列展示全部篇目（同名自动带首句副标题，已背卡片淡绿底 + ✓）；点篇目进全文详情（完整标题、作者与朝代、原文、译文、作者/出处介绍），底部操作栏固定不随内容滚动（上一首 / 标记会背 / 下一首，学段内循环切换）。背诵进度存服务端 `lulu.db`（`progress` 表，按稳定 `pieceKey` LWW 合并），跨设备同步；离线可标记、联网自动补传。标记已背有即时鼓励反馈（按钮弹性 + 小星星彩纸 + 随机鼓励气泡 + 提示音/轻震动；取消标记安静退回）；达到今日 3/5 篇、学段 25%/50%/75%、整学段背完时有对应里程碑庆祝（尊重系统减少动画设置）
- **古诗文数据维护（更新只改数据库）**：内容库为 `server/poetry.db`（只读、与运行库 `lulu.db` 分离）。后续篇目有变动时，**只需更新并替换 `server/poetry.db`**（保持已有 `piece_key` 不变，并同步更新 `meta.piece_count`），执行 `bash deploy/deploy.sh` 即可自动上传、完整性校验（与 `meta.piece_count` 一致且可查询）、按需重启后端，前端无需改代码
- **跨端与多标签同步**：打开网页即用、无登录；离线可正常计时记录（本机 outbox），联网自动同步；多标签页间计时状态、完成页、outbox 实时同步合并；其他设备的删除通过服务端墓碑集合跨端传播
- **儿童友好与一屏自适应**：暖色圆润卡片、大按钮、`100dvh` + `clamp()` 分档压缩；番茄钟首页在正常手机/iPad/桌面尺寸**一屏完整显示且不可滑动**（极矮横屏仅在页内兜底滚动），计时记录页为独立滚动页面；PWA 可"添加到主屏幕"全屏运行
- **PWA 非打断更新**：检测到新版本时不强制刷新正在计时的页面，而是弹出「✨ 有新版本啦，点这里更新」浮动按钮，由用户点击后再更新；点击立即变「正在更新…」，直接对等待中的新 SW 发 `SKIP_WAITING` 并在激活切换或 2 秒兜底后刷新（`updateViaCache: 'none'` 绕过浏览器对 `sw.js` 的 HTTP 缓存）

## 目录结构

```
.github/workflows/ci.yml         GitHub Actions CI（lint / 生产依赖审计 / 构建 / 后端单测 / 格式单测 / E2E / 响应式）
.gitignore / .gitattributes      忽略数据库/密钥/临时文件；强制 shell/python/mjs/ts/vue 脚本使用 LF 换行
CHANGELOG.md                     更新日志（双组件版本说明）
docs/需求分析与技术选型报告.md   需求拆解 + 技术选型调研
docs/代码审查报告.md             42 项审查发现、A1–A4 复现证据与逐项修复状态
docs/screenshots/                实测截图
server/server.py                 后端 v0.4.1（Python 3.12 标准库 + sqlite3 WAL，零第三方依赖）
server/poetry.db                 古诗文只读内容库（207 篇：小学75/初中60/高中72；更新只需替换此文件后重新部署）
server/run.sh                    进程看护循环（异常退出自动拉起，正常停止不重启）
server/start.sh / stop.sh        启停脚本（pidfile + /proc cmdline 校验、等待健康检查、SIGTERM 优雅停机）
app/                             前端源码（Vue 3 + Vite 5 + TypeScript + vite-plugin-pwa，ESLint 9 + Prettier）
  src/views/                     HomeView TimerPanel DoneView HistoryView（计时记录）PoetryView（古诗文首页）PoetryStageView（篇目网格）PoetryPieceView（诗文详情）
  src/components/                Mascot TimerRing EvalPicker（键盘方向键）ConfirmDialog（焦点/Esc）BottomNav
  src/lib/                       store.ts（计时/同步）poetry.ts（古诗文状态/进度同步）local.ts（公共存储/时钟/密钥工具）swUpdate.ts encourage sound eval format id
  eslint.config.js / .prettierrc.json
  public/icons/                  PWA 图标（192 / 512 / 512-maskable / apple-touch-icon）
web/                             前端构建产物（npm run build 输出到此，已被 .gitignore 忽略，部署前构建）
deploy/deploy.sh                 一键部署：上传临时目录 → 校验完整性 → 原子切换 web（保留 web.prev 可回滚）→ 按需重启后端 → 数据条数不变校验
deploy/bootstrap.sh              服务器幂等自举（nginx 补丁 + nginx -t 后 reload + 启动恢复链登记 + 启动服务）
deploy/patch_nginx.py            往 /etc/nginx/conf.d/altare-dispatch.conf 登记 lulu 分发（幂等、自动备份、自身不 reload）
deploy/make_icons.ps1            用 PowerShell GDI+ 重新生成图标
tests/test_api.py                后端自测（93 项；自动在临时目录 + 随机空闲端口启动多个隔离实例）
tests/test_format.mjs            前端格式化/跨夏令时日期标签单测（6 项；需 node --experimental-strip-types）
tests/e2e.mjs                    真实浏览器 E2E（72 项；默认自启隔离后端，不碰正式数据）
tests/responsive.mjs             多尺寸/动态视口/横屏/大字体一屏自适应走查（60 项；默认自启隔离后端）
```

## 服务器布局（/opt/lulu）与配置

```
/opt/lulu/
  server.py          后端服务，监听 127.0.0.1:12180（LULU_PORT 可覆盖）
  run.sh             进程看护循环（被 start.sh 拉起）
  start.sh stop.sh   启停脚本；pid 文件 /opt/lulu/lulu.pid；正常停止标记 .stop_requested
  bootstrap.sh       基础设施幂等自举（容器重建后可一键恢复 nginx 与启动链）
  patch_nginx.py     nginx 分发登记脚本
  web/               前端静态资源（原子切换，web.prev 为上一份临时副本）
  data/lulu.db       SQLite 数据库（WAL；目录权限 700）
  data/lulu.log      应用日志（RotatingFileHandler，单文件 5MB，最多保留 3 份）
  data/lulu-supervisor.log   看护重启事件日志
  data/lulu-stdout.log       python 标准输出兜底重定向
  backup/            每日首次写入前快照 lulu-YYYYMMDD.db（保留 14 份）+ 每 6 小时滚动 latest.db
  .env               （可选，权限 600）环境变量文件，由 run.sh 以 set -a 自动加载，例如 LULU_API_KEY=...
```

### 环境变量一览

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LULU_PORT` | `12180` | 监听端口（仅绑 `127.0.0.1`） |
| `LULU_DATA` / `LULU_BACKUP` / `LULU_WEB` | `server/data`、`server/backup`、`web/`（本地）；`/opt/lulu/...`（run.sh） | 数据、备份、静态资源目录 |
| `LULU_LOG_FILE` | `DATA_DIR/lulu.log` | 应用日志路径（自动大小轮转 5MB×3） |
| `LULU_POETRY_DB` | `server/poetry.db` | 古诗文只读内容库路径（测试隔离或自定义位置用） |
| `LULU_API_KEY` | 空（不启用） | 非空时 `/api/sync`、`GET /api/sessions` 及全部 `/api/poetry/*` 接口要求请求头 `X-Lulu-Key` 匹配；`/api/health` 始终公开 |
| `LULU_RATE_LIMIT_PER_MIN` | `180` | 单 IP 每分钟 `/api/sync` 与 `/api/poetry/progress` 上限，超限 429（IP 取 `CF-Connecting-IP` / `X-Real-IP` / 对端 IP，不信任可伪造的 `X-Forwarded-For`） |
| `LULU_RATE_LIMIT_POETRY_PER_MIN` | `240` | 单 IP 每分钟古诗文只读内容接口（`stages`/`pieces`/`piece/{id}`）上限，超限 429 |
| `LULU_TEST_MODE` | 关闭 | 仅 `=1` 时开放测试专用 `/api/test-reset`、`/api/test-boom`（正式环境严禁开启） |

### 公网链路与无登录安全模型（重要，诚实说明）

- 入口链路：`lulu.altare.bhawk.de5.net` → Cloudflare → CNAME `edge.go.altare.global` → 容器 nginx `:25346`（按 `X-Forwarded-Host`/Host 分发，注入 `X-Real-IP`）→ `127.0.0.1:12180`。
- 平台重启恢复链：`/opt/webnote/start.sh` 末尾已登记 `/opt/lulu/start.sh`（由 `bootstrap.sh` 幂等维护，改动前自动备份）。nginx 容器监听配置在 `/etc/nginx/conf.d/altare-ports.conf`，分发表 `map` 在 `/etc/nginx/conf.d/altare-dispatch.conf`。
- 防护已内置：`Content-Type: application/json` 强制校验（拦截跨站表单 CSRF，返回 415 并关闭连接）、无 CORS 允许头、按 IP 限流 429、单批删除 ≤100（总 op ≤300、body ≤512KB）、`Content-Length` 严格校验、CSP / `X-Frame-Options: DENY` / `nosniff` / `Referrer-Policy` 等安全头、静态路径穿越防护、删除墓碑与每日写前备份兜底。
- **默认模式（不配 `LULU_API_KEY`）**：保持"任何人打开网址即可用、免登录"。这意味着任何知道域名的人技术上都能匿名读写接口——这是无登录产品的固有取舍。
- **推荐加强模式（启用共享密钥，仍免登录）**：在服务器 `/opt/lulu/.env` 写入 `LULU_API_KEY=<随机长串>` 后重启（`/opt/lulu/stop.sh && /opt/lulu/start.sh`）。然后在**你自己的每台设备**（Android 手机、iPad）的浏览器控制台各执行一次（或写入 PWA 的 localStorage）：
  ```js
  localStorage.setItem('lulu.apiKey', '<随机长串>')
  ```
  前端同步时会自动带上 `X-Lulu-Key`。**密钥只存在你自己的设备 localStorage 里，不打包进公开 JS**（不要用 `VITE_LULU_API_KEY` 打包进公开仓库/bundle，那会被抓包源码看到而形同虚设）。他人若未带密钥直接调用接口将收到 401。iPad 主屏幕 PWA 若不方便开控制台，可先用 Safari 网页模式设置后再添加到主屏幕（同源 localStorage 共享策略以 iOS 版本为准，若隔离可在 PWA 内用同一域名链接打开控制台不便时保持默认模式）。如果忘记带密钥，接口返回 401，前端会显示"同步重试中"并保留本地记录不丢失。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ok, service:"lulu", version:"0.4.1", time}`（公开，供看护与探活） |
| GET | `/api/sessions` | `{ok, sessions:[...]}`，按 `startedAt DESC, endedAt DESC, seq DESC`，最多 10000 条（受 `LULU_API_KEY` 保护，若启用） |
| POST | `/api/sync` | 要求 `Content-Type: application/json`。请求 `{ops:[{op:"upsert",data:Session}\|{op:"delete",id,deletedAt}]}`；返回 `{ok, serverTime, result:{applied,deleted,skipped,...}, sessions, deletedIds}`（`deletedIds` 为最近墓碑 id，供客户端移除已被其他设备删除的本地缓存） |
| GET | `/api/poetry/stages` | 学段列表与总篇数（按 小学→初中→高中 排序）；弱 ETag/304；只读库 `server/poetry.db`（`LULU_POETRY_DB` 可覆盖） |
| GET | `/api/poetry/pieces?stage=小学` | 某学段篇目简表（`id, pieceKey, title, disambiguation, author, authorKind, dynasty, genre, firstLine`），按 id 升序；非法 stage 400 |
| GET | `/api/poetry/piece/{id}` | 单篇详情（原文、译文、节选范围、JOIN authors 的作者介绍含 bio/alias/代表作）；非法 id 400、不存在 404 |
| GET | `/api/poetry/progress` | 全部背诵进度 `[{pieceKey, marked, updatedAt, device}]`（存主库 `progress` 表，纳入备份） |
| POST | `/api/poetry/progress` | 进度同步（强制 JSON，CSRF 防护）：`{items:[{pieceKey, marked(0或1), updatedAt, device}]}`（≤300 条）；LWW 合并，无效 `pieceKey` 跳过并回传 `result.invalidIds`；结构错误 400 |
| OPTIONS | `/api/*` | 204，不输出 `Access-Control-Allow-Origin`（仅允许同源浏览器调用） |
| PUT/PATCH/DELETE | 任意 | 405 并带 `Connection: close`（避免未读请求体污染 keep-alive 流） |

Session 字段（camelCase）：`id, plannedSec, actualSec, startedAt, endedAt, completed, evaluation(1~4|null), device, createdAt, updatedAt, seq?`。
写入策略：id 必须匹配 `[A-Za-z0-9_-]{8,64}`；客户端 `updatedAt`/`deletedAt` 越界（超出 `[服务端now - 365天, 服务端now + 5分钟]`）会被钳制为服务端当前时间，防止"未来时间冻结记录"或"超大 deletedAt 永久封死"；tombstone 存在期间拒绝该 id 复活（tombstone 满 90 天且对应会话不存在时清理）；同 id 比较 `updatedAt`（LWW，客户端使用 `serverTime` 校准后的时钟生成时间戳）。

## 开发与本地验证

前置要求：Python 3.12+、Node.js 22+（E2E 使用 Node 内置 WebSocket 驱动 CDP，零 npm 第三方测试依赖）、本机安装 Edge 或 Chrome。

```bash
# 1. 前端安装、代码检查、生产依赖审计、构建（输出到仓库根目录 web/）
cd app
npm ci
npm run lint            # ESLint 9 flat config
npm run format:check    # Prettier 检查（也可 npm run format 自动格式化）
npm audit --omit=dev    # 生产依赖漏洞检查（仅 vue 一个生产依赖）
npm run build           # 先 vue-tsc --noEmit 类型检查，再 vite 构建 + PWA 生成
cd ..

# 2. 本地手动启动后端（可选；默认监听 127.0.0.1:12180，数据默认写 server/data、备份写 server/backup，
#    也可通过 LULU_DATA / LULU_BACKUP / LULU_PORT 指定；想自己测干净环境建议指向临时目录）
python server/server.py

# 3. 后端接口回归测试（53 项；自动在系统临时目录 + 随机空闲端口启动隔离实例，无需先手动起服务）
python tests/test_api.py

# 4. 格式化/日期单测（6 项，含 America/New_York 夏令时子进程验证；Node 22.6+ 支持 --experimental-strip-types）
node --experimental-strip-types tests/test_format.mjs

# 5. 浏览器 E2E（39 项）与响应式走查（26 项）
#    不传参数时：自动在临时目录 + 随机端口自启带 LULU_TEST_MODE=1 的隔离后端（使用刚构建好的 web/），结束自动清理临时后端与数据。
#    截图默认保存在 .tmpdata/ 下；通过参数 [baseUrl] [outDir] 可指定目标与截图目录。
#    安全保护：传入外部 baseUrl 时只允许 127.0.0.1/localhost 回环地址；指向公网必须显式设 E2E_ALLOW_PUBLIC=1（e2e 会写入测试记录，绝不往正式库跑！）。
#    浏览器探测：优先读环境变量 BROWSER_PATH，否则按 Windows / Linux / macOS 常见 Edge / Chrome 路径自动查找。
node tests/e2e.mjs
node tests/responsive.mjs

# 指定本机其它隔离实例或自定义浏览器路径的示例：
BROWSER_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node tests/e2e.mjs

# 6. 部署到 Altare 服务器（本机 Git Bash，依赖本机 altare-server skill 的脚本或 ALTARE_SCRIPT 指定路径）
cd app && npm run build && cd ..
bash deploy/deploy.sh

# 如需在服务器上重新自举 nginx 分发与启动链（例如容器重建后）：
# 先把 deploy/bootstrap.sh 与 deploy/patch_nginx.py 放到 /opt/lulu/（新版 deploy.sh 已自动同步这两个文件），然后：
bash /opt/lulu/bootstrap.sh
```

远端状态查看与入口链路验证：

```bash
ALT="C:/Users/Administrator/.workbuddy/skills/altare-server/scripts/altare.sh"
bash "$ALT" run "curl -fsS http://127.0.0.1:12180/api/health; echo; tail -5 /opt/lulu/data/lulu.log"
bash "$ALT" run "curl -fsS -H 'X-Forwarded-Host: lulu.altare.bhawk.de5.net' http://127.0.0.1:25346/api/health; echo"
```

## CI 与依赖审计说明

- GitHub Actions 工作流 `.github/workflows/ci.yml` 在 `windows-latest`（预装 Edge）+ Python 3.12 + Node 22 上执行：`npm ci`、`npm run lint`、`npm audit --omit=dev`、`npm run build`、`test_api.py`、`test_format.mjs`、`e2e.mjs`、`responsive.mjs`。
- `npm audit`（不加 `--omit=dev`）若报告 minimatch / vue-tsc 传递依赖的告警，均属于**本地构建工具链的开发依赖**，不会进入浏览器产物或 Python 服务端；未盲目执行 `npm audit fix --force`（会强制跨大版本升级 `vue-tsc@3` 带来 tsconfig 破坏性变更），生产运行依赖保持零已知漏洞。

## 时区与计时说明

- 计时截止时间以墙钟绝对时间 `endAt` 为准，暂停时保存剩余毫秒数：设备合盖/锁屏休眠后 `performance.now()` 在部分系统（iOS/macOS）会停摆，而墙钟 `Date.now()` 与休眠前的绝对截止时间比较依然准确，唤醒即可立即结算完成。
- 所有"今天 / 本周 / 几点几分 / 分组日期"统一按**本机当前时区**显示；跨时区设备各自看本地时钟，日期天数差使用本地日期分量换算（不受夏令时 23/25 小时日影响）。同步时间戳以服务端 `serverTime` 校准，跨端 LWW 冲突裁决不受某台设备手动调快时钟影响。

## 使用方式与真机验收清单（需真机手动确认项）

- iPad：Safari 打开 `https://lulu.altare.bhawk.de5.net` →「分享」→「添加到主屏幕」。
- Android：Chrome 打开 → 菜单「安装应用 / 添加到主屏幕」。
- 自动化测试已覆盖 9 组静态尺寸 + 不刷新动态缩放视口 + 横屏旋转 + 120% 大字体 + 休眠唤醒到点 + 弱网/503/断网恢复，但以下依赖真实硬件与系统权限的行为仍需真机确认：
  1. iPad 主屏幕全屏模式下 `dvh` 与刘海/圆角安全区（`viewport-fit=cover`）显示效果、地址栏收起/展开无跳动。
  2. 锁屏或切后台几分钟后到点：Web Audio 铃声音量（iPad 静音拨片/专注模式可能静音 Web Audio，需确认媒体音量）与 Wake Lock 是否持续。
  3. 手机系统键盘弹出/输入法切换时的显示（本 App 无文本输入框，仅历史补评点击按钮，无键盘遮挡场景）。
  4. 若使用了 Cloudflare 区域级"浏览器缓存 TTL"把 `sw.js` 覆盖为 `max-age=14400`：源站已对 `sw.js` 返回 `Cache-Control: no-cache`；如边缘仍改写浏览器缓存时间，可在 Cloudflare 控制台「Rules → Cache Rules」为 `lulu.altare.bhawk.de5.net/sw.js` 加一条 `Bypass cache` 规则，让 Service Worker 脚本更新更即时（前端已有 30 分钟定时与回前台主动 `registration.update()` 兜底）。
  5. **后台/锁屏到点提醒**：开始计时时会请求系统通知权限（仅首次、需用户同意）。切到其它应用或锁屏后，页面定时器会被浏览器节流；本 App 已用"精确到点定时器 + 回前台/获得焦点立即补判 + 隐藏态系统通知"三重兜底。请真机确认：切后台超过计时时长后，回到页面是否立即显示完成页；授权通知后隐藏态到点是否弹出系统通知。若系统彻底杀死页面（非后台），则仍无法提醒（需二期 Web Push）。
  6. **古诗文背诵与跨端同步**：在安卓与 iPad 真机上分别标记/取消标记已背篇目，确认另一端刷新/切回前台后进度一致；打开长古文（如含 1,000+ 字单段译文的篇目）确认滚动流畅、底部操作栏与安全区无遮挡、系统返回手势可从详情 → 篇目列表 → 首页逐级返回。
