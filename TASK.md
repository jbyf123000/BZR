# TASK：对话图片走 S3 兼容存储

## 0. 任务身份、范围和回滚点

本文件由 `REQUIREMENTS_CHAT_IMAGES.md` 收窄，是本期唯一实施规范。实施者按允许文件修改，不得扩大需求、不得提交、不得 push。

- 需求分支：`docs/chat-images-s3`（`4d09ef0`）。实现分支：`feat/chat-images-s3`（由此点开出）。
- 回滚点：`4d09ef0 docs: 对话图片走 S3 兼容存储的需求`。
- 前置：独立对话 + 模型切换已在该提交的父提交中。

### 总禁止

- 不改真实 `.env`，不打印/复制/提交密钥、Cookie、完整音频、真实学生信息。
- `.env.example` 只放空键和注释。
- 前端不持有 S3 密钥，不直传 S3。
- 不 import 学生 / 语音 / 记录 / AI 确认模块。
- 不把像素写入 SQLite；不改旧表；不写 migrate 手搓。
- 不做图片入档、相册、自动删桶对象、多租户 ACL、新聊天库、Markdown 图床主路径。
- 禁止改 `complete()` / `json_object` / Phase 4/5。
- 禁止 `--test-force-exit`、`process.exit()`、`unref()` 掩盖泄漏。
- 禁止未审核冒充验收；禁止把 Mock 当真实 S3 验收。
- 不新增第二个存储抽象（本地磁盘/第三套 SDK）。只允许一种 S3 兼容客户端：**自签 SigV4**（PutObject / GetObject / 预签名 GET），不新增 npm 依赖。
- 测试只用虚构 1×1 图和假 URL。

## 1. 已拍板的不可变决策

### 1.1 存储

环境变量（config 读取，`.env.example` 空键）：

```
S3_ENDPOINT=
S3_REGION=
S3_BUCKET=
S3_ACCESS_KEY=
S3_SECRET_KEY=
S3_PUBLIC_BASE_URL=
S3_FORCE_PATH_STYLE=true
```

- 配齐：`S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 均非空。`S3_REGION` 空则 `us-east-1`。`S3_FORCE_PATH_STYLE` 缺省 true。
- 未配齐：上传 400，固定文案 `图片存储未配置。`，不得假装成功。
- 对象键：`chat/{yyyy}/{mm}/{attachmentId}.{ext}`，ext 由类型映射 `jpg|png|webp`。
- path-style：`{endpoint}/{bucket}/{key}`。

### 1.2 URL 一条主路径

- 有 `S3_PUBLIC_BASE_URL`：浏览器 `<img>` 与模型 `image_url` 都用 `{PUBLIC_BASE}/{key}`（去尾斜杠后拼接）。
- 无：浏览器 `url` 为 `/api/chat/attachments/{id}`；`GET` 该路径 `requireAuth` 后 **GetObject 流式**（不 302）。模型必须用预签名 S3 GET URL，禁止把 localhost 代理地址给云端模型。

`POST /api/chat/attachments` 成功体：`{ id, url, contentType }`。

### 1.3 API（均 requireAuth，未登录 401，形与现网一致）

- `POST /api/chat/attachments` multipart 字段名 `file`。仅 `image/jpeg|image/png|image/webp`，≤5MB。类型/大小 400 固定中文：`仅支持 JPEG、PNG 或 WebP 图片。` / `图片不能超过 5MB。`
- `GET /api/chat/attachments/:id` 按 1.2。
- `POST .../messages` 增加可选 `attachmentIds: string[]`（出现则 1–4 个已有未绑定 id）。无文字且无图 → 400 `请输入文字或添加图片。`。有图时 `content` 可为空字符串，空则入库 `（图片）`。发送成功把附件 `message_id` 绑到该 user 消息。超出 4 张后端拒：`一次最多发送 4 张图片。` 无效 id：`附件无效。`
- 详情/列表返回的 `ChatMessage.attachments` 为 `{ id, url, contentType }[]`，无图 `[]`。

### 1.4 数据

仅在 `SCHEMA_SQL` 末尾追加：

```sql
CREATE TABLE IF NOT EXISTS chat_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT,
  object_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE SET NULL
);
```

`ChatMessage` 增加 `attachments`。纯图 `content` 固定存 `（图片）`。

全量导出增加 `chatAttachments`：`{ id, key, contentType, size, messageId }`，不含字节。另加 `backupNote: "数据库备份不含对象存储里的图。"`。学生导出不加该字段。

### 1.5 模型

只改 `chat()`。有图时该条 **当前 user**（含 retry 对应的 user）`content` 为：

```
[{ type: "text", text }, { type: "image_url", image_url: { url } }, ...]
```

无图保持 `string`。历史消息仍用字符串。`complete()` 签名与 `json_object` 禁止改。拉图失败走现有 `CHAT_GENERATION_FAILED`，不把上游正文/密钥抛前端。

### 1.6 前端

图像按钮在模型下拉和发送之间；`accept="image/*"`；缩略图在输入框上方可删；最多 4 张；先 upload 再 send 带 `attachmentIds`；气泡 `<img src=url>`；上传失败短中文、保留文字草稿和已选图；上传中禁用发送；助手不生成图。隐藏 content 恰好为 `（图片）` 且有图时的纯文本，避免重复。

multipart 上传不要手动设 `Content-Type`（让浏览器带 boundary）。

## 2. 允许修改的文件

- `TASK.md`（本文件，规划已写）
- `src/.env.example`
- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `src/apps/api/src/db/schema.ts`
- `src/apps/api/src/config/index.ts`
- `src/apps/api/src/adapters/s3/index.ts`（新建）
- `src/apps/api/src/modules/chat/service.ts`
- `src/apps/api/src/modules/chat/routes.ts`
- `src/apps/api/src/adapters/text-model/index.ts`
- `src/apps/api/src/modules/export/service.ts`
- `src/apps/api/test/chat-routes.test.ts`
- `src/apps/api/test/chat-service.test.ts`
- `src/apps/api/test/text-model-adapter.test.ts`
- `src/apps/api/test/chat-attachments.test.ts`（新建）
- `src/apps/api/test/s3-sigv4.test.ts`（新建）
- `src/apps/api/test/phase6-export.test.ts`（只补 `chatAttachments` / `backupNote` 断言，不改 Phase 6 语义）
- `src/apps/web/src/lib/api.ts`
- `src/apps/web/src/features/chat/ChatPage.tsx`
- `src/apps/web/src/features/chat/ChatPage.css`

禁止改：真实 `.env`、package.json / lock、认证、学生/语音/记录/AI、`complete()` 行为、其它文档。`server.ts` 仅当必须注册 parser；优先在 `chatRoutes` 内加 multipart parser。

## 3. Leaf 顺序（禁止并行改同一文件）

| ID | 内容 | 验证 |
| --- | --- | --- |
| CI-01 | shared 类型 + parser | `npm run lint --workspace packages/shared` |
| CI-02 | schema / config / s3 adapter | `npm run lint --workspace apps/api` + s3 单测 |
| CI-03 | chat service/routes/export + 附件测试 | chat + export + attachments 测试 |
| CI-04 | Doubao `chat()` 多模态 | text-model-adapter 测试含 complete json_object |
| CI-05 | ChatPage + api client | `npm run lint --workspace apps/web` |

全量（`src/`）：

```
npm run build && npm run lint && npm run test --workspaces
```

必须覆盖：未登录 401；未配置存储不假装成功；类型/大小 400；upload+send 后详情带 `attachments.url`；无图 `chat()` body 仍是 string content；有图为 `image_url`；`complete()` 仍 `json_object`。测试自然结束。

## 4. 验收与风险

- 无 `S3_PUBLIC_BASE_URL` 时模型能否拉到图，取决于预签名 URL 对云端可达（endpoint 必须是模型能访问的地址，不能是仅本机 MinIO 若模型在云端）。本 TASK 实现预签名；真实联调不在本期 Mock 验收范围。
- 实施者报告：改动文件清单、验证退出码、上述风险、未覆盖项。不得 push。
