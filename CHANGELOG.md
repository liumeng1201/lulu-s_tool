# 更新日志（CHANGELOG）

本项目采用双组件版本号：
- **前端版本**（`app/package.json`）：当前 **v1.6.0**
- **后端版本**（`server/server.py` 的 `VERSION`，`/api/health` 返回）：当前 **v0.4.1**

两者独立演进，部署时保持兼容（同一提交的前后端配套发布）。

## 2026-12-31 — 前端 v1.6.0 / 后端 v0.4.1（古诗文背诵：动效鼓励反馈 A + 里程碑庆祝 B）

- **A 即时反馈（每标记一篇「已会背」）**：按钮弹性回弹 + 绿色「✓ 已会背」过渡；小星星/彩纸粒子从按钮处向上散开（局部 10 片，不铺满屏幕）；操作栏上方冒出随机短鼓励气泡（18 条轮换、2.3 秒自动淡出，不遮挡正文不拦截操作）；清脆双音提示音（跟随顶栏喇叭开关静音）+ 轻震动；取消标记时安静退回并收起气泡，不弹负面提示。
- **B 里程碑庆祝**：今日已背达到 3 篇 / 5 篇（每天每档一次）；学段进度跨过 25% / 50% / 75% 时金色里程碑气泡 + 22 片彩纸 + 明亮小琶音；**学段全部背完**时居中庆祝卡片（🎉 + 表扬 + 「继续加油」按钮，4.6 秒自动收起）+ 34 片彩纸 + 完成旋律。
- 无障碍与不打扰：尊重系统「减少动画效果」（开启时只保留文字气泡）；鼓励语均为正向短句；阅读页出现更新浮钮时会自动避开鼓励气泡位置。
- 测试：E2E 新增 5 项（即时反馈三件套、取消标记静默、3 篇里程碑、25% 里程碑、全部背完庆祝卡片与关闭），共 79 项通过；响应式 60、后端 93 通过。

## 2026-12-31 — 前端 v1.5.2 / 后端 v0.4.1（篇目卡片精简与长标题跑马灯）

- 年级篇目卡片移除体裁标签（古诗词/古文），信息更清爽；标题超长（超过卡片宽度）时自动开启无缝循环跑马灯滚动显示完整名称，短标题保持静止（带 ellipsis 兜底）；鼠标悬停 title 亦可查看全名。后端版本不变（v0.4.1）。

## 2026-12-31 — 前端 v1.5.1 / 后端 v0.4.1（古诗文审查问题集中修复）

- **前端修复**：
  - `poetry.ts`：`stageTotals` 读取改为 `readListLS`（原 `readLS` 把整数组传给元素校验函数导致离线缓存恒为空）；`loadHome` 改为 stale-while-revalidate（有缓存先秒开，后台静默校验 ETag/304，替换 `poetry.db` 可自动更新）并改为 `Promise.all` 并发拉取三学段；`loadHome` 失败改用独立的 `scheduleHomeRetry`（不再误调 `syncProgress`）；`401` 鉴权失败不再无限指数退避重试；`setMarked` 复用单次单调时间戳 `Math.max(serverNow(), prev + 1)`；`isStageList` 补 `id` 数值校验；`fetchPiece` 区分 `auth`/`offline`/`error` 状态。
  - `PoetryStageView.vue`：`scrollMemory` 移至普通 `<script>` 模块级（`<script setup>` 内变量会在每次挂载时重建）且改用 `onBeforeUnmount` 保存（`onUnmounted` 时 DOM ref 已置 `null`），彻底修复返回列表滚动位置丢失；首行 `.grid-scroll` `padding-top` 提至 `10px` 避免 ✓ 角标顶部被裁剪；去除高中副标题中硬编码的 `72`。
  - `PoetryPieceView.vue`：`prevId`/`nextId` 守卫 `index < 0`；标题/副标题/元信息收拢到 `.pp-header-block` 优化间距；错误态区分鉴权/离线提示。
- **后端修复**：`PoetryStore` 改为单只读连接 + 独立锁 + `close()`（避免 `ThreadingHTTPServer` 每请求新建连接与未显式关闭）；`/api/poetry/pieces` 改为精确路径匹配（防 `/api/poetry/piecesfoo` 误判 400）；`/api/poetry/piece/{id}` 改为 ASCII 1–9 位数字正则（防 `²` 等 Unicode 数字或超大整数触发 500）。
- **部署与文档**：`deploy.sh` 改用 `meta.piece_count` 校验而非写死 `207`；清理 `CHANGELOG.md` 重复 `v1.4.2` 标题，补齐 `README.md` 与 `docs/古诗文数据库schema说明.md`；扩充 `test_api.py` 与 `e2e.mjs` 回归用例。

## 2026-12-31 — 前端 v1.5.0 / 后端 v0.4.0（古诗文背诵模块上线 + 全局子页面导航收口）

按两轮审核通过的开发计划（`docs/古诗文模块开发计划.md`）实施：

- **古诗文内容库与 API（后端 v0.4.0）**：`server/poetry.db` 随仓库发布（207 篇：小学 75 / 初中 60 / 高中 72），服务端以只读 `immutable` 连接访问（`LULU_POETRY_DB` 可覆盖），独立锁 + 文件指纹自动重连（部署替换后自动读到新库）。新增 `GET /api/poetry/stages`（显式学段顺序）、`GET /api/poetry/pieces?stage=`、`GET /api/poetry/piece/{id}`（JOIN authors 取作者介绍），支持弱 ETag/304 与 `private, no-cache` 及独立限流器（默认 240/min）。新增 `GET/POST /api/poetry/progress`（camelCase 契约、LWW、`updatedAt` 钳制、单条失效键跳过并回传 `invalidIds`、结构错误 400/415），进度存主库 `progress` 表（以 `pieceKey` 为主键），纳入写入前备份与滚动备份，`test-reset` 同步清理。
- **背诵进度跨设备同步**：前端新增 `poetry.ts`（乐观标记 + outbox 指纹合并 + 离线自动补传 + 断网不回滚 + 跨标签合并），顶栏同步状态胶囊聚合番茄钟与古诗文两个模块状态；公共存储/时钟/密钥工具抽取到 `local.ts` 复用。
- **全局导航收口**：底部「番茄钟 / 古诗文」只在两个工具的主界面显示，子页面（计时记录、古诗文年级篇目、诗文详情）一律隐藏底栏、仅顶部返回；引入 `history.state` 栈深支持系统返回手势（底栏切换用 `replaceState` 不污染历史；计时专注/结束页弹出时拦截系统返回不误弹底层栈）。
- **三层页面**：学段列表带总篇数/已背数与底部进度条；年级篇目为 1 行 2 列网格（已背淡绿底 + ✓，同名篇目显示辨识副标题，记忆并恢复列表滚动位置）；诗文详情展示完整标题、作者、原文、译文、作者/出处介绍（正文与译文可选中复制，译文行高放宽适配长段阅读），底部「上一首 / 标记会背 / 下一首」以 flex 常驻不随内容滚动。
- **部署**：`deploy.sh` 增加 poetry.db 上传、完整性校验、纳入重启判断与 progress 行数不减少校验。测试规模更新：`test_api.py` 90 项、`e2e.mjs` 67 项（含进度跨设备同步）、`responsive.mjs` 60 项。

## 2026-12-30 — 前端 v1.4.2 / 后端 v0.3.1（自定义计时 + 按钮与 − 按钮风格统一）

- 自定义计时步进器的「+」按钮移除实心番茄红样式，改为与「−」完全一致的白底圆形按钮（深色符号、内描边 + 浅厚阴影、同样按压动效），对称协调；「开始专注」保持唯一实心红主按钮。
- 纯样式改动；E2E 58/58、响应式 58/58 复测通过。

## 2026-12-30 — 前端 v1.4.1 / 后端 v0.3.1（预设按钮风格统一与底栏选中态柔化）

- 快速开始「25 分钟」由实心番茄红改为与其他 5 个预设一致的浅番茄糖果风格（`--tomato-soft` 底、`#b23a2e` 字、`#f2b4ab` 浅厚阴影），6 个预设视觉权重一致，「开始专注」保持唯一实心主按钮。
- 底部工具选中态由实心番茄红块 + 白字改为柔和浅番茄底 + 深番茄色文字 + 细描边浅阴影（`--tomato-soft` / `#b23a2e` / 1.5px inset ring），仍清晰标示当前工具但不再抢内容注意力。
- 纯样式改动，无逻辑与数据变更；E2E 58/58、响应式 58/58 复测通过。

## 2026-12-30 — 前端 v1.4.0 / 后端 v0.3.1（计时记录拆为独立页、番茄钟恢复一屏不可滑动、紧凑双工具底栏）

- 番茄钟标题行右侧新增「计时记录 ›」小胶囊按钮（替换原「快速计时 · 历史记录」文案），点击进入独立的「我的计时记录」页面；记录页顶部有「‹ 返回番茄钟」按钮，空状态「去开始计时」同样返回番茄钟；记录页功能与样式保持不变，自带单一滚动容器。
- 番茄钟首页移除历史区与分隔线，恢复之前的一屏不可滑动效果（正常手机/iPad/桌面尺寸零滚动，极矮横屏在页内兜底滚动）；补充中等高度视口（≤820px）的块间距微调以抵消标题行高度。
- 底部工具栏常驻两个紧凑按钮「番茄钟 / 古诗文」（保持白底卡片风格，高度缩小为 46px，占用高度由 80px 降至 58px）；计时专注中仍自动隐藏；「古诗文」为干净的「准备中」占位页，为后续古诗词背诵功能预留。
- 测试更新：E2E 58 项（独立记录页进入/返回、古诗文占位与底栏切换、紧凑底栏尺寸等）、响应式 58 项（首页 10 尺寸/动态视口/大字体一屏校验、独立记录页单滚动容器、古诗文占位页、紧凑底栏占用）。

## 2026-12-30 — 前端 v1.1.1 / 后端 v0.3.1（第二轮审查修复：数据 resilience、后台提醒可靠性、打磨）

对应 `docs/代码审查报告-第二轮.md` 的 P1×5 + P2×14，按三批实施：

### 批次一（数据 resilience + 资源边界）
- 跨标签 `sessions` 缓存由"整表替换"改为与 sync 共用的 `mergeServerSessions` 合并（按 `updatedAt` 取新、保留本地独有项、依墓碑剔除），不再因另一标签较贫乏缓存而丢本地历史（R1 回归）。
- 列表型 localStorage 读取改逐元素过滤（`readListLS`），混入个别坏元素只丢坏元素、保留好记录/好操作，不再"全有或全无"连坐（R2 回归）。
- `RateLimiter` 改有界 LRU（上限 4096 key）+ 每 key 滑动窗口，伪造来源洪水下字典不再无界增长（R3 回归）。
- `GET /api/sessions` 纳入独立限流（`LULU_RATE_LIMIT_GET_PER_MIN`，默认 60/min），防匿名高频拉全量列表。

### 批次二（后台到点提醒可靠性）
- 为当前计时挂精确到 `endAt` 的 `setTimeout`（开始/继续/恢复/跨标签同步时 arm，暂停/结束时 clear），比 250ms 轮询更准。
- 新增 `focus` / `pageshow` 与 `visibilitychange` 统一的回前台补判：隐藏期间被节流的到点判定在回到前台/获得焦点时立即结算。
- 开始计时时 opportunistic 请求系统通知权限；隐藏态到点用 `Notification` 兜底提醒（需用户授权）。真机验收清单补"后台/锁屏到点"项。

### 批次三（P2 打磨与一致性）
- 暂停/提前结束先刷新 `nowTick` 再算剩余，消除 ≤1s 偏差。
- 抽 `useModalFocus` composable（焦点初始/Tab 循环/Esc/关闭恢复），`ConfirmDialog` 与 `DoneView` 共用；DoneView 补齐模态焦点管理。
- 同步用 `navigator.locks` 选主（ifAvailable），同一时刻仅一个标签真正发起 sync；移除无接收方的 `'synced'` 死消息。
- 本地会话缓存上限 2000 条（超出保留最近），防 localStorage 配额撑满；outbox 不受限。
- 统计/历史分组改订阅仅跨天跳动的 `dayTick`，不再每秒 O(n) 重算。
- `run.sh` supervisor/stdout 日志 >1MB 简单轮转；`backup/` 目录 chmod 700（bootstrap 与写备份时）。
- `Server` 头不再泄露版本（`version_string` 覆写）；新增 `LULU_TRUST_CF_HEADER` 开关控制是否信任 `CF-Connecting-IP`。
- 并发满时回明确 503 再关连接（而非静默重置）；较大 JSON 响应 gzip + `Vary: Accept-Encoding`。
- delete 语义统一：墓碑时间不早于会话 `updated_at`，写墓碑同时删净会话行，消除 sessions/deletedIds 自相矛盾。
- 304 响应补 `Connection: close`（当已置位）；`index.html` 补 `noscript` 与 `format-detection`；CI 增加 `format:check`。

### 验证
- `test_api.py` 58/58、`test_format.mjs` 6/6、`e2e.mjs` 42/42、`responsive.mjs` 26/26、ESLint/Prettier/构建/shell 语法全通过。

## 2026-12-30 — 前端 v1.3.0 / 后端 v0.3.1（升级为 Lulu工具屋：计时历史合并页与新预设）

用户希望把工具做成学习工具集合（后续加古诗词背诵），本次调整：
- **快速开始数值**：由 10/15/20/25/30/45 改为 **5 / 10 / 15 / 20 / 25 / 30 分钟**（保持 3×2 网格）。
- **计时与历史合并为单页「番茄钟」**：新增 `PomodoroView.vue`，上方放计时区（HomeView），分隔线下方直接是历史记录（HistoryView 统计/筛选/补评/删除原样保留），外层 `.pomo-scroll` 作为唯一滚动容器（`.main` 仍 `overflow: hidden`），无需切标签。正在倒计时时仍显示专注计时视图（TimerPanel），结束回到合并页。
- **改名 Lulu工具屋**：`index.html` 标题与 `apple-mobile-web-app-title`、PWA manifest `name`/`short_name`/`description`、顶栏品牌（🧰 Lulu工具屋）全部更新（icon 图标暂保留番茄形象）。
- **工具级导航预留扩展**：新增 `lib/tools.ts` 注册表 `TOOLS`（当前仅 `pomodoro` 一项），`BottomNav.vue` 改为通用工具切换组件；`TOOLS.length === 1` 时不渲染底栏（`--nav-space` 归零把空间给内容），以后在 `TOOLS` 加入「古诗词背诵」并挂载视图即自动出现底部多工具切换栏。
- 测试：E2E 新增品牌名/标题、预设数值精确匹配、合并页同屏断言并去掉切标签步骤（53/53）；响应式改为验证合并页单滚动容器、计时按钮首屏可达、无嵌套滚动（52/52）。

## 2026-12-30 — 前端 v1.2.1 / 后端 v0.3.1（修复“点更新没反应”）

- 用户反馈「有新版本会有提示，但是点击之后没有反应」。根因：原实现依赖 `virtual:pwa-register`（vite-plugin-pwa `prompt` 模式）的 `updateSW()`，其内部**只发送 `SKIP_WAITING` 消息，`_reloadPage` 参数并未使用**，是否刷新完全依赖 workbox-window 后续派发 `controlling` 且 `event.isUpdate === true`。当页面未被旧 SW 控制（`clientsClaim: false` 下会出现）、或在多标签下触发时机不吻合时，新 SW 虽然可能已在后台激活，但页面既不刷新、浮钮也不收起，表现为“点了没反应”；且点击瞬间按钮无任何文字反馈。
- 修复：`swUpdate.ts` 改为直接基于原生 `navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })` 管理更新（不再依赖 workbox-window 的事件链）：
  - 通过 `installing` 状态机与 `reg.waiting` 检测待激活的新版本（首装不误报）。
  - 点击后立即置 `swUpdating = true`，按钮立即变成「正在更新…」并禁用防连点。
  - 直接向 `registration.waiting` 发送 `SKIP_WAITING`（1s 幂等补发一次）；同时监听 `controllerchange` 刷新；并加 **2 秒兜底定时器强制 `reload()`**；若点击时发现已无 `waiting`（如别的标签已激活），直接刷新。
  - `updateViaCache: 'none'` 使页面打开时的版本检查也绕过 HTTP 缓存拉 `sw.js`（应对 Cloudflare 将 `sw.js` 浏览器缓存改成 4 小时）；保留 30 分钟与回前台主动 `registration.update()`。
- 回归：E2E 改为在隔离临时 `web` 目录副本上测试，中途真实改写 `sw.js` 并 `registration.update()` 触发新版本安装 → 断言浮钮出现、点击即时反馈、页面真实刷新且新 SW 接管、浮钮不残留（E2E 共 50 项全过）。

## 2026-12-30 — 前端 v1.2.0 / 后端 v0.3.1（计时页清爽化：A 圆环简洁 + B 极简专注可切换）

用户希望倒计时页面更清爽、帮助保持专注。按用户选定「A + B 可切换」实现（默认 A，记住选择、跨标签同步）：

- **计时中收起干扰元素**：底部导航在计时期间隐藏（同时 `--nav-space` 归零，把空间让给计时区，结束后自动恢复，防误触去看历史）；顶栏隐藏「已同步」胶囊与品牌文字（保留小图标与声音开关），背景转透明。
- **A · 默认「细圆环简洁」**：去掉浮动吉祥物（`bob`）、闪烁圆点（`pulse`）、「保持屏幕亮着…」重复提示句；进度环描边由 16 减至 9 更细更淡；大数字 + 小号「目标 X 分钟」；按钮改为柔和浅番茄色「暂停」（暂停后变实心「继续专注」）+ 小字「提前结束计时」（二次确认弹窗不变）。
- **B · 「极简专注」**：右上角低调小按钮「极简」一键切换（B 中显示「圆环」切回）；只剩超大时间数字 + 一条 3px 细进度线 + 小目标文字，以及底部描边小「暂停」键；**极简运行时隐藏「提前结束计时」**，暂停后才显示「继续专注 / 提前结束计时」，减少冲动放弃。
- **常亮提示「平时隐身、异常才说话」**：常亮生效只显示一颗 17px 绿色小太阳（固定高度槽位不跳动）；暂停显示「常亮已暂停」；未生效才显示橙色小胶囊「未常亮 · 点开启」可点击重试；不支持则显示「不支持常亮」带说明 tooltip。
- 选择写入 `localStorage('lulu.zenMode.v1')` 并经 `storage` 事件跨标签同步。
- 测试：E2E 新增 A 无干扰元素/底栏隐藏、A→B 切换运行态无圆环且隐藏提前结束并持久化、切回 A 恢复共 3 项（合计 47/47）；响应式新增各尺寸 timer-zen 检查，并将极矮兜底断言升级为「一屏直接放下（更好）或单容器可滚到底」（精简后连 390×480 与 844×390 都一屏放下），合计 52/52。

## 2026-12-30 — 前端 v1.1.3 / 后端 v0.3.1（屏幕常亮状态提示）

- 计时页在「专注中… / 已暂停」旁新增屏幕常亮（Screen Wake Lock）实时状态胶囊：生效显示绿色「🌞 屏幕常亮中」；暂停显示「暂停时不常亮」；未生效显示橙色「未常亮 · 点我开启」（点击以用户手势重新申请唤醒锁，应对省电模式限制或切后台重入）；浏览器/模式不支持（如旧版 iPadOS 主屏幕 PWA）显示「此设备不支持常亮」，悬停/长按提示改用 Safari 或临时调系统自动锁定。
- E2E 新增计时中与暂停后常亮提示两条断言（44 项）；响应式 42 项全过，确认新增胶囊不破坏一屏布局。

## 2026-12-30 — 前端 v1.1.2 / 后端 v0.3.1（结束页一屏自适应）

- 用户反馈"计时结束页面内容仍会超出屏幕需要下滑"。根因：`DoneView` 此前只有 `overflow-y: auto` 兜底，各块尺寸/外边距固定（吉祥物 128px、块间距 16–22px、按钮 62px 等），内容总高约 700–740px，超出多数手机可视高度。
- 修复：
  - `.done-body` 改为占满一屏的 flex 容器（`min-height: 100%` + `justify-content: space-between` + 子元素 `flex-shrink: 0`），所有字号/吉祥物/卡片内边距/评分选项尺寸改用 `dvh` 的 `clamp()`；
  - 针对 ≤680px 与 ≤520px 可视高度分档进一步压缩；极矮横屏仍由 `.done` 单滚动容器兜底（底部按钮可达）；
  - 移除 `.done-body` 自带的 `rise` transform 入场动画（外层已有 `fade` 过渡）：消除入场瞬间变换导致的滚动条闪现与无头测量抖动；
  - 结束页按钮焦点描边改为主题番茄色（替代默认黑框）。
- `tests/responsive.mjs` 新增结束页覆盖：9→10 组静态尺寸（含新增 390×640，取最高的 completed 变体 + 长鼓励语压力测）、极矮兜底、不刷新动态改视口与横屏、120% 大字体（共 42 项，全过）。另用真实"计时→提前结束→确定"流程在 390×844 / 375×667 / 360×640 实测 `scrollHeight == clientHeight`、底部按钮在视口内。

## 2026-12-29 — 前端 v1.1.0 / 后端 v0.3.0（安全、同步可靠性、多标签一致性与工程化大修）

对应 `docs/代码审查报告.md` 的 P0 / P1 / P2 三批修复：

### 后端 v0.3.0
- **安全加固**：`/api/sync` 强制 `Content-Type: application/json`（防 CSRF 简单请求，错误类型返回 415 并关闭连接）；同源不输出 CORS 允许头；按 IP 滑动窗口限流（默认 180 次/分，超限 429，IP 取 `CF-Connecting-IP`/`X-Real-IP`/对端 IP，防伪造 `X-Forwarded-For`）；单次删除操作上限 100、总 op 上限 300、请求体上限 512KB。
- **可选接口密钥**：设置环境变量 `LULU_API_KEY` 后，`/api/sync` 与 `/api/sessions` 校验 `X-Lulu-Key`（`hmac.compare_digest`）；默认不设置以保持“打开即用、无登录”。
- **时间戳与数据完整性**：客户端 `updatedAt`/`deletedAt` 钳制在 `[now-365d, now+5min]` 之外越界重置为服务端当前时间，杜绝“未来时间冻结记录”和“超大 deletedAt 永久压制”；`delete` 与 `upsert` 统一校验 id 字符集；新增 `seq` 单调列并自动迁移旧库；排序统一 `started_at DESC, ended_at DESC, seq DESC`。
- **墓碑与删除传播**：`/api/sync` 响应新增 `deletedIds`（最近 10000 条墓碑 id），用于客户端剔除其它设备已删除的缓存副本；超过 90 天且对应会话已不存在的墓碑自动清理。
- **请求健壮性与安全响应头**：严格校验 `Content-Length`（非纯数字 400、超限 413 并 `Connection: close`，循环精确读满字节，socket 超时 15s，并发信号量 32）；统一异常兜底返回 JSON 500 而非挂起连接；所有响应带 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy` 与 CSP（静态响应同样带 `nosniff` 等头）；支持 `ETag`/`304`；静态路径用 `Path.is_relative_to` + 拒绝 `..`/反斜杠/NUL；`sw.js`/`index.html` 响应 `Cache-Control: no-cache`；`/api/sessions` 上限提升至 10000 条且带 `seq`。
- **备份与日志**：每日首次写入**前**拍快照 `backup/lulu-YYYYMMDD.db`（避免“当天第一条写入是删除”导致备份为空库），每 6 小时原子刷新 `backup/latest.db`，滚动保留 14 份日备；备份失败与异常写入 `RotatingFileHandler`（默认 `data/lulu.log`，5MB×3，无 stdout 无限追加日志）。
- **进程看护与优雅停机**：新增 `run.sh` 看护循环（异常退出自动拉起），`start.sh` 校验 `/proc/<pid>/cmdline` 含 `run.sh` 防 PID 复用误判并等待健康检查，`stop.sh` 不误杀自身；注册 `SIGTERM` handler 调用 `srv.shutdown()`，确保 WAL 干净关闭；测试接口 `/api/test-reset`、`/api/test-boom` 仅在 `LULU_TEST_MODE=1` 时启用。

### 前端 v1.1.0
- **同步可靠性**：`syncNow` 增加 10s `AbortController` 超时、指数退避重试（2s→60s），区分 `offline`（真断网）与 `error`（服务端错误，显示“同步重试中”）；按 `serverTime` 校准 `clockOffset`（`setEvaluation`/`ensureRecorded`/`deleteSession` 使用校准时间）；`serverSessions` 改为按 `updatedAt` 合并（配合 `deletedIds` 剔除已删项）而非整体替换，不再丢本地缓存。
- **Outbox 防丢与多标签一致性**：按服务端批次上限分块（每批 ≤200 操作且删除 ≤80）发送，完成后按操作指纹（而非下标切片）移除已提交项，避免并发合并时误删未发操作；`storage` 事件 + `BroadcastChannel('lulu-store')` 跨标签合并 outbox（按指纹去重排序）并同步 `active` 计时、`pendingDone`、偏好与本地会话缓存。
- **本机存储容错**：`readLS` 增加结构与字段校验，损坏数据自动回退默认值；`writeLS` 失败设置 `storageError` 并在顶部显示醒目提示条。
- **计时与音频**：`pauseTimer`/`endEarly` 统一用 `remainingMsOf()`；`loop()` 每秒更新一次 `nowTick`（避免 250ms 全树重算），`todayStats`/`weekStats` 与 `greeting`、历史分组订阅 `nowTick` 跨午夜/跨时段自动刷新；保留墙钟 `endAt` 作为到点判据（兼容 iOS/macOS 休眠时 `performance.now()` 停摆的真实场景）；Wake Lock 异常释放后自动重新申请并捕获 `release()` rejection；`playChime` 改为 async 先 `await resume()` 再排音符，结束页增加点击吉祥物重播提示音按钮（补后台无手势解锁场景）。
- **PWA 非打断更新**：`registerType` 改为 `'prompt'`，手动 `registerSW`（`lib/swUpdate.ts`），新 Service Worker 就绪后显示“✨ 有新版本啦，点这里更新”浮动按钮，由用户点击后更新（避免计时中途被自动刷新打断）；每 30 分钟与回到前台时主动 `registration.update()`；manifest 补 `id`/`categories`，主题色统一 `#FF6F61`，横屏改为 `any`。
- **单滚动容器与自适应**：`.main` 固定 `overflow: hidden`，首页/计时页在自身 `.page` 内滚动且子元素不收缩，常规尺寸一屏完整显示，极矮屏/横屏在页面层兜底滚动且底部内容不被底栏遮挡。
- **交互、可访问性与打磨**：
  - 历史页支持“补评”/点击评价表情修改评价（弹窗内复用 `EvalPicker`，未选时禁用保存按钮）。
  - `ConfirmDialog` 打开自动聚焦“取消”按钮、Esc 触发取消、Tab 焦点循环锁定在弹窗内、关闭后恢复焦点；`EvalPicker` 采用 roving `tabindex` 并支持方向键/Home/End 切换选项；移除 viewport `maximum-scale=1` 恢复双指缩放。
  - `DoneView` 彩纸改 `position: fixed` 不随内容滚动偏移；`fmtDuration` 与 `fmtMinutes` 统一换算规则（正数最小 1 分钟，不再出现“0 分钟”不一致）；`fmtDayLabel` 用本地日期分量 UTC 零点差避免夏令时偏差。
  - 版本号统一为前端 v1.1.0、后端 v0.3.0，新增 `CHANGELOG.md`、ESLint 9 + Prettier 配置与 GitHub Actions CI。

### 测试与部署
- `tests/test_api.py` 重写为临时目录 + 随机端口多实例隔离测试（53 项检查，含 A1–A4 回归、旧库迁移、写入前备份、API Key、限流、500 兜底、测试模式隔离、SIGTERM、`deletedIds`、405 连接关闭与 `sw.js` 缓存/安全头）。
- `tests/e2e.mjs`（39 项）与 `tests/responsive.mjs`（26 项）默认自启隔离后端、跨平台探测浏览器、基线差值断言并仅清理测试自建数据；拒绝非回环目标（除非显式 `E2E_ALLOW_PUBLIC=1`）；新增多标签同步/outbox 合并、跨端删除传播、设备休眠到点、步进边界、历史补评与弹窗焦点/Esc/radio 方向键等回归用例；新增 `tests/test_format.mjs`（6 项，含跨夏令时时区子进程测试）。
- `deploy/deploy.sh` 改为上传到 `.deploy_tmp` / `web.new` 校验后原子切换（保留 `web.prev` 可回滚），仅后端文件变更才重启，部署前后断言线上 sessions 条数不变；新增幂等 `deploy/bootstrap.sh`（nginx 补丁 + `nginx -t` 后 reload + 启动恢复链登记）。
