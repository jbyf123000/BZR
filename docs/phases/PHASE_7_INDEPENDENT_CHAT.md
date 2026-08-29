# Phase 7：独立文本对话

## 1. 背景

Phase 1–6 交付的是班主任记忆助手：语音/文字记录、确认写入、近况查询、谈话卡、家校草稿、备份恢复。文本模型 adapter 已能调用豆包 OpenAI 兼容 `chat/completions`，但合同是单轮 `systemPrompt + userMessage` 且强制 `json_object`。

老师另外需要不绑档案的自由对话。该能力与学生数据管道正交，不替换 Phase 4/5，也不等待 Phase 6 真实试用结束。

产品需求见仓库根目录 `REQUIREMENTS_CHAT.md`。

## 2. Goal

登录后可从主导航进入「对话」，用后台 `TEXT_MODEL_*` 进行多轮纯文本聊天。会话持久化。请求与响应均不接触学生、记录、提醒、语音会话。现有确认/查询/生成行为不变。

## 3. 完成定义

- 底栏与侧栏增加「对话」，路由 `/chat`。
- 会话 CRUD + 多轮消息 + 发送/停止。
- 有凭据时走 Doubao Chat Completions；测试进程与无凭据走 Mock。
- 流式输出，或明确的一次性完整返回 + 生成中状态。
- 前端不持有模型密钥，不直连第三方。
- 服务端构造的模型 messages 可被测试证明不含学生/档案字段。
- Phase 4/5 原 `complete()` 路径与测试保持可用。
- 无新增 npm 依赖。

## 4. 前置条件

- Phase 1 登录、AppShell、SQLite 可用。
- `src/apps/api/src/adapters/text-model` 已存在；本阶段只**增加**多轮文本方法，不改坏 JSON 任务。
- 不要求真实豆包凭据即可用 Mock 验收；真实模型验收单列。

不要求：Phase 6 试用完成、iPhone 连续录音、真实 ASR。

## 5. 范围内

### 5.1 导航与页面

- `AppPage` 增加 `chat`。
- `AppShell` 导航「对话」。
- `pageFromPath` / `pathFromPage` 支持 `/chat`。
- 对话页：会话列表、消息区、输入区；375px 可用。

### 5.2 文本模型 adapter

- 新增与 `complete()` 并列的多轮方法（例如 `chat`），入参为 `messages[]`、可选 `temperature`、`maxTokens`、`signal`。
- Doubao 实现：`resolveChatCompletionsUrl` 复用；**禁止** `response_format: json_object`。
- 支持 `AbortSignal` 以便停止。
- Mock 实现：根据最后一条 user 内容返回稳定短句，不访问数据库。
- `createTextModelAdapter()` 工厂同时服务旧任务与新对话。

### 5.3 API

- 鉴权：`requireAuth`。
- 会话：创建、列表、详情（含消息）、删除。
- 发送：对指定会话追加 user 消息并生成 assistant 消息。
- 停止：中止进行中的生成。
- 错误码稳定，细节可诊断但无密钥、无完整正文。

流式优先 SSE（或与现有 WS 基础设施等价的后端推送）。若首个 TASK 为降低风险采用非流式完整返回，必须在 TASK 写明，且 UI 仍有生成中与可停止（停止=忽略结果、不写半截）。后续 TASK 再补真流式。

### 5.4 数据

允许新增仅用于对话的表，例如：

- `chat_conversations`：id、title、created_at、updated_at
- `chat_messages`：id、conversation_id、role、content、status、created_at

禁止改动 `classes` / `students` / `records` / `record_students` / `reminders` / `voice_sessions` / `ai_logs` 的现有列语义。`ai_logs` 若记录对话，只准任务类型 + 条数 + 错误码，不准完整正文。

JSON 导出的显式表清单若存在，应加入对话表（或文档化排除原因）。全库备份无需额外拷贝逻辑。

### 5.5 前端行为

- 自研 UI，不新增聊天库。
- mock 且未开试用反馈：停用输入，文案与现有「模拟服务停用」一致。
- 反馈模式：可用，标明模拟。
- 不把对话结果导进确认卡片或 QueryPanel。

## 6. 范围外

- 图片、文档、联网搜索、语音、工具调用。
- 第三方聊天线框、iframe、assistant-ui / Deep Chat / CopilotKit。
- 学生上下文、RAG、档案一键写入。
- 改鉴权模型、多用户、支付、部署拓扑。
- 为对话引入 Markdown 渲染库或 Tailwind/MUI。
- 修改 `.env` 真实值；`.env.example` 仅当必须增加非密钥说明时才改，不得写入凭据。

## 7. 可能涉及的文件

- `src/apps/web/src/components/AppShell.tsx` 及样式
- `src/apps/web/src/app/index.tsx`
- `src/apps/web/src/features/chat/**`（新建）
- `src/apps/web/src/lib/api.ts`
- `src/apps/api/src/adapters/text-model/index.ts` 及测试
- `src/apps/api/src/modules/chat/**`（新建）
- `src/apps/api/src/db/schema.ts`、`migrate.ts`
- `src/apps/api/src/modules/export/**`（仅表清单）
- `src/packages/shared/src/types/index.ts`、`schemas/index.ts`
- `src/apps/api/test/**` 对话相关测试
- `docs/phases/README.md`（索引，已在文档分支更新）

实现 TASK 必须从以上集合再收窄。

## 8. 禁止修改

- 不修改真实 `.env`。
- 不改 Phase 4/5 的 prompt、JSON schema、引用校验、确认写入。
- 不让 `DoubaoTextModelAdapter.complete` 去掉 `json_object`。
- 不把学生或记录 service 导入 chat 模块。
- 不新增 npm 依赖。
- 不在日志、测试、截图中写真实学生信息或密钥。
- 不扩大到附件与搜索。

## 9. 实现步骤

1. shared：会话/消息类型、Zod、错误码。
2. SQLite 对话表 + migration（可重复执行、不碰旧表数据）。
3. adapter `chat()` + Mock；单测：URL、无 json_object、可 abort。
4. chat service/routes：鉴权、CRUD、生成、截断、超时。
5. 集成测试：多轮上下文、隔离（spy adapter 输入）、401、删除、失败不写假成功。
6. 前端对话页与导航。
7. mock 停用 / 反馈模式。
8. 导出表清单（若改动）。
9. 回归 Phase 4/5 相关测试。

## 10. 期望行为

- 首次进入自动空会话或展示「新对话」。
- 发送后用户消息立即可见，随后助手流式或完整出现。
- 同一会话第 2 轮能引用第 1 轮用户原话中的具体信息（用固定 Mock 脚本可测）。
- 标题默认来自首条用户消息截断。
- 删除会话，列表不再出现，详情 404。
- 生成失败时用户消息仍在，助手为失败态。

## 11. 边界情况

- 空输入、纯空白、超长输入（shared 上限）。
- 连续点击发送。
- 生成中离开页面或删除该会话。
- 上下文超出窗口。
- 模型返回空、非文本、HTTP 4xx/5xx、超时。
- 无凭据 / 测试进程不得打真实网络（与现 adapter 工厂一致）。
- 会话不存在或非当前用户（单用户下仍 404，不泄漏）。

## 12. 测试与验证

自动化至少覆盖：

- `chat()` 请求 body 无 `json_object`，`complete()` 仍有。
- 多轮 messages 顺序与截断。
- Mock 不读 DB。
- 未登录 401。
- 创建-发送两轮-读回-删除。
- adapter 入参快照不含 `student` / `record` 等档案字段。
- abort/停止不把后续迟到响应写成新消息。
- 现有 `ai-confirmation` 与 Phase 5 测试仍通过。

验证命令（在 `src/`）：

```powershell
npm run build
npm run lint
npm run test --workspaces
```

人工：桌面与 375px 进入对话、三轮聊天、刷新恢复、删除、mock 停用文案。真豆包有凭据时再测一轮流式；无凭据不阻塞阶段代码完成，但不得把 Mock 冒充真实验收。

## 13. 验收标准

- 满足 `REQUIREMENTS_CHAT.md` 第 11 节。
- build / lint / workspaces 测试退出码 0，且对话相关测试实际执行条数 > 0。
- diff 不含 `.env`、数据库文件、真实密钥、真实学生正文。
- 审核结论 `PASS` 或 `PASS_WITH_NOTES` 后方可合并实现。

## 14. 阶段交付物

- 对话页与导航。
- chat 模块、表、adapter 多轮方法。
- 自动化测试。
- 本文件与 `REQUIREMENTS_CHAT.md`（需求冻结）。

## 15. 回滚

以本阶段实现开始前的 Git 提交为回滚点。代码回滚后，新增对话表可保留空表或随 downward 说明丢弃；禁止为了回滚对话而删除学生/记录数据。关闭导航入口即可让功能对老师不可见。

## 16. 明确禁止事项

- 禁止前端直连模型。
- 禁止对话写入学生档案。
- 禁止用档案数据当聊天上下文。
- 禁止为了聊天改坏 JSON 任务 adapter。
- 禁止夹带图片、文档、联网搜索。
- 禁止新增依赖或嵌入第三方聊天产品。
