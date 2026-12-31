# 古诗文数据库 Schema 说明

- 文件：`gushiwen.db`（SQLite 3，UTF-8，启用外键约束 `PRAGMA foreign_keys=ON`）
- 版本：`schema_version = 1.0`，生成日期见 `meta.generated_at`
- 范围：小学 75 + 初中 60 + 高中 72 = **207 篇**；原文 207、整篇白话译文 207、作者/典籍 104
- 口径：只收课标指定节选范围内的完整文字；译文为整篇一段；**不含**课标编号、课标分类、考试范围、依据文件等原表字段

> **维护约定（Lulu工具屋集成必读）**：本库在仓库中名为 `server/poetry.db`，部署到 `/opt/lulu/poetry.db`。未来重建或更新内容库时**必须沿用已有的 `piece_key`（不要重排其中的 `pNNN` 序号）**，否则用户数据库 `lulu.db` 中已保存的背诵进度会与新篇目脱钩。修改后运行 `bash deploy/deploy.sh` 部署即可（服务端只读 + 指纹自动重连，前端无需改动）。

## 表结构

### 1. `pieces`（篇目主表，207 行）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PK | 自建稳定 ID（1–207，不含课标编号） |
| `piece_key` | TEXT | NOT NULL UNIQUE | 稳定辨识键，格式 `pNNN-8位哈希`，由篇名＋首句生成 |
| `title` | TEXT | NOT NULL | 篇名 |
| `disambiguation` | TEXT | | 同名篇目的辨识副标题（取首句）；非同名留空 |
| `stage` | TEXT | CHECK(小学/初中/高中) | 学段 |
| `genre` | TEXT | CHECK(古诗词/古文) | 体裁大类 |
| `dynasty` | TEXT | | 朝代/时期 |
| `first_line` | TEXT | | 首句或辨识句，用于逐条校验 |
| `fingerprint` | TEXT | | 去标点后的首句指纹 |
| `author_id` | INTEGER | FK → authors.id | 作者/典籍 ID，多篇复用 |
| `content` | TEXT | NOT NULL | 完整原文（节选类仅存课标指定范围） |
| `translation` | TEXT | NOT NULL | 整篇白话译文（一段连续文本） |
| `is_excerpt` | INTEGER | 0/1 | 是否课标节选（17 条为 1） |
| `excerpt_scope` | TEXT | | 课标节选范围说明（如「学不可以已……用心躁也」） |
| `version_note` | TEXT | | 异文/订正备注 |
| `created_at`, `updated_at` | TEXT | | ISO 日期 |

### 2. `authors`（作者与典籍，104 行）

| 字段 | 说明 |
|---|---|
| `id` / `name` | PK / 规范名（UNIQUE，已做别称归一，如陶潜→陶渊明；《诗经·邶风》→《诗经》） |
| `kind` | `person` 人物（90 条） / `classic` 典籍·出处（14 条） |
| `dynasty` | 朝代/时期 |
| `alias` | 字号/别称（如「字太白，号青莲居士」） |
| `bio` | 生平简介 |
| `representative_works` | 代表作（书名号连写） |
| `source_url` | 简介来源 URL；典籍类与手工整理条目留空 |
| `note` | 备注（如「代表作取自本表收录篇目」） |

### 3. `sources`（内容来源，507 行）

| 字段 | 说明 |
|---|---|
| `id` / `name` | PK / 来源名称（主要为「古文岛（原古诗文网）」；典籍类简介来源名为「通行文学史常识（整理）」） |
| `url` | 逐条 URL；与 `kind` 组成 UNIQUE |
| `kind` | `原文` / `译文` / `作者` |
| `fetched_at` | 采集日期 |
| `note` | 备注（典籍类简介标「典籍/出处类简介，未逐条附外部URL」） |

### 4. `piece_sources`（篇目—来源关联，418 行）

`piece_id` + `source_id` + `role`（`原文`/`译文`）联合主键。一条篇目可对应多个原文/译文来源，例如《孟子》三则合并了三篇单篇来源（3 个 URL）。

### 5. `meta` / `fts_pieces` / `v_pieces`

- `meta`：键值对元数据（schema 版本、生成日期、条数、分词器）。
- `fts_pieces`：FTS5 虚表，索引 `title, disambiguation, content, translation, author_name`，使用 `trigram` 分词；配 4 个触发器，与 `pieces`/`authors` 的增删改同步。
- `v_pieces`：视图，一行一篇，附带规范作者名、作者类型、别名与原文/译文 URL 汇总，便于直接对接前端。

## 常用查询

```sql
-- 取某篇完整原文、译文与作者
SELECT title, disambiguation, first_line, content, translation,
       author, author_kind, alias, content_urls, translation_urls
FROM v_pieces WHERE title = '凉州词' AND first_line = '黄河远上白云间';

-- 全文检索（trigram 要求检索词至少 3 个字符）
SELECT p.id, p.title, p.disambiguation, snippet(fts_pieces, 2, '【', '】', '…', 12)
FROM fts_pieces JOIN pieces p ON p.id = fts_pieces.rowid
WHERE fts_pieces MATCH '明月几时有';

-- 按学段与体裁筛选
SELECT title, author, first_line FROM v_pieces WHERE stage = '高中' AND genre = '古文';

-- 同名篇目（用 disambiguation 区分）
SELECT title, disambiguation, author, first_line FROM v_pieces WHERE disambiguation <> '';
```

> 注意：`trigram` 分词对少于 3 字的词不做匹配（如搜「月」无结果），短词请改用 `LIKE '%月%'`。

## 迁移到 Lulu工具屋「古诗文」模块的建议

- 直接读 `v_pieces` 即可获得展示所需的全部字段（篇名、作者、朝代、原文、译文、辨识副标题、来源 URL）；如只做离线朗读/背诵，可将 `gushiwen.db` 随应用打包或转为 JS/JSON 静态数据。
- 学习进度、背诵状态、收藏等业务数据建议另建用户表，不要改动本库核心表。**本项目已采用 `piece_key`（而非易漂移的自增 `id`）关联主库 `progress` 表**；日后重建或增删 `poetry.db` 篇目时，**必须沿用已有篇目的 `piece_key`（不要重排 `pNNN` 前缀）**，并同步更新 `meta.piece_count`。
- 同名篇目展示时请一并显示 `disambiguation`（首句），避免《凉州词》《绝句》《己亥杂诗》等混淆。
