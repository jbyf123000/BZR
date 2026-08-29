# 独立对话图片需求

> 配套对话产品：`REQUIREMENTS_CHAT.md`  
> 本文件只描述对话页图片。不改学生档案、语音记录、近况查询。  
> 当前用户为单人本机部署。先完成可用闭环，不为多租户、CDN、相册管理做预防性设计。

---

## 1. 背景

对话页已能发纯文本，并能切换上游 `/models` 中的模型。老师还需要把照片送进同一条对话：拍照或从相册选图，发出去后气泡里能看见图，模型也能根据图回复。

不在消息里存 base64。图片进 **S3 兼容对象存储**，界面和发给模型都用 URL。

## 2. 目标

1. 发送按钮左侧有图像按钮：相册选图；手机可拍照。
2. 浏览器把文件交给本项目后端，后端写入 S3 兼容存储。
3. 用户消息可带一张或多张图，可同时带文字。
4. 历史气泡用 `<img src="…">` 显示，刷新后还在。
5. 发给文本模型时带上模型能拉取的图片 URL（OpenAI 兼容 `image_url`）。
6. 前端不持有存储密钥。

非目标（本期不做）：

- 学生档案、确认卡片、语音 session 带图。
- 图床管理页、相册、删除对象的完整生命周期 UI。
- 多租户、ACL、CDN、图片审核。
- 把图片写入 SQLite blob。
- AWS 专有 API（只要求 S3 兼容：PutObject / GetObject / 预签名 GET）。

## 3. 存储：S3 兼容

后端只认 S3 兼容接口。部署可以是 AWS S3、MinIO、Cloudflare R2、阿里云 OSS 兼容模式等，用同一套环境变量。

```text
S3_ENDPOINT=
S3_REGION=
S3_BUCKET=
S3_ACCESS_KEY=
S3_SECRET_KEY=
S3_PUBLIC_BASE_URL=
S3_FORCE_PATH_STYLE=true
```

说明：

- 真值只写本机 `.env`，不提交。`.env.example` 只放空键和注释。
- `S3_ENDPOINT` 为存储 API 根，例如 `http://127.0.0.1:9000` 或 `https://s3.amazonaws.com`。
- `S3_FORCE_PATH_STYLE=true` 时用 path-style（MinIO 常见）：`{endpoint}/{bucket}/{key}`。
- `S3_PUBLIC_BASE_URL` 可选。有则对象对外 URL 为 `{S3_PUBLIC_BASE_URL}/{key}`，给浏览器 `<img>` 和模型 `image_url` 共用。没有则后端对每次展示/发送签发短时预签名 GET。
- 未配齐密钥时：图像按钮可用但上传返回明确中文错误（例如「图片存储未配置。」），不得假装成功。

对象键约定（够用即可，不抽象策略层）：

```text
chat/{yyyy}/{mm}/{attachmentId}.{ext}
```

## 4. 上传与显示

```text
选图/拍照
  → POST /api/chat/attachments（multipart，requireAuth）
  → 后端校验类型和大小，PutObject
  → 返回 { id, url }
  → 发送消息带 attachmentIds
  → 气泡 <img src="{url}">
```

约束：

- 类型：`image/jpeg`、`image/png`、`image/webp`。其它一律 400。
- 大小：单张不超过 5MB。超限 400，固定中文。
- 一次发送最多 4 张。超出前端拦截，后端也拒。
- 文字可空，但「无文字且无图」不得发送。
- `url` 对老师浏览器可打开即可：优先 `S3_PUBLIC_BASE_URL`；否则预签名 GET 或本站 `GET /api/chat/attachments/:id`（鉴权后 302 到预签名或直接流式）。单人部署选一种实现，不并行三套。
- 发给云端模型时，URL 必须是模型服务能访问的地址。本机 `localhost` 代理链不能当作模型入参。无公网 URL 时用预签名 S3 URL。

密钥、签名、桶名不进前端、不进日志正文。

## 5. 数据

SQLite 只存元数据，不存像素。

在现有 `SCHEMA_SQL` 末尾追加（不改旧表列语义）：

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

`message_id` 允许暂为 NULL：先上传后发送。发送成功后绑到对应 user 消息。对话删除时附件行可留（对象仍在桶里）；本期不做自动删桶对象。

`ChatMessage` 增加：

```ts
attachments: Array<{ id: string; url: string; contentType: string }>
```

无图时为空数组。`content` 仍是文字；纯图消息 `content` 可为 `""` 或占位「（图片）」，实现时固定一种，UI 以 `<img>` 为准。

全量 JSON 导出纳入 `chatAttachments` 元数据（id、key、contentType、size、messageId），**不含**文件字节。备份说明写清：数据库备份不含对象存储里的图。

## 6. 模型

只改对话 `chat()`，禁止改 `complete()` / Phase 4/5。

用户消息在有图时使用 OpenAI 兼容多模态 `content` 数组：`text` + `image_url`。无图时保持现在的字符串 `content`，避免无意义改动。

模型拉不到图、非 2xx、空回复：走现有 `CHAT_GENERATION_FAILED`，不把上游正文和密钥抛到前端。

## 7. 界面

- 图像按钮放在模型下拉和「发送」之间。
- `accept="image/*"`；移动端允许系统相机。
- 选中后在输入框上方显示缩略图，可去掉单张后再发。
- 上传中按钮禁用，失败提示短中文，草稿文字保留。
- 助手回复仍是纯文本，不生成图。
- 不把图片写入学生页或首页记录。

## 8. 明确不做（本期）

- 前端直传 S3（会暴露密钥或复杂预签名策略）。
- 图片当学生证据、一键入档。
- 对话内 OCR 单独产品、切图编辑、画廊。
- 新增聊天 UI 库、Markdown 图床语法作为主路径。
- 为尚未存在的第二用户做权限隔离。

上述若以后要做，另开需求。本期以「我能发图、能看见、模型能看」为准。

## 9. 验收

1. 配置好 S3 兼容变量后，对话页能选图或拍照并发送。
2. 刷新后同一条消息仍能用 `<img>` 看到图。
3. 带图的一轮对话，模型回复能用到图中可见信息（用一张无隐私的测试图即可）。
4. 网络面板无 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，无前端直连存储管理 API。
5. 未配置存储时上传失败文案明确，不写假消息。
6. 纯文本对话回归仍可用；Phase 4/5 整理合同不变。
7. 未登录上传/发图 API 为 401。

## 10. 文档关系

| 文档 | 职责 |
|---|---|
| 本文件 | 对话图片与 S3 兼容存储需求 |
| `REQUIREMENTS_CHAT.md` | 独立对话文本能力；不被本文件改掉隔离原则 |
| 根目录 `TASK.md` | 开工实现时由规划收窄文件清单 |
| `docs/DOUBAO_SPEECH_CUSTOM_TEXT.md` | 语音/文本输入公式；与图片正交 |
