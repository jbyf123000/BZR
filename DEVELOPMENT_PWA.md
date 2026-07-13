# 班主任 AI 记忆助手 PWA 开发文档

## 1. 文档目的

本文档用于指导“班主任 AI 记忆助手”PWA MVP 的工程实现。需求边界以 `REQUIREMENTS_PWA.md` 为准，静态首页 Demo 以 `demo/index.html` 和 `TASK_PWA_VOICE_DEMO.md` 为参考。

本文档回答以下问题：

- 第一版用什么技术栈。
- 前端、后端、数据库、AI 服务如何分层。
- 语音流式识别如何接入。
- 记录、查询、生成草稿的 API 如何设计。
- 数据库表结构如何落地。
- AI 输出需要遵守什么 JSON 合同。
- 开发阶段如何拆分和验收。

## 2. 设计原则

### 2.1 单老师优先

MVP 只支持一个老师、一个或少量班级。暂不做多租户、学校组织架构、家长端、学生端和在线支付。

### 2.2 语音入口优先

首页的第一优先级是语音记录。老师进入页面后应能立即按住说话，不能被复杂表单打断。

### 2.3 业务 Harness 要窄

后端不使用通用 coding agent 作为运行时执行器。模型只能通过后端定义好的业务工具完成动作，例如：

- 新增记录
- 查询学生记录
- 生成谈话卡片
- 生成家校沟通草稿
- 设置提醒

### 2.4 所有写入都要确认

AI 可以识别、整理、建议，但不能静默写入学生档案。新增记录、补充记录、删除记录都必须由老师确认。

### 2.5 原始数据可追溯

每次语音输入至少保留三层文本：

- 原始 ASR 转写文本
- AI 顺序化整理文本
- 老师确认后的最终记录

后续问题排查、AI 误解纠正和产品迭代都依赖这些数据。

### 2.6 隐私最小化

前端不持有火山、豆包或其他模型服务密钥。后端调用 AI 时只发送当前任务需要的最小上下文。

## 3. 推荐技术栈

### 3.1 MVP 默认方案

- 前端：React + TypeScript + Vite
- PWA：Vite PWA 插件或手写 Service Worker
- 后端：Node.js + TypeScript
- HTTP 框架：Fastify 或 Express
- WebSocket：`ws` 或框架内置 WebSocket 插件
- 数据库：SQLite
- ORM/查询层：Prisma、Drizzle 或轻量 SQL 封装
- 文件存储：本地磁盘目录，保存临时音频文件和导出文件
- ASR：火山/豆包流式语音识别
- 文本模型：豆包或其他大模型，用于语义整理、摘要、草稿生成

### 3.2 选择理由

- TypeScript 便于前后端共享类型。
- PWA 和 WebSocket 在 Node 生态中实现成本低。
- SQLite 足够支撑单老师 MVP，部署简单，备份直接。
- 本地文件存储方便做录音失败兜底。
- 后续需要商业化时，可迁移到 PostgreSQL 和对象存储。

### 3.3 可替代方案

如果后续希望使用 .NET：

- 前端仍可用 React + Vite。
- 后端可换成 ASP.NET Core。
- SQLite、WebSocket、AI 适配层、API 合同保持不变。

本文档以 Node.js + TypeScript 为默认描述。

## 4. 系统架构

```text
iPhone Safari / PWA
  |
  | HTTPS + WebSocket
  v
Backend API
  |
  |-- Auth Middleware
  |-- Voice Gateway
  |-- AI Orchestrator
  |-- Student Record Service
  |-- Reminder Service
  |-- Export Service
  |
  |-- SQLite
  |-- Local Audio Storage
  |
  |-- Volcano/Doubao ASR Adapter
  |-- Text Model Adapter
```

### 4.1 前端职责

- 首页语音入口。
- 学生列表和学生档案。
- 确认卡片展示与编辑。
- 时间线查询。
- 家校沟通草稿展示。
- 待跟进列表。
- 本地待上传录音缓存。
- PWA 安装体验和离线降级提示。

### 4.2 后端职责

- 用户鉴权。
- 语音 WebSocket 网关。
- 第三方 AI API 鉴权和适配。
- 数据库读写。
- AI 语义整理和业务编排。
- 查询上下文裁剪。
- 审计日志和错误日志。
- 数据导出和备份。

### 4.3 第三方服务职责

- 火山/豆包 ASR：语音转文字。
- 文本大模型：整理语义、识别意图、生成摘要和草稿。

第三方服务不得直接接收无关学生数据。

## 5. 建议目录结构

```text
BZR/
  apps/
    web/
      src/
        app/
        components/
        features/
          voice/
          students/
          records/
          reminders/
          ai-confirmation/
        styles/
        lib/
      public/
      package.json
    api/
      src/
        config/
        db/
        modules/
          auth/
          voice/
          students/
          records/
          reminders/
          ai/
          export/
        adapters/
          volcano-asr/
          text-model/
        shared/
        server.ts
      package.json
  packages/
    shared/
      src/
        types/
        schemas/
  data/
    app.db
    audio/
      pending/
      archived/
    exports/
  docs/
  demo/
```

第一阶段也可以更简单：

```text
web/
api/
data/
demo/
```

但建议从一开始分清前端、后端和共享类型。

## 6. 环境变量

后端需要的环境变量示例：

```text
APP_ENV=development
APP_PORT=3001
APP_BASE_URL=http://localhost:3001
WEB_ORIGIN=http://localhost:5173

DATABASE_URL=file:../../data/app.db
AUDIO_STORAGE_DIR=../../data/audio

AUTH_SINGLE_USER_PASSWORD=YOUR_LOCAL_PASSWORD
SESSION_SECRET=YOUR_SESSION_SECRET

VOLCANO_ASR_APP_ID=YOUR_APP_ID
VOLCANO_ASR_ACCESS_KEY=YOUR_ACCESS_KEY
VOLCANO_ASR_SECRET_KEY=YOUR_SECRET_KEY
VOLCANO_ASR_WS_URL=YOUR_VOLCANO_WS_ENDPOINT

TEXT_MODEL_PROVIDER=doubao
TEXT_MODEL_API_KEY=YOUR_TEXT_MODEL_API_KEY
TEXT_MODEL_ENDPOINT=YOUR_TEXT_MODEL_ENDPOINT
TEXT_MODEL_NAME=YOUR_TEXT_MODEL_NAME
```

要求：

- `.env` 不提交到 Git。
- 文档和日志中只使用占位符。
- 前端构建产物不得包含服务端密钥。

## 7. 数据库设计

### 7.1 classes

```sql
CREATE TABLE classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  grade TEXT,
  school_year TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

### 7.2 students

```sql
CREATE TABLE students (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  name TEXT NOT NULL,
  gender TEXT,
  student_no TEXT,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (class_id) REFERENCES classes(id)
);
```

建议索引：

```sql
CREATE INDEX idx_students_class_name ON students(class_id, name);
```

### 7.3 records

```sql
CREATE TABLE records (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT,
  involved_people_json TEXT NOT NULL DEFAULT '[]',
  teacher_action TEXT,
  follow_up TEXT,
  source TEXT NOT NULL,
  raw_transcript TEXT,
  normalized_text TEXT,
  ai_structured_json TEXT,
  confirmed_by_teacher INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

### 7.4 record_students

一条记录可能涉及多个学生，所以学生和记录用关联表。

```sql
CREATE TABLE record_students (
  record_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'primary',
  PRIMARY KEY (record_id, student_id),
  FOREIGN KEY (record_id) REFERENCES records(id),
  FOREIGN KEY (student_id) REFERENCES students(id)
);
```

### 7.5 reminders

```sql
CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  student_id TEXT,
  record_id TEXT,
  due_at TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (record_id) REFERENCES records(id)
);
```

### 7.6 voice_sessions

```sql
CREATE TABLE voice_sessions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_ms INTEGER,
  audio_path TEXT,
  partial_transcript TEXT,
  final_transcript TEXT,
  error_code TEXT,
  error_message TEXT
);
```

### 7.7 ai_logs

```sql
CREATE TABLE ai_logs (
  id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL,
  input_summary TEXT,
  context_record_ids_json TEXT NOT NULL DEFAULT '[]',
  model_name TEXT,
  output TEXT,
  created_at TEXT NOT NULL
);
```

日志要求：

- 不记录 API Key。
- 不记录完整音频二进制。
- 对外调试日志不要输出真实学生敏感细节。

## 8. 后端 HTTP API 草案

### 8.1 Auth

MVP 可以用单用户密码登录。

```http
POST /api/auth/login
POST /api/auth/logout
GET  /api/auth/me
```

### 8.2 Students

```http
GET    /api/classes
POST   /api/classes
GET    /api/students?classId=...
POST   /api/students
GET    /api/students/:id
PATCH  /api/students/:id
DELETE /api/students/:id
```

### 8.3 Records

```http
GET    /api/records?studentId=...&type=...&from=...&to=...
POST   /api/records
GET    /api/records/:id
PATCH  /api/records/:id
DELETE /api/records/:id
```

`POST /api/records` 只接收老师确认后的记录。

### 8.4 AI

```http
POST /api/ai/normalize-transcript
POST /api/ai/prepare-confirmation
POST /api/ai/query-student
POST /api/ai/generate-parent-message
POST /api/ai/generate-talk-card
```

### 8.5 Reminders

```http
GET   /api/reminders?status=pending
POST  /api/reminders
PATCH /api/reminders/:id
```

### 8.6 Export

```http
GET /api/export/all
GET /api/export/student/:id
```

导出格式第一版可用 JSON，后续补 Markdown 或 PDF。

## 9. 语音 WebSocket 协议草案

### 9.1 连接地址

```text
WS /api/voice/stream
```

前端连接时必须带登录态 Cookie 或 Bearer Token。MVP 建议使用同源 Cookie。

### 9.2 前端发给后端

开始消息：

```json
{
  "type": "start",
  "clientSessionId": "local-uuid",
  "audio": {
    "format": "webm-opus",
    "sampleRate": 48000
  }
}
```

音频块消息：

```json
{
  "type": "audio_chunk",
  "seq": 1,
  "timestampMs": 320,
  "dataBase64": "BASE64_AUDIO_BYTES"
}
```

结束消息：

```json
{
  "type": "stop",
  "lastSeq": 34
}
```

取消消息：

```json
{
  "type": "cancel"
}
```

### 9.3 后端发给前端

会话开始：

```json
{
  "type": "session_started",
  "sessionId": "server-uuid"
}
```

音频块确认：

```json
{
  "type": "ack",
  "seq": 1
}
```

增量识别：

```json
{
  "type": "partial_transcript",
  "text": "张三今天下午",
  "isStable": false
}
```

最终识别：

```json
{
  "type": "final_transcript",
  "text": "张三今天下午英语课趴桌子，问他也不太说话。"
}
```

错误：

```json
{
  "type": "error",
  "code": "ASR_TIMEOUT",
  "message": "语音识别超时，请稍后重试。"
}
```

### 9.4 缓冲策略

前端：

- 录音块进入本地队列。
- 收到 `ack` 后移除对应块。
- WebSocket 未就绪时继续缓存短时间音频。
- 如果无法恢复连接，保存完整录音为待上传项。

后端：

- 按 `seq` 校验音频顺序。
- 可以容忍少量重复块，重复块应幂等忽略。
- 对缺失块记录 warning。
- 对空音频、超长音频、取消会话做明确状态落库。

### 9.5 音频格式策略

MVP 首选浏览器最容易采集的格式：

- 前端采集：`MediaRecorder` 输出 `webm/opus`。
- 如果火山 API 不接受该格式，后端负责转码或前端改用 AudioWorklet 采集 PCM。

实现前必须确认火山 API 是否接受 `webm/opus`。如果只接受 PCM，则优先方案：

```text
AudioWorklet 采集 Float32 PCM
  -> 前端重采样到 16k 或 API 要求采样率
  -> 转 Int16 PCM
  -> WebSocket 分片发送
```

## 10. 前端状态机

### 10.1 VoiceRecorder 状态

```text
idle
  -> requesting_permission
  -> connecting
  -> recording
  -> stopping
  -> transcribing_done
  -> preparing_confirmation
  -> confirmation_ready
  -> saving
  -> saved
```

异常状态：

```text
permission_denied
network_error
asr_error
ai_error
cancelled
pending_retry
```

### 10.2 UI 行为

- `idle`：显示“按住说话”。
- `requesting_permission`：显示“正在请求麦克风权限”。
- `connecting`：显示“正在连接语音服务”。
- `recording`：显示波形、计时、增量文字。
- `stopping`：显示“正在整理语音”。
- `confirmation_ready`：展示确认卡片。
- `pending_retry`：展示“稍后重试”入口，不丢录音。

## 11. AI 编排

### 11.1 总流程

```text
final_transcript
  -> normalize transcript
  -> classify intent
  -> fetch minimal context if needed
  -> build confirmation or answer
  -> teacher confirms
  -> write database
```

### 11.2 意图类型

```text
create_record
query_student
generate_parent_message
generate_talk_card
set_reminder
append_previous_record
clarify
```

### 11.3 语义整理输出 JSON

模型必须返回 JSON，不允许只返回自然语言。

```json
{
  "intent": "create_record",
  "confidence": 0.86,
  "normalizedText": "张三今天下午英语课趴桌子，交流意愿低，放学前眼睛有点红。建议明天短谈。",
  "studentCandidates": [
    {
      "name": "张三",
      "studentId": "stu_001",
      "confidence": 0.92
    }
  ],
  "recordDraft": {
    "type": "情绪观察",
    "occurredAtText": "今天下午英语课、放学前",
    "title": "张三下午状态低落",
    "summary": "英语课趴桌子，交流意愿低，放学前疑似情绪低落。",
    "details": "老师询问时回应较少。",
    "teacherAction": null,
    "followUp": "明天找张三进行低压力短谈。"
  },
  "reminderDrafts": [
    {
      "dueAtText": "明天",
      "content": "找张三短谈，了解今天下午状态低落的原因。"
    }
  ],
  "needsClarification": false,
  "clarifyingQuestion": null
}
```

### 11.4 查询学生输出 JSON

```json
{
  "intent": "query_student",
  "studentId": "stu_001",
  "answer": "近 30 天有 3 条可能相关记录：...",
  "facts": [
    {
      "recordId": "rec_001",
      "date": "2026-09-12",
      "type": "情绪观察",
      "summary": "下午英语课趴桌子，交流意愿低。"
    }
  ],
  "possibleSignals": [
    "最近两次低落状态都发生在英语课后。",
    "上周有一次家校沟通提到睡眠变晚。"
  ],
  "suggestions": [
    "先用低压力短谈确认今天是否有具体诱因。",
    "避免直接用学习态度定性。"
  ],
  "safetyNote": "以上只是基于历史记录的可能相关线索，不代表确定原因。"
}
```

### 11.5 AI 安全约束

Prompt 中必须明确：

- 只基于给定记录回答。
- 区分事实和推测。
- 不做医学或心理诊断。
- 不给学生贴人格标签。
- 不自动决定处分。
- 家校沟通草稿中不泄露其他学生不必要信息。

## 12. 学生姓名识别策略

### 12.1 候选匹配

AI 整理前，后端应把当前班级学生姓名、别名、学号提供给模型或本地匹配器。

匹配来源：

- 姓名精确匹配。
- 别名匹配。
- 同音和近音匹配，后续再做。
- 最近被打开的学生，作为低权重上下文。

### 12.2 消歧

如果出现多个候选：

- 前端确认卡片展示候选列表。
- 不允许自动写入不确定学生。
- 老师必须选择正确学生。

### 12.3 未识别学生

如果没有匹配学生：

- 记录可先进入“未归档记录”。
- 前端提示选择学生或新建学生。

## 13. 前端页面清单

### 13.1 Home

- 语音按钮。
- 增量识别文字。
- 最近记录气泡。
- 学生、待跟进、时间线快捷入口。

### 13.2 Confirmation

- 学生候选。
- 类型。
- 时间。
- 摘要。
- 细节。
- 后续跟进。
- 原始转写。
- 保存、修改、取消。

### 13.3 Students

- 学生搜索。
- 学生列表。
- 新增学生。
- 学生档案入口。

### 13.4 StudentProfile

- 学生基础信息。
- 时间线。
- 按类型筛选。
- 查询近况。
- 生成谈话卡片。

### 13.5 Reminders

- 待跟进列表。
- 完成提醒。
- 延后提醒。

### 13.6 Settings

- 班级信息。
- 数据导出。
- 备份状态。
- AI 服务配置状态。

## 14. 错误处理

### 14.1 语音错误

- 麦克风权限拒绝：提示去系统设置授权。
- WebSocket 连接失败：保留本地录音，允许稍后上传。
- ASR 超时：保留原始录音，允许重试。
- 静音音频：提示“没有听到有效声音”。

### 14.2 AI 错误

- 语义整理失败：保留 final_transcript，允许手动保存。
- JSON 解析失败：重试一次，仍失败则展示原文手动编辑。
- 模型限流：提示稍后重试，不丢数据。

### 14.3 数据错误

- 写入失败：保持确认卡片，不清空内容。
- 删除失败：提示原因，保持原记录。
- 导出失败：记录错误日志，不影响主流程。

## 15. 隐私与安全实现

### 15.1 MVP 必须做

- 后端密钥只存在 `.env`。
- 所有 API 需要登录。
- 家校沟通草稿只复制到剪贴板，不自动发送。
- 删除学生和记录需要二次确认。
- AI 上下文裁剪，只发送相关学生和相关时间范围记录。
- 使用虚构数据做演示和测试。

### 15.2 MVP 建议做

- SQLite 文件定期备份。
- 本地音频识别完成后可按配置删除。
- 操作日志记录创建、修改、删除。
- 导出数据时生成压缩包。

### 15.3 后续再做

- 数据库加密。
- 设备绑定。
- Web Push 提醒。
- 多用户权限。
- 数据脱敏导出。

## 16. 开发阶段

Phase 1-6 的详细目标、边界、交付物和验收门槛见 `docs/phases/README.md`。阶段文档定义目标规范，不代表对应功能已经完成；实际完成状态以当前 TASK、Git diff、验证记录和审核结论为准。

### Phase 0: 静态交互验证

已完成基础版本：

- `demo/index.html`
- 按住按钮波形动画。
- 松开后模拟气泡。

待验证：

- iPhone Safari。
- 添加到主屏幕后体验。
- 视觉是否符合预期。

### Phase 1: 工程骨架

目标：

- 建立前端 PWA 工程。
- 建立后端 API 工程。
- 建立 SQLite 数据库。
- 实现单用户登录。
- 实现学生 CRUD。
- 实现记录 CRUD。

验收：

- 可登录。
- 可添加学生。
- 可手动新增记录。
- 可查看学生时间线。

### Phase 2: 本地录音和上传

目标：

- 前端调用麦克风。
- 完成本地录音。
- 上传音频到后端。
- 后端保存音频文件。
- 不接 ASR 时先返回模拟转写。

验收：

- iPhone Safari 可录音。
- 录音失败不丢。
- 连续录音 20 次无数据丢失。

### Phase 3: 火山/豆包流式 ASR

目标：

- 后端接入火山/豆包流式 ASR。
- 前端通过 WebSocket 上传音频块。
- 前端显示 partial transcript。
- 松开后显示 final transcript。

验收：

- 短语音 5-30 秒可识别。
- 弱网重试不丢原始录音。
- 服务端不暴露 API Key。

### Phase 4: AI 语义整理和确认卡片

目标：

- final transcript 进入文本模型。
- 输出结构化 JSON。
- 前端展示确认卡片。
- 老师确认后写入 records。
- 支持学生候选消歧。

验收：

- 典型口语输入可整理为记录。
- 不确定学生时要求确认。
- 写入前必须确认。

### Phase 5: 查询和生成

目标：

- 查询学生近况。
- 生成谈话前卡片。
- 生成家校沟通草稿。
- 设置和完成提醒。

验收：

- 可查询近 30 天记录。
- 回答引用具体记录。
- 草稿语气克制，不泄露其他学生信息。

### Phase 6: 数据保护和真实试用

目标：

- 数据导出。
- 数据备份。
- 错误日志。
- 真实使用一到两周。

验收：

- 可导出全部数据。
- 可恢复备份。
- 收集真实使用问题清单。

## 17. 测试计划

### 17.1 单元测试

覆盖：

- 学生姓名匹配。
- AI JSON schema 校验。
- 记录创建参数校验。
- 时间范围查询。
- WebSocket 消息解析。

### 17.2 集成测试

覆盖：

- 登录后创建学生。
- 新增记录并出现在学生时间线。
- final transcript 生成确认卡片。
- 查询学生近况。
- 生成家校沟通草稿。

### 17.3 真机手工测试

必须在 iPhone 上测：

- Safari 打开。
- 添加到主屏幕打开。
- 麦克风授权。
- 连续录音 20 次。
- 弱网或断网时录音恢复。
- 页面刷新后待上传记录恢复。

## 18. 验证命令草案

具体命令以后续工程脚手架为准。

可能命令：

```powershell
npm install
npm run dev
npm run build
npm run test
npm run lint
```

如果前后端分包：

```powershell
npm run dev --workspace apps/web
npm run dev --workspace apps/api
npm run test --workspaces
```

## 19. 部署方案

### 19.1 个人试用

推荐：

- 一台本地或家庭服务器运行后端。
- HTTPS 反向代理。
- iPhone 通过局域网或公网域名访问。
- SQLite 和音频文件定期备份。

### 19.2 MVP 云端试用

推荐：

- 轻量云服务器。
- Caddy 或 Nginx 做 HTTPS。
- 后端和前端部署在同一域名下。
- SQLite 每日备份到私有目录。

### 19.3 暂不做

- 多租户 SaaS。
- App Store。
- 微信小程序。
- 学校级采购部署。

## 20. 开发纪律

- 每个实现任务先写或更新 TASK 文档。
- 小步提交，避免大范围重构。
- 不新增依赖，除非当前 TASK 明确允许。
- 不修改 public API，除非当前 TASK 明确要求。
- 不处理真实学生数据作为测试样例。
- 不在日志、截图、提交记录中暴露密钥或真实隐私。
- 实现后根据 TASK 和 git diff 做审核。

## 21. 下一步建议任务

建议下一个 TASK：

```text
TASK: 搭建 PWA MVP 工程骨架

范围：
- 创建前端 Vite + React + TypeScript 工程。
- 创建后端 Node.js + TypeScript 工程。
- 配置基础路由和健康检查。
- 引入 SQLite 初始化脚本。
- 将 demo 首页视觉迁移为 React 页面。
- 不接真实 AI。
- 不接真实语音 API。
```

验收：

- `npm run dev` 可启动前后端。
- 首页视觉与静态 Demo 基本一致。
- `/api/health` 返回正常。
- SQLite 初始化成功。

## 22. 关键业务流程时序

### 22.1 语音新增记录完整流程

```text
用户按住按钮
  -> Web 端进入 requesting_permission
  -> 请求麦克风权限
  -> 创建本地 clientSessionId
  -> 建立 /api/voice/stream WebSocket
  -> 发送 start 消息
  -> 后端创建 voice_sessions 记录
  -> 后端连接火山/豆包 ASR
  -> Web 端开始采集音频块
  -> Web 端持续发送 audio_chunk
  -> 后端转发音频块到 ASR
  -> ASR 返回 partial transcript
  -> 后端转发 partial transcript 给 Web
  -> 用户松开按钮
  -> Web 端发送 stop
  -> 后端关闭 ASR 输入流
  -> ASR 返回 final transcript
  -> 后端保存 final transcript 到 voice_sessions
  -> Web 端调用 /api/ai/prepare-confirmation
  -> 后端调用文本模型做语义整理
  -> 后端返回 confirmation draft
  -> Web 展示确认卡片
  -> 用户确认或修改
  -> Web 调用 POST /api/records
  -> 后端写入 records、record_students、reminders
  -> Web 展示保存成功
```

落库要求：

- `voice_sessions` 在 WebSocket start 时创建。
- `voice_sessions.final_transcript` 在 ASR 完成后更新。
- `records` 只在老师确认后创建。
- 如果老师取消确认，保留 `voice_sessions`，不创建 `records`。

### 22.2 查询学生近况流程

```text
用户语音或文本提问
  -> ASR 或文本输入得到 query text
  -> AI 识别 intent = query_student
  -> 后端匹配学生候选
  -> 如果学生不确定，前端要求老师选择
  -> 后端按学生、时间、类型查询 records
  -> 后端裁剪上下文
  -> 文本模型生成结构化回答
  -> 前端展示事实、可能线索、建议
```

约束：

- 查询默认时间范围为近 30 天。
- 重要背景记录可以扩展到近 180 天。
- 回答必须引用记录日期和类型。
- 没有记录时要明确说“当前没有足够记录”，不能编造。

### 22.3 家校沟通草稿流程

```text
用户要求生成沟通稿
  -> AI 识别 intent = generate_parent_message
  -> 后端查找指定学生和相关事件
  -> 后端过滤其他学生隐私
  -> 文本模型生成草稿
  -> 前端展示草稿
  -> 用户复制或手动修改
```

约束：

- 系统不得自动发送微信或短信。
- 草稿中如需提到其他学生，应使用“同学”而非姓名，除非老师明确要求且有必要。
- 草稿不能做心理诊断、人格定性或处分结论。

## 23. 详细 API 请求与响应

### 23.1 登录

请求：

```http
POST /api/auth/login
Content-Type: application/json
```

```json
{
  "password": "YOUR_LOCAL_PASSWORD"
}
```

响应：

```json
{
  "ok": true,
  "user": {
    "id": "single_user",
    "displayName": "班主任"
  }
}
```

失败：

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_PASSWORD",
    "message": "密码不正确。"
  }
}
```

### 23.2 创建学生

请求：

```http
POST /api/students
Content-Type: application/json
```

```json
{
  "classId": "cls_001",
  "name": "张三",
  "gender": "male",
  "studentNo": "12",
  "aliases": ["三三"],
  "notes": "示例学生，不是真实数据。"
}
```

响应：

```json
{
  "ok": true,
  "student": {
    "id": "stu_001",
    "classId": "cls_001",
    "name": "张三",
    "gender": "male",
    "studentNo": "12",
    "aliases": ["三三"],
    "notes": "示例学生，不是真实数据。",
    "createdAt": "2026-09-01T08:00:00.000+08:00",
    "updatedAt": "2026-09-01T08:00:00.000+08:00"
  }
}
```

### 23.3 准备确认卡片

请求：

```http
POST /api/ai/prepare-confirmation
Content-Type: application/json
```

```json
{
  "voiceSessionId": "voice_001",
  "finalTranscript": "张三今天下午英语课趴桌子，问他也不太说话，放学前看起来眼睛有点红，明天提醒我找他聊聊。",
  "classId": "cls_001",
  "timezone": "Asia/Shanghai",
  "now": "2026-09-12T17:40:00.000+08:00"
}
```

响应：

```json
{
  "ok": true,
  "draft": {
    "intent": "create_record",
    "confidence": 0.86,
    "normalizedText": "张三今天下午英语课趴桌子，交流意愿低，放学前眼睛有点红。建议明天找他短谈。",
    "studentCandidates": [
      {
        "studentId": "stu_001",
        "name": "张三",
        "confidence": 0.92,
        "reason": "姓名精确匹配"
      }
    ],
    "recordDraft": {
      "type": "情绪观察",
      "occurredAt": "2026-09-12T15:30:00.000+08:00",
      "occurredAtText": "今天下午英语课、放学前",
      "title": "张三下午状态低落",
      "summary": "英语课趴桌子，交流意愿低，放学前疑似情绪低落。",
      "details": "老师询问时回应较少。",
      "teacherAction": null,
      "followUp": "明天找张三进行低压力短谈。"
    },
    "reminderDrafts": [
      {
        "dueAt": "2026-09-13T09:00:00.000+08:00",
        "dueAtText": "明天上午",
        "content": "找张三短谈，了解今天下午状态低落的原因。"
      }
    ],
    "needsClarification": false,
    "clarifyingQuestion": null
  }
}
```

### 23.4 保存确认后的记录

请求：

```http
POST /api/records
Content-Type: application/json
```

```json
{
  "voiceSessionId": "voice_001",
  "studentIds": ["stu_001"],
  "type": "情绪观察",
  "occurredAt": "2026-09-12T15:30:00.000+08:00",
  "title": "张三下午状态低落",
  "summary": "英语课趴桌子，交流意愿低，放学前疑似情绪低落。",
  "details": "老师询问时回应较少。",
  "involvedPeople": [],
  "teacherAction": null,
  "followUp": "明天找张三进行低压力短谈。",
  "source": "voice",
  "rawTranscript": "张三今天下午英语课趴桌子，问他也不太说话，放学前看起来眼睛有点红，明天提醒我找他聊聊。",
  "normalizedText": "张三今天下午英语课趴桌子，交流意愿低，放学前眼睛有点红。建议明天找他短谈。",
  "aiStructuredJson": {
    "intent": "create_record",
    "confidence": 0.86
  },
  "reminders": [
    {
      "studentId": "stu_001",
      "dueAt": "2026-09-13T09:00:00.000+08:00",
      "content": "找张三短谈，了解今天下午状态低落的原因。"
    }
  ]
}
```

响应：

```json
{
  "ok": true,
  "record": {
    "id": "rec_001",
    "studentIds": ["stu_001"],
    "type": "情绪观察",
    "title": "张三下午状态低落",
    "confirmedByTeacher": true
  },
  "createdReminderIds": ["rem_001"]
}
```

### 23.5 查询学生近况

请求：

```http
POST /api/ai/query-student
Content-Type: application/json
```

```json
{
  "studentId": "stu_001",
  "query": "张三今天状态不对，最近有没有什么相关情况？",
  "range": {
    "days": 30
  },
  "includeImportantBackgroundDays": 180
}
```

响应：

```json
{
  "ok": true,
  "result": {
    "studentId": "stu_001",
    "answer": "近 30 天有 2 条可能相关记录，主要集中在英语课后的状态变化。",
    "facts": [
      {
        "recordId": "rec_001",
        "date": "2026-09-12",
        "type": "情绪观察",
        "summary": "下午英语课趴桌子，交流意愿低。"
      }
    ],
    "possibleSignals": [
      "最近的低落记录与英语课后时间段有关。"
    ],
    "suggestions": [
      "建议先低压力短谈，确认今天是否有具体诱因。"
    ],
    "safetyNote": "以上只是基于历史记录的可能相关线索，不代表确定原因。"
  }
}
```

## 24. TypeScript 类型合同

共享类型建议放在 `packages/shared/src/types`。

### 24.1 基础类型

```ts
export type RecordType =
  | "情绪观察"
  | "课堂状态"
  | "学习情况"
  | "同伴关系"
  | "纪律事件"
  | "正向表现"
  | "家校沟通"
  | "谈话记录"
  | "重要背景"
  | "跟进提醒";

export type AiIntent =
  | "create_record"
  | "query_student"
  | "generate_parent_message"
  | "generate_talk_card"
  | "set_reminder"
  | "append_previous_record"
  | "clarify";

export type ReminderStatus = "pending" | "completed" | "cancelled";
export type VoiceSessionStatus =
  | "started"
  | "recording"
  | "stopping"
  | "completed"
  | "cancelled"
  | "failed";
```

### 24.2 确认卡片类型

```ts
export interface StudentCandidate {
  studentId: string;
  name: string;
  confidence: number;
  reason: string;
}

export interface RecordDraft {
  type: RecordType;
  occurredAt: string | null;
  occurredAtText: string | null;
  title: string;
  summary: string;
  details: string | null;
  teacherAction: string | null;
  followUp: string | null;
}

export interface ReminderDraft {
  dueAt: string | null;
  dueAtText: string | null;
  content: string;
}

export interface ConfirmationDraft {
  intent: AiIntent;
  confidence: number;
  normalizedText: string;
  studentCandidates: StudentCandidate[];
  recordDraft: RecordDraft | null;
  reminderDrafts: ReminderDraft[];
  needsClarification: boolean;
  clarifyingQuestion: string | null;
}
```

### 24.3 API 统一响应

```ts
export type ApiResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        details?: unknown;
      };
    };
```

注意：前文示例中有些响应直接使用顶层字段。正式实现时建议统一为 `ApiResult<T>`，减少前端分支。

## 25. AI Prompt 设计草案

### 25.1 语义整理系统提示词

```text
你是班主任工作记录助手。
你的任务是把老师的口语化输入整理为结构化 JSON。

必须遵守：
1. 只基于输入文本和给定学生名单判断。
2. 不做医学诊断、心理诊断、人格定性。
3. 不给学生贴“问题学生”等标签。
4. 不自动决定处分。
5. 不确定学生时，返回多个候选并标记 needsClarification。
6. 输出必须是合法 JSON，不要输出 Markdown。
7. 所有推测必须写成待确认或建议观察，不能写成确定事实。
```

### 25.2 语义整理用户消息模板

```text
当前时间：{{now}}
时区：{{timezone}}
班级学生名单：
{{student_list_json}}

老师原始转写：
{{final_transcript}}

请输出 ConfirmationDraft JSON。
```

### 25.3 查询学生系统提示词

```text
你是班主任的学生记录检索助手。
你只能根据给定历史记录回答。
如果历史记录不足，必须明确说明不足。
你可以总结可能相关线索，但不能断言原因。
你不能进行心理诊断、医学诊断、人格定性或处分建议。
回答要区分：事实、可能线索、建议下一步观察。
输出必须是合法 JSON。
```

### 25.4 家校沟通草稿系统提示词

```text
你是班主任家校沟通草稿助手。
目标是帮助老师生成语气克制、事实明确、避免定性的沟通文本。

必须遵守：
1. 不泄露其他学生不必要信息。
2. 不使用威胁、指责、羞辱性表达。
3. 不做心理或医学诊断。
4. 不夸大事件严重性。
5. 保留老师最终确认和修改空间。
6. 不自动发送，只生成草稿。
```

## 26. JSON Schema 校验要求

AI 输出必须经过 schema 校验，不允许未校验直接入库。

### 26.1 校验失败处理

流程：

```text
模型输出
  -> JSON.parse
  -> schema validate
  -> 成功：进入业务流程
  -> 失败：用修复 prompt 重试一次
  -> 仍失败：返回 ai_error，前端展示原始转写供手动编辑
```

### 26.2 修复 Prompt

```text
你上一次输出不是合法 JSON 或不符合 schema。
请只修复格式，不改变事实含义。
不要输出解释，不要输出 Markdown。
schema 摘要：
{{schema_summary}}

原始输出：
{{bad_output}}
```

## 27. 前端实现细节

### 27.1 组件拆分

```text
HomePage
  VoiceRecorderPanel
    VoiceButton
    Waveform
    LiveTranscript
    UploadRetryBanner
  RecentBubbleList
  HomeQuickActions

ConfirmationPage / ConfirmationSheet
  StudentCandidatePicker
  RecordTypePicker
  OccurredAtEditor
  SummaryEditor
  DetailsEditor
  FollowUpEditor
  RawTranscriptCollapse
  SaveCancelBar

StudentListPage
  StudentSearchInput
  StudentList
  AddStudentButton

StudentProfilePage
  StudentHeader
  TimelineFilterBar
  RecordTimeline
  StudentAiActions

ReminderPage
  PendingReminderList
  CompletedReminderList
```

### 27.2 hooks 拆分

```text
useVoiceRecorder
  - 管理麦克风权限
  - 管理 MediaRecorder 或 AudioWorklet
  - 管理录音状态机

useVoiceWebSocket
  - 建立连接
  - 发送 start/audio_chunk/stop/cancel
  - 接收 ack/partial/final/error

usePendingRecordings
  - IndexedDB 保存待上传录音
  - 失败重试
  - 页面刷新恢复

useConfirmationDraft
  - 调用 prepare-confirmation
  - 处理 AI 错误

useStudentSearch
  - 本地搜索学生
  - 支持姓名和别名
```

### 27.3 前端本地缓存

建议用 IndexedDB 保存待上传录音和未完成确认卡片。

对象存储：

```text
pending_recordings
  - id
  - createdAt
  - audioBlob
  - mimeType
  - durationMs
  - status
  - retryCount

pending_confirmations
  - id
  - voiceSessionId
  - finalTranscript
  - draftJson
  - createdAt
```

最低要求：

- 页面刷新不丢待上传录音。
- 关闭浏览器后重新打开，能看到待重试项。
- 老师明确删除前，不自动删除失败录音。

### 27.4 录音 MIME 检测

前端启动时检测：

```ts
const candidates = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/aac"
];

const supported = candidates.find((type) =>
  MediaRecorder.isTypeSupported(type)
);
```

如果没有可用 `MediaRecorder` 格式：

- 提示当前浏览器不支持录音。
- 后续再做 AudioWorklet fallback。

## 28. 后端模块细节

### 28.1 voice 模块

职责：

- `VoiceSessionService`
  - 创建会话。
  - 更新状态。
  - 保存 final transcript。
  - 标记失败或取消。
- `VoiceStreamGateway`
  - 处理 WebSocket 消息。
  - 校验消息格式。
  - 管理音频块顺序。
- `AsrAdapter`
  - 连接火山/豆包。
  - 转发音频。
  - 解析 partial/final/error。

接口草案：

```ts
export interface AsrAdapter {
  start(input: {
    sessionId: string;
    audioFormat: string;
    sampleRate: number;
  }): Promise<AsrStream>;
}

export interface AsrStream {
  sendAudioChunk(chunk: Buffer): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  onPartial(cb: (text: string) => void): void;
  onFinal(cb: (text: string) => void): void;
  onError(cb: (error: AsrError) => void): void;
}
```

### 28.2 ai 模块

职责：

- `TranscriptNormalizer`
  - 调用文本模型。
  - 返回 `ConfirmationDraft`。
- `IntentRouter`
  - 根据 intent 分派业务动作。
- `ContextBuilder`
  - 按学生和时间范围查上下文。
  - 裁剪字段。
- `AiSafetyGuard`
  - 校验输出是否包含禁用表达。
  - 校验 JSON schema。

### 28.3 records 模块

职责：

- `RecordService.createConfirmedRecord`
  - 事务写入 `records`。
  - 写入 `record_students`。
  - 创建提醒。
- `RecordService.searchByStudent`
  - 支持类型、时间范围、关键词筛选。
- `RecordService.deleteRecord`
  - 删除前校验存在。
  - 事务删除关联提醒或解除关联。

要求：

- 创建记录和创建提醒必须在同一事务中。
- 删除记录默认不删除学生。
- 删除学生时需要明确处理该学生的历史记录，MVP 可禁止删除有记录的学生，改为归档。

## 29. 错误码规范

### 29.1 通用错误

```text
UNAUTHORIZED
FORBIDDEN
VALIDATION_ERROR
NOT_FOUND
INTERNAL_ERROR
```

### 29.2 语音错误

```text
MIC_PERMISSION_DENIED
VOICE_WS_CONNECT_FAILED
VOICE_CHUNK_OUT_OF_ORDER
VOICE_SESSION_NOT_FOUND
ASR_AUTH_FAILED
ASR_TIMEOUT
ASR_RATE_LIMITED
ASR_UNSUPPORTED_AUDIO
ASR_EMPTY_AUDIO
```

### 29.3 AI 错误

```text
AI_RATE_LIMITED
AI_TIMEOUT
AI_INVALID_JSON
AI_SCHEMA_VALIDATION_FAILED
AI_UNSAFE_OUTPUT
AI_CONTEXT_TOO_LARGE
```

### 29.4 数据错误

```text
STUDENT_NOT_FOUND
STUDENT_AMBIGUOUS
RECORD_NOT_FOUND
RECORD_SAVE_FAILED
REMINDER_SAVE_FAILED
EXPORT_FAILED
```

前端展示原则：

- 对用户只显示可理解中文。
- 技术错误码可折叠显示或只进日志。
- 不展示第三方 API 原始错误中的密钥、签名、请求头。

## 30. 日志与观测

### 30.1 业务事件日志

建议记录：

```text
auth.login.success
voice.session.started
voice.session.completed
voice.session.failed
ai.confirmation.created
record.created
record.updated
record.deleted
student.created
reminder.created
reminder.completed
export.created
```

### 30.2 语音链路指标

建议统计：

- 录音时长。
- WebSocket 连接耗时。
- ASR 首个 partial 返回耗时。
- ASR final 返回耗时。
- AI 语义整理耗时。
- 保存记录耗时。
- 失败率。

### 30.3 日志脱敏

日志中允许：

- session id
- record id
- 错误码
- 耗时
- 文本长度

日志中避免：

- 完整学生隐私文本。
- API Key。
- Access Token。
- Cookie。
- 原始音频内容。

调试模式下如果必须记录文本，应只在本地开发环境开启，并明确标记。

## 31. PWA 细节

### 31.1 manifest

需要配置：

```json
{
  "name": "班级记忆",
  "short_name": "班级记忆",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#f7fcff",
  "theme_color": "#1298db",
  "orientation": "portrait",
  "icons": []
}
```

图标后续需要补：

- 192x192
- 512x512
- maskable icon

### 31.2 Service Worker 缓存策略

MVP 策略：

- App shell：cache first。
- API 请求：network only。
- 学生和记录数据：不做离线写入同步，避免冲突。
- 待上传录音：IndexedDB 本地保存，不依赖 Service Worker。

### 31.3 离线提示

如果离线：

- 首页仍可打开。
- 可以录音并保存到待上传。
- 不调用 ASR 和 AI。
- 提示“网络恢复后可继续识别”。

## 32. 数据保留策略

### 32.1 音频文件

MVP 建议：

- ASR 成功且老师保存记录后，音频文件默认保留 7 天。
- ASR 成功但老师取消保存，音频文件保留 24 小时。
- ASR 失败的音频保留到老师手动删除或重试成功。

原因：

- 保留短期音频便于排查识别错误。
- 不长期保存原始音频，降低隐私风险。

### 32.2 AI 日志

MVP 建议：

- `ai_logs.output` 可以保留结构化输出。
- `input_summary` 只保存摘要或文本长度，不保存完整敏感上下文。
- 真实试用阶段如需保存完整输入，必须只在个人本地环境开启。

### 32.3 删除策略

- 删除记录：软删除优先，字段 `deleted_at` 后续可加。
- 删除学生：MVP 建议先不物理删除有历史记录的学生，改为归档。
- 导出数据：导出文件生成后可设置 24 小时自动删除。

## 33. 备份与恢复

### 33.1 备份内容

必须备份：

- SQLite 数据库。
- `data/audio/pending` 中未处理音频。
- 配置模板，不包含真实密钥。

不建议备份：

- 短期已归档音频。
- 临时导出文件。

### 33.2 备份频率

个人试用：

- 每日一次数据库备份。
- 每次启动服务时检查最近备份时间。

### 33.3 恢复验证

每次改数据库结构后，应至少做一次恢复验证：

```text
停止服务
复制备份数据库到临时目录
用迁移脚本升级
启动服务指向临时数据库
检查学生列表、时间线、提醒
```

## 34. 真实试用观察表

真实使用一到两周后，建议记录以下指标：

```text
每天打开次数
每天语音记录数
每条语音平均时长
ASR 识别错误次数
学生姓名识别错误次数
AI 意图识别错误次数
老师手动修改确认卡片次数
老师取消保存次数
查询学生近况次数
生成家校沟通草稿次数
待上传失败次数
```

这些数据用于判断：

- 语音入口是否真的低成本。
- 确认卡片是否太麻烦。
- 学生姓名识别是否需要加强。
- 哪些 AI 功能是真高频。
- 哪些字段没有实际价值。

## 35. 更细的开发任务拆分

### TASK 01: 工程骨架

范围：

- 建立 monorepo 或前后端双目录。
- 配置 TypeScript。
- 配置代码格式化。
- 前端 Vite 可启动。
- 后端健康检查可启动。

验收：

- Web 首页能打开。
- `/api/health` 返回 `{ "ok": true }`。

### TASK 02: 静态 Demo 迁移

范围：

- 将 `demo/index.html` 视觉迁移到 React。
- 不接真实录音。
- 保留按住波形和模拟气泡。

验收：

- 移动端视觉与静态 Demo 基本一致。
- 鼠标和触摸都能触发。

### TASK 03: SQLite 与基础数据

范围：

- 建表。
- 初始化默认班级。
- 学生 CRUD。
- 记录 CRUD。

验收：

- 可新增学生。
- 可手动新增记录。
- 学生档案能显示时间线。

### TASK 04: 单用户登录

范围：

- 单密码登录。
- Session Cookie。
- API 鉴权中间件。

验收：

- 未登录访问 API 返回 401。
- 登录后可访问学生列表。

### TASK 05: 本地录音

范围：

- 前端接入麦克风。
- 录音生成 Blob。
- IndexedDB 保存失败录音。
- 后端上传接口保存音频。

验收：

- iPhone Safari 可录音。
- 刷新页面后失败录音仍在。

### TASK 06: WebSocket 语音网关模拟版

范围：

- 前端发送 start/audio_chunk/stop。
- 后端返回模拟 partial/final。
- 完成协议和状态机。

验收：

- 不接第三方 ASR 也能跑完整链路。

### TASK 07: 火山/豆包 ASR 适配

范围：

- 后端新增 ASR adapter。
- 接入真实流式识别。
- 不改前端协议。

验收：

- 5-30 秒语音可得到 final transcript。
- 服务端日志无密钥。

### TASK 08: AI 确认卡片

范围：

- final transcript 调文本模型。
- 输出 ConfirmationDraft。
- schema 校验。
- 前端确认卡片。

验收：

- 典型口语输入能生成可保存草稿。
- 不确定学生时必须人工选择。

### TASK 09: 查询与生成

范围：

- 查询学生近况。
- 生成谈话卡片。
- 生成家校沟通草稿。

验收：

- 回答引用具体记录。
- 草稿不自动发送。

### TASK 10: 导出、备份、试用准备

范围：

- JSON 导出。
- SQLite 备份脚本。
- 错误日志查看。
- 真实试用清单。

验收：

- 可导出全部数据。
- 可从备份恢复。

## 36. 实现者注意事项

实现时优先级：

1. 不丢数据。
2. 不暴露密钥。
3. 不静默写入。
4. 不编造学生历史。
5. 先跑通窄流程，再扩展功能。

每个 TASK 完成后必须说明：

- 修改文件。
- 修改内容。
- 已执行验证。
- 未执行验证及原因。
- 风险和假设。
