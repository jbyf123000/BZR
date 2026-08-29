# TASK：Phase 7 独立文本对话

## 0. 任务身份、范围和回滚点

本文件是 Phase 7 的实施规范。后续每个 leaf 的实施者为 `omp/grok-gateway/composer-2.5`，只能按本 TASK 的顺序和封闭文件列表实施，不得作架构选择、扩大范围或提交。规划与独立审核仍按 `AGENTS.md` 执行。

- 分支和回滚点：`docs/independent-chat`，`60de33d docs: 独立对话需求与 Phase 7 目标规范`。
- 前置依赖：仅 Phase 1 登录/AppShell、SQLite 和已有文本模型 adapter；不依赖 Phase 2-6。
- 总禁止：不改 `.env`、数据库文件、依赖、package script、认证模型、部署、旧 public API、Phase 4/5 prompt 或 JSON schema；不提交。
- 不新增 npm 依赖、聊天库、Markdown 库、SSE、WebSocket、第三方聊天产品、图片/文档/搜索/工具调用/语音输入/RAG/学生上下文。
- 测试和日志只能使用虚构通用文本；不得记录完整对话、Cookie、密钥、真实学生信息或上游原文错误。

## 1. 已拍板的不可变决策

### 1.1 传输：本 TASK 固定为非流式

本任务只实现非流式完整返回：`POST` 发送/重试等待模型完成后一次返回完整文本，**不实现 SSE、WS 或真流式**。UI 请求期间显示“正在回复”和“停止”。

停止固定为：前端先调用 stop API，随后 abort 本地 fetch；后端 abort 对应 controller，把 pending 助手消息置 `stopped` 且 `content = NULL`，迟到 resolve/reject 必须被忽略。不得写半截成功或伪造成功。因为没有已下发内容，停止态只显示“已停止”。真 SSE 只能未来单开 TASK。

### 1.2 SQLite：只新增对话表

仅在 `src/apps/api/src/db/schema.ts` 的 `SCHEMA_SQL` 末尾追加以下 SQL；旧表、旧列和旧数据一律不碰：

```sql
CREATE TABLE IF NOT EXISTS chat_conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_updated_at
  ON chat_conversations(updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT,
  status TEXT NOT NULL CHECK (status IN ('completed', 'generating', 'failed', 'stopped')),
  client_request_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_created_at
  ON chat_messages(conversation_id, created_at ASC, id ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_client_request_id
  ON chat_messages(client_request_id)
  WHERE client_request_id IS NOT NULL;
```

`content` 只允许生成中/失败/停止的 assistant 为 `NULL`；user 和 completed assistant 必须非空。`getDb()` 已执行 `SCHEMA_SQL`，所以严禁改 `src/apps/api/src/db/index.ts` 和 `src/apps/api/src/db/migrate.ts`，严禁 `ALTER TABLE`、手写 migration、down migration 或数据迁移。

`FullDataExport` 和 `exportAll()` 默认纳入两数组 `chatConversations`、`chatMessages`。学生导出不带对话。全库备份的 `VACUUM INTO` 自动包含新表，不增加备份代码。

### 1.3 Shared 类型和手写 schema

在 `@bzr/shared` 增加且只增加以下合同：

```ts
export type ChatMessageRole = "user" | "assistant";
export type ChatMessageStatus = "completed" | "generating" | "failed" | "stopped";

export interface ChatConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string | null;
  status: ChatMessageStatus;
  clientRequestId: string | null;
  createdAt: string;
}

export interface ChatConversationDetail {
  conversation: ChatConversation;
  messages: ChatMessage[];
}

export interface ChatSendMessageRequest { content: string; clientRequestId: string; }
export interface ChatRetryMessageRequest { clientRequestId: string; }
```

本仓库没有运行时 Zod。`schemas/index.ts` 必须复用既有手写 parser、`SchemaValidationError`、plain-object 和 unknown-key 拒绝风格；禁止新增 zod。新增导出：

- `parseChatCreateConversationRequest(value)`：仅接受空对象 `{}`。
- `parseChatSendMessageRequest(value)`：仅接受 `content`、`clientRequestId`。
- `parseChatRetryMessageRequest(value)`：仅接受 `clientRequestId`。

`content` 先 trim 后必须为 1-4000 个 JavaScript 字符，保存 trim 后的值、保留内部换行。`clientRequestId` 必须匹配 `/^[A-Za-z0-9_-]{1,100}$/`。所有未知字段、空值、空白、超长、非法 id 一律是 HTTP 400 `VALIDATION_ERROR`。

### 1.4 固定 HTTP API

所有路径均用 `{ preHandler: requireAuth }`。未登录必须是 HTTP 401 和既有 `{ ok:false, error:{ code:"UNAUTHORIZED", message:"未登录或登录已过期。" } }`。成功为 `ok(data)`，失败为 `fail(code, message)`；不得泄漏上游正文/密钥。

| 方法和路径 | body | 成功 data |
| --- | --- | --- |
| `GET /api/chat/conversations` | 无 | `ChatConversation[]`，按 `updatedAt DESC, id DESC` |
| `POST /api/chat/conversations` | `{}` | HTTP 201，`ChatConversation`，title 为“新对话” |
| `GET /api/chat/conversations/:conversationId` | 无 | `ChatConversationDetail`，消息按 `createdAt ASC, id ASC` |
| `DELETE /api/chat/conversations/:conversationId` | 无 | `{ deleted: true }` |
| `POST /api/chat/conversations/:conversationId/messages` | `ChatSendMessageRequest` | HTTP 201，`{ userMessage, assistantMessage }`，均为 completed |
| `POST /api/chat/conversations/:conversationId/messages/:messageId/retry` | `ChatRetryMessageRequest` | `{ userMessage, assistantMessage }`，assistant 为 completed |
| `POST /api/chat/conversations/:conversationId/generations/:clientRequestId/stop` | 无 | `{ stopped: true }` |

所有路径参数必须是非空、最长 128 字符字符串，否则 HTTP 400 `VALIDATION_ERROR`。服务器 id 固定为 `chat_` 或 `msg_` + `crypto.randomUUID().slice(0, 12)`；浏览器只生成 `clientRequestId`，使用 `crypto.randomUUID()`。

| code | HTTP | 固定中文 message | 场景 |
| --- | --- | --- | --- |
| `CHAT_CONVERSATION_NOT_FOUND` | 404 | 未找到该对话。 | 对话缺失/已删 |
| `CHAT_MESSAGE_NOT_FOUND` | 404 | 未找到该消息。 | retry 目标无效或不属对话 |
| `CHAT_GENERATION_NOT_FOUND` | 404 | 未找到该生成任务。 | stop id 不存在 |
| `CHAT_GENERATION_IN_PROGRESS` | 409 | 当前对话正在生成回复。 | 同会话已有 generating |
| `CHAT_GENERATION_NOT_ACTIVE` | 409 | 当前生成任务已结束。 | stop completed/failed |
| `CHAT_GENERATION_STOPPED` | 409 | 回复已停止。 | 原请求在 stop 后返回 |
| `CHAT_GENERATION_TIMEOUT` | 504 | 回复超时，请稍后重试。 | 30 秒超时 |
| `CHAT_GENERATION_FAILED` | 502 | 回复服务暂时不可用，请稍后重试。 | 模型异常/空/非文本/非 2xx |

### 1.5 服务端状态机、隔离和上下文

chat 模块只可依赖 `@bzr/shared` 对话合同、`db/index`、text-model adapter、api-result、auth middleware、Fastify/Node 类型。禁止 import 学生、记录、提醒、语音、AI 确认、classes 的 service/routes；禁止查询其表或调用其 API。

固定状态机：

1. send 先检查 conversation 存在且无 generating assistant；写入 completed user 和 generating assistant 占位，更新 conversation，再模型调用。
2. 首条 user 写入时若 title 为“新对话”，改为其空白归一化前 30 字符；超过 30 加“…”；以后不改标题。
3. 成功仅在 active memory fence 指向同一 assistant、未 abort、会话仍在、行仍为 generating 时写完整非空 content 并改 completed；否则丢弃迟到结果。
4. 模型失败/超时：保留 user，把占位 assistant 改 failed、`content = NULL`，返回固定错误；不伪造成功。
5. stop：按 conversationId/clientRequestId 找 generating assistant，先建立 abort/fence，再持久化 stopped，最后清理 active map。重复 stop 已 stopped 返回 `{ stopped:true }`；completed/failed 为 `CHAT_GENERATION_NOT_ACTIVE`。delete 先 abort/fence 全部生成，再删 conversation；迟到 callback 不得重建消息。
6. retry 仅接受 `assistant + failed`，且其前一条必须 completed user，否则 `CHAT_MESSAGE_NOT_FOUND`。复用该 assistant 行，清 content、设 generating、写新的 client_request_id，再生成；stopped 无 retry。

每会话最多一个 generating。active map 必须在成功、失败、超时、停止、删除和 finally 全部清理。禁止 `process.exit()`、`--test-force-exit`、`unref()`、`terminate()`、`closeAllConnections()`、未等待 timer 或宽泛 catch 掩盖泄漏。

模型输入严格只有：以下固定 system prompt + 当前会话 completed user/assistant + 当前 user；不读任何其他表：

```text
你是班主任的通用文本助手。回答应清晰、实用；不声称读取学生档案，不生成学生事实记录，不执行外部操作。
```

窗口算法固定：先保留当前 user，再由新到旧累加已完成历史，非 system content 合计最多 12000 字符，最后恢复时间顺序；只丢最旧 completed，绝不丢当前 user；绝不传 generating/failed/stopped。

### 1.6 Text-model adapter

在现有 `complete()` 旁增加，且不改变 `complete()` 的签名/实现语义：

```ts
chat(input: {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string>;
```

`DoubaoTextModelAdapter.complete()` 必须继续发送 `response_format: { type: "json_object" }` 和保留 `stripModelFence`。`chat()` 复用 `resolveChatCompletionsUrl()`，发送 model、原样 messages、`temperature ?? 0.4`，禁止带 `response_format/json_object`，透传同一个 signal，读取 `choices[0].message.content` 的非空字符串并只 trim，禁止 `stripModelFence`。

`MockTextModelAdapter.chat()` 不读 DB、不过网；预 abort 时抛 AbortError，否则返回 `模拟回复：已收到“<最后一条 user 前 40 字符>”。`，无 user 时 `模拟回复：已收到。`。工厂继续使用 `textModelMode()`：测试进程和无凭据为 Mock。

### 1.7 前端固定行为和文案

- `AppPage` 加 `chat`；导航项固定 `{ id:"chat", label:"对话", symbol:"聊" }`，顺序“记录、对话、学生、设置”。
- `/chat` 双向映射；未知 path 仍 home。移动端 `.app-nav-list` 固定 `repeat(4, minmax(0, 1fr))`，375px 无重叠或横向滚动，标签仍 12px。
- `ChatPage` 只接收 `feedbackMode`、`textModelMock`，不接收学生/记录 props。首次进入读取列表；空列表自动创建并打开“新对话”；刷新后打开最新会话。
- 必须有“新对话”“删除”“发送”“停止”“重试”“复制”“会话”按钮。删除固定确认：`window.confirm("删除此对话后，消息无法恢复。确定删除吗？")`。
- 空态文案“这是不连接学生档案的通用对话。”；textarea aria-label 为“输入对话内容”。纯文本 `white-space: pre-wrap`，不渲染 Markdown。
- 桌面 Enter 发送、Shift+Enter 换行；移动端 Enter 换行，只能按钮发送。发送时 textarea、发送、新对话、删除和会话选择禁用，显示“正在回复”。
- `textModelMock && !feedbackMode`：禁用输入/发送/重试，精确显示“当前为模拟服务，正式对话已停用”；仍可浏览、新建、删除会话。
- `textModelMock && feedbackMode`：显示“试用反馈模式：当前对话为模拟结果，仅供反馈。”，每条 completed assistant 显示“模拟”。
- stop 后使 request version 失效、reload conversation，迟到结果不得 setState；failed 显示“回复失败，请重试。”和“重试”，stopped 显示“已停止”。复制成功“已复制”，失败“复制失败，请手动复制”。
- 禁止把结果导入确认卡片、主页、QueryPanel 或学生档案。

## 2. Large-part plan

| ID | 所有权边界 | 依赖和集成顺序 | 独立验收 | 回滚边界 |
| --- | --- | --- | --- | --- |
| `P7-LP1` 数据合同和持久化 | shared 类型/parser、SQLite 新表、全量 JSON 导出及测试 | 首先；`P7-LP2/3/4` 依赖它 | schema 可重复执行，导出含 chat 且学生导出不含 | 仅回滚源码；chat 表可保留，绝不删旧业务数据 |
| `P7-LP2` 多轮 adapter | `TextModelAdapter.chat`、Doubao/Mock、单测 | 依赖 LP1，在服务端前完成 | complete JSON 合同不变；chat 无 json_object、可 abort、Mock 不联网 | 仅回滚 adapter/test，不变更环境变量 |
| `P7-LP3` chat 后端 | modules/chat、server 注册、service/route 测试 | 依赖 LP1/2 | 鉴权、CRUD、多轮、截断、停止/删除 fence、隔离通过 | 回滚 chat/server，表和 chat 数据可留 |
| `P7-LP4` chat 前端 | AppShell、路由、web client、ChatPage/CSS | 依赖 LP3 固定 API，最后接入 | `/chat`、四项导航、Mock、发送/停止/重试/删除可用 | 回滚前端后隐藏入口，后端不受影响 |
| `P7-LP5` 集成验证 | 不拥有源码，只验证 | LP1-4 都完成后 | build/lint/test 自然结束，对话测试 >0，人工验收完整 | 按失败 leaf 回滚；总点为 `60de33d` |

固定顺序：`P7-LP1 -> P7-LP2 -> P7-LP3 -> P7-LP4 -> P7-LP5`。任何 part 审核失败只能回退其拥有的 leaf，不得顺手重构别的 part。

## 3. Leaf-task plan

### `P7-01` Shared 对话合同

- **Parent/依赖**：`P7-LP1`；无上游。
- **背景/目标**：当前 shared 没有聊天合同；实现第 1.3 节类型、`FullDataExport` 字段和三个手写 parser，旧合同不变。
- **精确允许修改**：
  - `src/packages/shared/src/types/index.ts`
  - `src/packages/shared/src/schemas/index.ts`
- **禁止范围**：禁止改 `shared/src/index.ts`、旧 Phase 4/5 类型/schema、任意 app 文件、DB、测试、依赖；不加 Zod。
- **输入**：第 1.3 节和现有 schema 风格。
- **步骤**：1) 增加精确 types 和两个 FullDataExport 字段；2) 增加三 parser/key set；3) 实现 trim、4000、request-id 和 unknown-key 合同。
- **期望/边界**：合法 body 通过；`null`/数组、未知字段、纯空白、4001 字符、含空格/中文/`.` 的 request id 拒绝；旧 parser 不变。
- **验证**（`src/`）：`npm run lint --workspace packages/shared`
- **验收**：退出码 0；仅两允许文件有 diff；无依赖或旧合同变更。
- **输出格式**：修改文件；类型/parser；验证命令和退出码；未运行验证及原因；风险/假设；不得提交。
- **回滚**：恢复这两文件到 `60de33d`，无数据影响。
- **预估上下文**：18K tokens，低于 100K。

### `P7-02` SQLite 表和全量导出

- **Parent/依赖**：`P7-LP1`；依赖 `P7-01`。
- **背景/目标**：会话需要持久化，导出是显式表清单；按第 1.2 节追加 schema、导出和回归测试。
- **精确允许修改**：
  - `src/apps/api/src/db/schema.ts`
  - `src/apps/api/src/modules/export/service.ts`
  - `src/apps/api/test/phase6-export.test.ts`
- **禁止范围**：禁止改 db/index、db/migrate、旧表、数据库文件、backup、export routes、shared、依赖；不写 ALTER/migration。
- **输入**：`P7-01`、第 1.2 节 SQL/字段。
- **步骤**：1) 仅在 SCHEMA_SQL 末尾追加精确 SQL；2) exportAll 末尾增加精确字段和 `SELECT *`；3) 更新 Phase 6 测试 table union、虚构 chat fixture 和导出/学生隔离断言，保留既有断言。
- **期望/边界**：memory DB 重复初始化安全；空表导出空数组；content NULL 可导出；`aiLogs` 仍不导出；学生导出无 chat 字段。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/api
  npm run test --workspace apps/api -- test/phase6-export.test.ts
  ```
- **验收**：两命令 0，目标测试实际执行 >0；只追加两表/两索引；migrate 未改。
- **输出格式**：修改文件；表/导出变更；验证命令和退出码；未运行验证及原因；风险/假设；不得提交。
- **回滚**：回滚三文件；已创建 chat 表/数据可保留，严禁删除旧业务数据。
- **预估上下文**：24K tokens，低于 100K。

### `P7-03` 多轮 text-model adapter

- **Parent/依赖**：`P7-LP2`；依赖 `P7-01`。
- **背景/目标**：complete 是 JSON 任务合同；按第 1.6 节增加纯文本多轮 chat 和测试，不改变 complete。
- **精确允许修改**：
  - `src/apps/api/src/adapters/text-model/index.ts`
  - `src/apps/api/test/text-model-adapter.test.ts`
- **禁止范围**：禁止改 AI service、Phase 4/5 prompt/test、config、`.env`、DB、web、依赖；禁止删弱现有 complete 测试或加流式。
- **输入**：第 1.6 节、既有 `textModelMode` 和 URL helper。
- **步骤**：1) 给 interface/Mock/Doubao 加精确 chat 签名；2) 实现 Doubao body 无 response_format、signal 透传和安全错误；3) 实现无 DB/网络的稳定 Mock；4) 测试 complete 仍 json_object，chat 无 json_object、URL/messages/signal/abort/Mock 合同。
- **期望/边界**：测试工厂仍 Mock；endpoint 带或不带 completions 均正确；chat 空 choices/空 content/HTTP 401 安全失败；预 abort 失败；换行保留。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/api
  npm run test --workspace apps/api -- test/text-model-adapter.test.ts
  ```
- **验收**：命令 0，实际测试 >0 且自然结束；complete JSON body/Mock Phase 4/5 分支未变。
- **输出格式**：修改文件；chat 合同；验证命令和退出码；未运行验证及原因；风险/假设；不得提交。
- **回滚**：只回滚本 leaf 两文件，不影响数据。
- **预估上下文**：32K tokens，低于 100K。

### `P7-04` chat service、路由和后端测试

- **Parent/依赖**：`P7-LP3`；依赖 `P7-01`、`P7-02`、`P7-03`。
- **背景/目标**：实现固定 API、多轮/截断、持久化、停止 fence、隔离和生产 handler 集成测试。
- **精确允许修改**：
  - `src/apps/api/src/modules/chat/service.ts`（新建）
  - `src/apps/api/src/modules/chat/routes.ts`（新建）
  - `src/apps/api/src/server.ts`
  - `src/apps/api/test/chat-service.test.ts`（新建）
  - `src/apps/api/test/chat-routes.test.ts`（新建）
- **禁止范围**：禁止改 auth/shared/adapter/db/export、学生/记录/提醒/语音/AI 确认模块与测试、`.env`、依赖。chat module 禁止 import 这些业务模块/查询其表/写完整正文 ai_logs。
- **输入**：上游 leaf、第 1.4/1.5 节全部合同。
- **步骤**：1) 新建 service 并导出 `createChatService()`，可注入 adapter factory 测试、生产默认 factory；2) 参数化 SQL 实现 list/create/load/delete/send/retry/stop 和 active registry；3) 固定 prompt/12000 窗口/状态机；4) routes 注册精确路径、requireAuth、parser/error 映射，允许注入 factory；5) server 仅 import/register chatRoutes（auth 后、export 前）；6) service test memory DB；7) route test Fastify+cookie+生产 routes。
- **期望/边界**：未登录全部 401；创建-两轮-读回-删除后 GET 404；同会话重复生成 409；失败留 user + failed assistant；删除不会被迟到 callback 重建；input 不含插入的虚构学生姓名、notes 和 records 秘密值。
- **必须测试的边界**：空/未知 body、错误 id、404、retry 非 failed、stop completed、30 秒 timeout、模型空/抛错、同时间顺序、12000 截断仍当前 user、删除生成中；用真实 deferred adapter 让 callback 在 stop 后实际 resolve，断言 stopped/null 仍成立，不能只取消 timer 声称成功。
- **测试规则**：每例 `beforeEach resetDbForTesting(":memory:")`；`afterEach` 必须 `await app.close()` 后 reset；不得 `process.exit` 或 force-exit。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/api
  npm run test --workspace apps/api -- test/chat-service.test.ts test/chat-routes.test.ts
  npm run test --workspace apps/api -- test/ai-confirmation.test.ts test/ai-confirmation-routes.test.ts test/phase5-record-query.test.ts
  ```
- **验收**：三命令 0，chat 测试实际执行 >0 且自然结束；server 已注册；无 prohibited import；Phase 4/5 回归不变。
- **输出格式**：修改文件；API/状态机；验证命令和退出码；未运行验证及原因；风险/假设；不得提交。
- **回滚**：回滚本 leaf 五文件；chat 表/数据可留，绝不删旧业务数据。
- **预估上下文**：78K tokens，低于 100K。

### `P7-05` 前端导航和 ChatPage

- **Parent/依赖**：`P7-LP4`；依赖 `P7-04` API 测试已通过。
- **背景/目标**：当前底栏三项、无 `/chat`、无 web chat client；按第 1.7 节实现自研响应式 UI，不碰旧业务页面。
- **精确允许修改**：
  - `src/apps/web/src/components/AppShell.tsx`
  - `src/apps/web/src/components/AppShell.css`
  - `src/apps/web/src/app/index.tsx`
  - `src/apps/web/src/lib/api.ts`
  - `src/apps/web/src/features/chat/ChatPage.tsx`（新建）
  - `src/apps/web/src/features/chat/ChatPage.css`（新建）
- **禁止范围**：禁止改 preferences、global CSS、主页语音、QueryPanel、学生页、确认卡、PWA 配置、package.json、依赖、后端/shared；禁止聊天/Markdown 库、SVG/iframe；禁止前端直连模型或导入档案数据。
- **输入**：`P7-01` types、`P7-04` API、第 1.7 节文案；App 已持有 `feedbackMode` 和 `health?.textModel`。
- **步骤**：1) api.ts 仅复用 private request 添加 `get/create/getDetail/delete/send/retry/stop` 方法，路径/类型精确匹配第 1.4 节；2) AppShell 添加 chat、四列 CSS；3) app/index import/render ChatPage、传 feedbackMode/textModelMock、加双向 `/chat`；4) 新建 ChatPage/CSS 实现列表、面板、新建、确认删除、消息、输入、发送/停止/重试/复制/Mock；5) 用 request version/ref + AbortController 防止迟到 setState；6) 手查 desktop/375px。
- **期望/边界**：登录 `/chat`，空列表自动建会话，刷新恢复，删除消失；4001/空白前端不发请求并提示“请输入 1 到 4000 个字符的内容。”；health 未载入、请求失败、双击、切换/删除/离开、clipboard 拒绝、移动 Enter、stop 成功竞态均不破坏状态。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/web
  npm run build --workspace apps/web
  ```
  手工：登录 `/chat`、三轮、刷新、删除、Mock 停用/反馈、desktop 和 375px。
- **验收**：两命令 0；仅六允许文件有 diff；375px 无横向滚动/遮挡且输入框可用；Network 仅 `/api/*`，没有密钥或 `volces.com`。
- **输出格式**：修改文件；UI/API 接入；验证命令和退出码；人工结果；未运行验证及原因；风险/假设；不得提交。
- **回滚**：回滚六文件即可隐藏 UI/路由，后端/表不受影响。
- **预估上下文**：72K tokens，低于 100K。

### `P7-06` 阶段集成验证（无源码改动）

- **Parent/依赖**：`P7-LP5`；依赖 `P7-01` 至 `P7-05`。
- **背景/目标**：跨 shared/SQLite/adapter/Fastify/React 的最终门槛；只验证，不改源码。
- **精确允许修改**：无。只读输出和 git diff；严禁写入、格式化、快照更新、提交。
- **禁止范围**：所有仓库文件、`.env`、数据库、scripts、测试参数；禁止 force-exit/process.exit/unref/terminate/closeAllConnections。
- **步骤**：1) 确认 diff 仅是 P7-01 至 P7-05 允许文件；2) 跑命令并记录退出码/聊天实际条数；3) 以 Mock 完成第 1.7 节手工验收；4) 交独立审核，不提交。
- **期望/边界**：全部自然结束；web workspace 的 0 测试不能计作对话覆盖，必须从 API chat TAP 条目证明 >0；无真实凭据不阻塞，SSE 不在验收范围。
- **验证**（`src/`）：
  ```powershell
  npm run build
  npm run lint
  npm run test --workspaces
  ```
- **验收**：全部 0，chat-service/chat-routes 实际执行 >0，`ai-confirmation`/`phase5-record-query` 回归通过，且尚未提交。
- **输出格式**：工作区范围；每命令/退出码；聊天条数；人工结果；未执行项/原因；风险/假设；不得提交。
- **回滚**：按失败 leaf 回滚；总回滚点 `60de33d`，不得删旧业务数据。
- **预估上下文**：12K tokens，低于 100K。

## 4. 总验收和禁止清单

只有 `P7-06` 通过且独立审核为 `PASS` 或 `PASS_WITH_NOTES` 才能提交。必须满足 `REQUIREMENTS_CHAT.md` 第 11 节：导航和 `/chat`、三轮、刷新持久化、删除后 404、无前端密钥/第三方直连、模型输入隔离、Phase 4/5 回归、未登录 401、375px 可用。

再次明确禁止：实现 SSE/真流式；让 `complete()` 失去 `json_object`；让 `chat()` 发送 JSON 合同；改旧表/旧业务语义或 migrate；chat import 学生/记录/提醒/语音/AI 确认；将档案数据传给模型或 UI；将对话写入 records/reminders/voice_sessions；把 Mock 当真实；新增依赖；未审核即提交。
