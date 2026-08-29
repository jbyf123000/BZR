# TASK：Phase 8 对话模型切换

## 0. 任务身份、范围和回滚点

本文件是 Phase 8 的实施规范。后续每个 leaf 的实施者为 `omp/grok-gateway/composer-2.5`，只能按本 TASK 的顺序和封闭文件列表实施，不得作架构选择、扩大范围或提交。规划与独立审核由主代理 `xai-oauth/grok-4.6` 执行。一次只做一个 leaf；leaf 审核通过后由主代理提交，再开始下一 leaf。

- 分支和回滚点：`feat/chat-model-switch`，`34094ef feat(chat): 实现 Phase 7 独立文本对话`。
- 前置依赖：Phase 7 独立对话已在 main。
- 总禁止：不改 `.env`、数据库文件、依赖、package script、认证模型、部署、旧 public API（除本 TASK 明确新增的 chat 字段/路径）、Phase 4/5 prompt 或 JSON schema；实施者不得提交。
- 不新增 npm 依赖、聊天库、Markdown 库、SSE、WebSocket、第三方聊天产品、图片/文档/搜索/工具调用/语音输入/RAG/学生上下文。
- 测试和日志只能使用虚构通用文本与虚构模型 id（如 `gpt-test-a`）；不得记录完整对话、Cookie、密钥、真实学生信息或上游原文错误。
- 不把语音文档或 stash 中的「豆包语音 + 自定义文本」改动带进本分支。

## 1. 已拍板的不可变决策

### 1.1 范围只限独立对话

只改 `/chat` 的模型选择与 `chat()` 上游 `model` 字段。`complete()` 签名、JSON `response_format`、Phase 4/5 路径继续锁环境变量 `TEXT_MODEL_NAME`，本阶段一律不碰。

### 1.2 选项来自上游 `/models`

后端用同一套 `TEXT_MODEL_API_KEY` + `TEXT_MODEL_ENDPOINT` 请求 OpenAI 兼容 `GET {modelsUrl}`。

`resolveModelsUrl(endpoint)` 固定：

1. trim、去掉末尾 `/`。
2. 若 pathname 以 `/chat/completions` 结尾，换成 `/models`。
3. 若已以 `/models` 结尾，保持。
4. 否则在 pathname 后追加 `/models`。
5. 空 endpoint 时默认 `https://ark.cn-beijing.volces.com/api/v3/models`。

禁止拼成 `.../chat/completions/models`。禁止前端直连上游。响应只取 `data[].id` 字符串，去重保序。若当前默认模型（`textModelMode()==="doubao"` 时为 trim 后的 `TEXT_MODEL_NAME`，否则 `"mock"`）不在列表中，插到最前。列表失败或非 2xx：`GET /api/chat/models` 仍 HTTP 200，只返回默认模型一项，不把上游 body/密钥写入错误或日志。

测试进程与无凭据：`listModels()` 不联网，返回 `[{ id: "mock" }]`。

### 1.3 发送时把选中 model 同步上游

`TextModelAdapter.chat()` 增加可选 `model?: string`。有值则作为请求 JSON 的 `model`；缺省仍用构造器里的 `this.deps.model`。`complete()` 禁止增加该参数。

`POST .../messages` 与 `POST .../retry` 的 body 增加可选 `model`。省略则用默认模型。若提供，必须通过 parser，且必须属于「当前 `listModels()` 的 id 集合 ∪ 默认模型」。否则 HTTP 400 `VALIDATION_ERROR`，message 固定 `模型不可用。`。通过后把该 id 传给 `chat({ model })`。

不把 model 写入 `chat_conversations` / `chat_messages`。重试使用请求里的 model，不读历史。

### 1.4 model id 合同

可选字段 `model`：

- 省略或 JSON `undefined`：合法，表示默认。
- `null`、`""`、纯空白、非字符串：HTTP 400 `VALIDATION_ERROR`。
- 字符串先 trim，必须匹配 `/^[A-Za-z0-9._:-]{1,128}$/`。
- 未知键仍拒绝。

新增类型：

```ts
export interface ChatModelOption { id: string }
export interface ChatModelList { models: ChatModelOption[] }
export interface ChatSendMessageRequest {
  content: string;
  clientRequestId: string;
  model?: string;
}
export interface ChatRetryMessageRequest {
  clientRequestId: string;
  model?: string;
}
```

`GET /api/chat/conversations` 等旧路径不变。新增：

| 方法和路径 | body | 成功 data |
| --- | --- | --- |
| `GET /api/chat/models` | 无 | `ChatModelList` |

未登录 HTTP 401，错误形与现网一致。成功 `ok(data)`。

### 1.5 前端

`ChatPage` 在发送行增加 `<select aria-label="选择对话模型">`。进入对话页拉一次 `GET /api/chat/models`。选中值存 `localStorage` 键 `bzr.chat.model`。若缓存 id 不在新列表中，回退到列表第一项。发送与重试都带当前 `model`。生成中与 `mockBlocked` 时禁用 select。`textModelMock && !feedbackMode` 仍整页停用输入，不必强求拉列表。375px 下 select 不得撑出横向滚动。不新增依赖、不引入 SVG 图标库。

### 1.6 缓存

`listModels` 允许进程内 TTL 60 秒缓存，key 为 endpoint+默认模型。测试必须可注入 fetch，且 `beforeEach` 后不得串到真实网络。禁止把缓存写进 SQLite 或 localStorage 以外的前端键。

## 2. Large-part plan

| ID | 所有权边界 | 依赖 | 独立验收 |
| --- | --- | --- | --- |
| `P8-LP1` 合同 | shared 类型/parser | 首先 | send/retry 可选 model；未知键仍拒绝 |
| `P8-LP2` adapter | `listModels` + `chat({model})` | LP1 | complete 不变；Mock 不联网；URL 不含 completions/models |
| `P8-LP3` 后端 | chat service/routes/tests | LP1/2 | 鉴权、列表降级、非法 model 400、chat() 收到所选 id |
| `P8-LP4` 前端 | ChatPage/api/css | LP3 | select、localStorage、send/retry 带 model |

固定顺序：`P8-01 -> P8-02 -> P8-03 -> P8-04`。禁止并行。

## 3. Leaf-task plan

### `P8-01` Shared 可选 model 合同

- **Parent/依赖**：`P8-LP1`；无上游。
- **背景/目标**：发送/重试增加可选 `model`，并导出列表类型。
- **精确允许修改**：
  - `src/packages/shared/src/types/index.ts`
  - `src/packages/shared/src/schemas/index.ts`
- **禁止范围**：禁止改 app、DB、测试、依赖；不加 Zod；不改旧 Phase 4/5 parser。
- **步骤**：1) 增加 `ChatModelOption`/`ChatModelList`，给 send/retry 加可选 `model`；2) key set 加入 `model`；3) 省略合法，非法/空白/超长/非法字符拒绝。
- **期望/边界**：`{content, clientRequestId}` 仍通过；带合法 `model` 通过；`model:""`/`null`/`gpt 5` 拒绝；未知字段拒绝。
- **验证**（`src/`）：`npm run lint --workspace packages/shared`
- **验收**：退出码 0；仅两允许文件有 diff。
- **输出格式**：修改文件；类型/parser；验证命令和退出码；不得提交。
- **回滚**：恢复这两文件到 `34094ef`。

### `P8-02` listModels 与 chat model 覆盖

- **Parent/依赖**：`P8-LP2`；依赖 `P8-01`。
- **精确允许修改**：
  - `src/apps/api/src/adapters/text-model/index.ts`
  - `src/apps/api/test/text-model-adapter.test.ts`
- **禁止范围**：禁止改 AI service、Phase 4/5 测试、config、`.env`、DB、web、依赖；禁止删弱现有 complete 测试；禁止 `complete()` 增加 model 参数。
- **步骤**：1) 导出 `resolveModelsUrl`；2) interface/Mock/Doubao 增加 `listModels()`；3) `chat()` 增加可选 `model`，写入 JSON `model`；4) 测试 URL 变换（含 `/v1/chat/completions` → `/v1/models`）、列表解析、默认 id 前置、失败不泄钥、Mock 不 fetch、`chat({model})` 覆盖、无 model 仍用构造器值、complete 仍 `json_object` 且 model 为构造器值。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/api
  npm run test --workspace apps/api -- test/text-model-adapter.test.ts
  ```
- **验收**：命令 0，测试实际执行 >0 且自然结束。
- **不得提交**。

### `P8-03` chat 列表 API 与发送校验

- **Parent/依赖**：`P8-LP3`；依赖 `P8-01`、`P8-02`。
- **精确允许修改**：
  - `src/apps/api/src/modules/chat/service.ts`
  - `src/apps/api/src/modules/chat/routes.ts`
  - `src/apps/api/test/chat-service.test.ts`
  - `src/apps/api/test/chat-routes.test.ts`
- **禁止范围**：禁止改 auth/shared/adapter/db/export、学生/记录/提醒/语音/AI 确认、`.env`、依赖、`server.ts`（除非必须注册新路径；本 leaf 只在已注册的 `chatRoutes` 内加 GET）。禁止 chat import 学生/语音模块。
- **步骤**：1) `ChatAdapter` 增加 `listModels`；2) `listModels()` / `sendMessage` / `retryMessage` 接可选 model 并传入 `chat`；3) `GET /api/chat/models` + `requireAuth`；4) 路由注入类型同步；5) 测试：未登录 401；Mock 列表 `[{id:"mock"}]`；注入列表后 send 把该 id 传给 chat；未知 model 400 `模型不可用。`；省略 model 用默认；list 失败仍 200 且仅默认项；旧发送合同无 model 仍 201。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/api
  npm run test --workspace apps/api -- test/chat-service.test.ts test/chat-routes.test.ts test/text-model-adapter.test.ts
  npm run test --workspace apps/api -- test/ai-confirmation.test.ts test/ai-confirmation-routes.test.ts test/phase5-record-query.test.ts
  ```
- **验收**：命令 0，chat 测试实际执行 >0，自然结束。Phase 4/5 回归不变。
- **不得提交**。

### `P8-04` 对话页模型选择器

- **Parent/依赖**：`P8-LP4`；依赖 `P8-03`。
- **精确允许修改**：
  - `src/apps/web/src/lib/api.ts`
  - `src/apps/web/src/features/chat/ChatPage.tsx`
  - `src/apps/web/src/features/chat/ChatPage.css`
- **禁止范围**：禁止改 AppShell、主页语音、QueryPanel、学生页、preferences 的 Phase 4/5 语义、后端/shared、依赖。
- **步骤**：1) `getChatModels`；`sendChatMessage`/`retryChatMessage` 入参增加可选 `model`；2) ChatPage 拉列表、select、localStorage `bzr.chat.model`、send/retry 带 id；3) CSS 使 375px 不横向滚动；4) 生成中与 mockBlocked 禁用。
- **验证**（`src/`）：
  ```powershell
  npm run lint --workspace apps/web
  npm run build --workspace apps/web
  ```
- **验收**：退出码 0；仅三允许文件有 diff。
- **不得提交**。

## 4. 实施者强制规则

- 严格按当前 leaf 的允许文件修改，不得提前改下一 leaf。
- 不得 `git commit` / `git push`。
- 不得使用 `--test-force-exit`、`process.exit()`、`unref()` 掩盖泄漏。
- 不得修改 `.env` 或打印 `TEXT_MODEL_API_KEY`。
- 验证必须自然结束。报告：修改文件、验证退出码、风险、未覆盖项。

## 5. 明确禁止事项

- 禁止让 `complete()` 失去 `json_object` 或随 UI 换模型。
- 禁止前端直连 `TEXT_MODEL_ENDPOINT`。
- 禁止对话写入学生档案或读取学生表。
- 禁止新增依赖。
- 禁止夹带语音输入。
- 禁止未审核即提交。
