# TASK: Phase 4 第一轮 - Mock AI 整理与人工确认写入

## 角色与范围

你现在是实现者。只实现本任务定义的第一轮 Phase 4 闭环；不要重新规划、审核、提交、暂存代码，也不要调用其他 agent。实现完成后必须交给独立审核者，审核依据为本 `TASK.md` 与实际 `git diff`；未获得 `PASS` 或 `PASS_WITH_NOTES` 不得提交。

本轮目标是一个可用但刻意收窄的产品闭环：已完成的语音会话产生 final transcript 后，后端使用现有的固定 Mock 文本适配器生成并严格校验草稿，老师在确认卡片中选择学生和编辑字段，显式保存后才写入 `records`。不接入真实文本模型，不开始 Phase 5，也不把 Mock 自动化通过表述为真实 AI 或真实 ASR 验收完成。

## 背景与前置状态

- `96b0eb4` 是当前 Phase 3 自动化基线。本轮已确认 API `157/157` 自然退出，`build`、`lint`、全工作区测试和密钥扫描均通过。
- Phase 3 的真实火山服务验收，以及 iPhone Safari/PWA 真机验收，均未完成。本任务只能使用固定 Mock transcript 和已有 Mock ASR/上传路径作为输入；不得修改 Phase 3 行为、凭据或配置以掩盖该风险。
- 当前代码已有 `ConfirmationDraft` 类型、`POST /api/ai/prepare-confirmation` 占位路由、`MockTextModelAdapter`、`records.raw_transcript`、`records.normalized_text` 与 `records.ai_structured_json`。首页目前仅将 final transcript 显示为临时气泡，尚未提供确认写入流程。
- `packages/shared` 当前没有 Zod 依赖。不得新增依赖；本轮使用严格的、无依赖运行时解析函数实现 Schema 校验。

## 精确目标

1. 固化一个服务端边界：Mock 文本输出仅经 JSON 解析、严格 Schema 校验、一次受控修复重试和业务校验后，才能成为 `ConfirmationDraft`。模型输出绝不能直接成为数据库输入。
2. 对当前班级的学生姓名和别名做服务端精确匹配。唯一候选可以预选；多个候选、无候选、模型要求澄清或模型失败时，老师必须手动选择一名现有学生后才能保存。
3. 在首页把来自流式 final、Phase 2 降级上传成功和待上传重试成功的 final transcript 送入确认卡片。卡片支持编辑、查看原始转写、保存和取消；取消、准备失败和保存失败均不得静默写入 records。
4. 为语音确认写入增加服务端幂等性。对同一 `voiceSessionId` 的重复保存，无论前端重复点击还是响应丢失后的重试，都只能得到同一条记录。
5. 以固定虚构 transcript 覆盖后端服务、生产路由和 records 的完整自动化闭环；全部测试必须自然退出。

## 首轮产品边界

### 本轮完整支持

- 仅支持既有 `AiIntent` 中的 `create_record` 与 `clarify`。Phase 文档所称的 `needs_clarification` 在现有合同中表示为 `intent: "clarify"` 加 `needsClarification: true`；不得新增第二个语义重复的 intent。
- 仅创建一条记录并关联一名主学生。多人事件、补充上一条记录、查询、谈话卡片、家校沟通、自动提醒和批处理均不在本轮范围。
- 确认卡片可编辑：学生、类型、发生时间、标题、摘要、详情、涉及人员、教师行动和跟进。模型只需要生成已有 `RecordDraft` 字段；涉及人员保留为老师手动填写，不在本轮要求模型提取。
- 模型无法可靠给出时间时必须返回 `null`，前端必须要求老师选择发生时间；不得用客户端或服务端当前时间静默补齐。
- 正常保存时写入原始 final transcript、经校验的 normalized text、最小 AI 结构化元数据和老师最终编辑值。partial transcript 永不写入 records。

### 本轮明确不做

- 不接入豆包或任何真实文本模型，不读取、验证或新增 `TEXT_MODEL_*` 配置，不修改真实 `.env`、`.env.example` 或 config。
- 不修改真实火山 ASR、PCM、WebSocket 协议、录音资源管理、降级策略或 Phase 3 测试。
- 不处理文字输入面板的临时文本；它继续保持当前仅显示临时气泡的行为。确认闭环只接收已完成的语音会话 final transcript。
- 不创建学生、不自动确定歧义学生、不支持多学生选择、不创建 reminders、不持久化未保存确认卡、不新增 AI 日志。
- 不实现 Phase 5 的任何 query/generation 页面或 API，不做心理/医学诊断、人格定性、处分建议或自动发送消息。

## 开始前的工作区保护

先记录根目录的 `git status --short` 与 `git diff --name-only`。当前下列路径均为预存工作区内容，不属于本任务，不得删除、恢复、格式化、暂存、提交或修改：

- `.gitignore`
- `docs/PROJECT_STATUS.md`
- `src/apps/api/src/config/index.ts`
- `src/apps/web/vite.config.ts`
- `AGENTS.md`
- `docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md`
- `nul`
- `src/apps/api/test/gateway-message-validate.test.ts`

根目录 `TASK.md` 是本规划阶段唯一允许覆盖的文件。实施阶段开始后，除本任务明确允许的代码和测试文件外，不得触碰任何其他已有改动。不得使用 `git reset`、`git checkout`、清理未跟踪文件或强制退出测试进程。

## 精确允许修改的文件

只能修改或新增下列路径中的最小必要行。若认为需要其他路径，停止并报告阻塞原因，不要自行扩展范围。

### Shared 合同与数据库兼容迁移

- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `src/apps/api/src/db/schema.ts`
- `src/apps/api/src/db/index.ts`

### 后端 AI、记录与 Mock 适配器

- `src/apps/api/src/adapters/text-model/index.ts`
- `src/apps/api/src/modules/ai/service.ts`
- `src/apps/api/src/modules/ai/routes.ts`
- `src/apps/api/src/modules/records/service.ts`
- `src/apps/api/src/modules/records/routes.ts`

### 前端确认闭环

- `src/apps/web/src/lib/api.ts`
- `src/apps/web/src/features/voice/HomePage.tsx`
- `src/apps/web/src/features/voice/HomePage.css`
- `src/apps/web/src/features/voice/useVoiceStream.ts`
- `src/apps/web/src/features/voice/useVoiceRecorder.ts`
- `src/apps/web/src/features/voice/upload.ts`
- `src/apps/web/src/features/voice/UploadQueue.tsx`
- `src/apps/web/src/features/confirmation/ConfirmationCard.tsx`（新增）
- `src/apps/web/src/features/confirmation/ConfirmationCard.css`（新增）

### 自动化测试

- `src/apps/api/test/ai-confirmation.test.ts`（新增）
- `src/apps/api/test/ai-confirmation-routes.test.ts`（新增）
- `src/apps/api/test/records.test.ts`

## 唯一允许的 Schema 与 API 变化

### 数据库

只允许做以下向后兼容、不可破坏的迁移：

1. 在 `records` 表增加可空的 `voice_session_id TEXT` 列。
2. 建立部分唯一索引，只约束非空 `voice_session_id`，从而保证一个已完成语音会话最多创建一条 records 行。
3. 新库的 `CREATE TABLE` 必须直接包含该列；已有数据库启动时先检测 `PRAGMA table_info(records)`，缺列时才执行一次 `ALTER TABLE ... ADD COLUMN`，再创建索引。
4. 不能删除、重建、复制或清空表；不能回填或重写既有 records。已有记录的 `voice_session_id` 保持 `NULL`。

不要把该索引写在会早于兼容 `ALTER TABLE` 执行的位置。迁移函数必须可重复运行。共享 `StudentRecord` 可增加只读的 `voiceSessionId: string | null`，但不改变任何已有字段含义。

### `POST /api/ai/prepare-confirmation`

保留现有 `{ finalTranscript, classId }` 调用形式以兼容未接入的调用方，同时新增推荐输入 `{ voiceSessionId, classId }`：

- `classId` 始终必填，必须对应存在的班级。
- 若传入 `voiceSessionId`，服务端必须读取该会话，要求状态为 `completed` 且有非空 final transcript；服务端使用该持久化文本，而不是信任客户端副本。若也传 `finalTranscript`，二者必须完全一致，否则返回稳定安全错误。
- 没有 `voiceSessionId` 的旧形式仍可只生成草稿，不可绕过后续语音记录保存校验。
- 成功响应继续使用 `ok(draft)`，其中 `draft` 是共享 `ConfirmationDraft`。不得把模型原始文本、prompt、第三方错误或完整班级档案回传。

### `POST /api/records`

保留现有手动记录请求和响应字段。仅为 `source: "voice"` 明确增加以下约束：

- `voiceSessionId` 和 `rawTranscript` 必填。
- `voiceSessionId` 必须存在、状态为 `completed`、具有非空 final transcript，且该服务端 transcript 必须与 `rawTranscript` 完全一致。
- `studentIds` 必须是无重复的非空数组，所有学生必须存在；`type`、发生时间、标题和摘要继续经服务端校验。
- 相同 `voiceSessionId` 第一次保存返回 `201`；重复保存返回同一 record，状态为 `200`，不重复插入 record、关联或 reminder。不同 payload 不得覆盖首次老师确认内容。
- 手动记录（默认 `source: "manual"`）保持现有行为；提供 `voiceSessionId` 却不是 `source: "voice"` 时返回验证错误。

可新增且只能新增稳定、安全的错误码：`CLASS_NOT_FOUND`、`VOICE_SESSION_NOT_FOUND`、`VOICE_SESSION_NOT_COMPLETED`、`VOICE_TRANSCRIPT_MISMATCH`、`AI_INVALID_JSON`、`AI_SCHEMA_VALIDATION_FAILED`、`AI_PREPARE_FAILED`。客户端消息必须是安全中文，不得包含模型原文或凭据。

## 分阶段实施计划

每完成一个阶段先运行其门槛命令，确认测试自然结束后才继续。所有测试数据使用虚构班级、学生和固定 Mock transcript，例如“测试学生甲今天课堂上主动完成了任务”。

### 阶段 0：建立可验证的合同和兼容迁移

1. 在 shared 中保留现有 `ConfirmationDraft`、`RecordDraft`、`StudentCandidate` 的既有字段与 intent 含义；补充本轮所需的 `voiceSessionId` 只读类型与严格运行时解析辅助函数。
2. 运行时解析必须拒绝非对象、缺少必填字段、未知字段、非有限 confidence、未知记录类型、非法日期字符串、错误的 nullability 和无效数组元素。不得用 `as ConfirmationDraft` 或宽泛 `Record<string, unknown>` 代替校验。
3. 在 DB 初始化中实施上文所述的可重入 records 迁移。确保新内存库、旧结构临时库和重复初始化都成功。
4. 在 records service 中把 `voice_session_id` 映射为 `StudentRecord.voiceSessionId`，并在同一事务边界内实现“先查已有、插入、唯一约束兜底后回读”的幂等语义。只把并发产生的同一 `voiceSessionId` 冲突转换为已有记录；其他数据库异常必须继续抛出。

阶段门槛：`npm --workspace apps/api test` 自然退出，且 records 既有测试与新增迁移/幂等测试均通过。

### 阶段 1：Mock 文本整理、严格校验和候选解析

1. 保持文本模型仅经 `TextModelAdapter` 调用。`MockTextModelAdapter` 必须返回可预测、固定且安全的 JSON，用于本地闭环；不得依据环境变量切换真实网络请求。
2. 在 AI service 中实现异步 `prepareConfirmation` 流程：
   - 从服务端 final transcript 或兼容输入获得文本，限制合理长度；读取当前班级实际学生的姓名和别名。
   - prompt 仅包含该 transcript、当前时间/时区（如确有需要）以及当前班级的姓名和别名；不发送 notes、历史 records、学号或其他班级数据。
   - 模型内部输出只允许 `create_record` 或 `clarify`、normalized text 和既有记录草稿字段。学生 ID 和候选不得信任模型生成。
   - 首次 JSON 解析或 Schema 校验失败时，使用修复 prompt 最多重试一次；第二次失败返回安全的稳定错误。adapter 抛错也只返回 `AI_PREPARE_FAILED`。
   - 不记录完整 transcript、完整 prompt、模型原文或第三方错误。
3. 服务端根据 final transcript 对当前班学生做精确姓名匹配和精确别名匹配，去重后生成候选。候选中的 ID、姓名和 reason 必须来自数据库；唯一候选才可预选。多候选、零候选或模型 `clarify` 均强制 `intent: "clarify"` 与 `needsClarification: true`。
4. 把通过校验的结构化字段映射为 public `ConfirmationDraft`。本轮 `reminderDrafts` 必须为空；不得暗中创建 reminder 或自动写 records。
5. AI route 必须 await service、返回上述安全错误，并在任何准备失败前后都不调用 records service。

阶段门槛：`npm --workspace apps/api test` 自然退出；新增 AI 单元测试证明一次修复重试、第二次失败、未知字段拒绝、姓名/别名唯一候选、同名/多候选、无候选和无写入路径。

### 阶段 2：人工确认保存的服务端边界

1. records route/service 必须对 `source: "voice"` 应用本任务的精确 API 约束。不要用客户端传来的 `confirmedByTeacher`、模型 candidates 或未校验 `aiStructuredJson` 决定写入。
2. 保存时仅持久化：老师最终编辑字段、原始 final transcript、校验后的 normalized text、最小结构化元数据（至少 intent/confidence）和 `voice_session_id`。不要存模型原始 JSON、prompt 或学生列表。
3. 确认写入事务必须同时插入 record、`record_students` 和本轮实际允许的关联；本轮不创建 reminder。保存失败不得留下半成品记录。
4. 不要修改 `RecordForm`、学生 CRUD、鉴权或路由注册。既有手动记录仍正常创建，且不要求 voice session。

阶段门槛：`npm --workspace apps/api test` 自然退出；重复相同语音保存只存在一条 records 行，voice transcript 不匹配和不存在学生均被安全拒绝。

### 阶段 3：首页确认卡片与现有语音入口接线

1. 新增 `ConfirmationCard`，沿用现有 modal、表单和颜色风格，使用小于等于 8px 圆角。它必须是受控表单，显示：学生选择、类型、发生时间、标题、摘要、详情、涉及人员、教师行动、跟进和可展开的原始转写。
2. 发生时间、标题、摘要和一名学生为保存前置条件。唯一候选仅作为预选，老师始终可改选；多候选、无候选、AI 澄清和 AI 失败时不预选学生。卡片只允许选择当前班级已存在的一名学生，不提供“新建学生”。
3. `HomePage` 在加载班级后：单班自动选中；多班要求老师明确选择；无班级时展示可理解提示并保留已完成 voice session，不调用 AI 或 records。选定班级后仅加载该班学生。确认卡片打开或保存中不得切换班级。
4. `useVoiceStream` 的 final 回调只额外携带已收到的服务端 `sessionId`，不改 WS 消息合同。`upload.ts`、`useVoiceRecorder` 和 `UploadQueue` 的成功回调只额外传递现有上传响应中的 voice session ID。`HomePage` 将三条来源统一进入同一个确认准备函数：
   - 流式 `final_transcript`；
   - 流式失败后的 Phase 2 上传完成；
   - 待上传队列重试成功。
5. 收到 final 后先显示“正在准备确认”，而不是直接新增临时气泡或 records。准备成功后显示卡片；准备失败时保留原始转写并打开同一张手动确认卡，展示安全错误，不清空用户可编辑内容。
6. 只有卡片的保存按钮调用既有 `api.createRecord`，并携带 `source: "voice"`、`voiceSessionId`、未经编辑的 raw transcript、校验后的 normalized text 和最小 AI 元数据。保存期间禁用重复提交；成功后关闭卡片并追加一条当前页面临时成功气泡；失败时保持卡片、用户编辑和原始转写不变，允许重试。
7. 取消仅关闭卡片和清除当前前端草稿，不调用保存，不创建 record，也不改变 voice session。页面卸载不得自动提交。文字输入面板维持现状。

阶段门槛：`npm run build` 与 `npm run lint` 通过。使用固定 Mock transcript 的手工检查必须确认唯一候选可编辑保存、歧义需选择、取消无写入、AI 失败可手动填写、重复点保存只产生一条记录。

### 阶段 4：生产路由集成测试与最终范围检查

1. `ai-confirmation-routes.test.ts` 必须以真实 Fastify、`@fastify/cookie`、生产 `requireAuth`、`aiRoutes` 与 `recordRoutes` 运行 `app.inject`。不要复制 handler 校验逻辑，也不要新增测试路由。
2. 使用内存数据库和虚构 completed voice session，覆盖：
   - `prepare-confirmation` 只生成草稿、不写 records；老师提交确认后 records 与学生时间线可读，且保存 raw/normalized/confirmed 字段。
   - 唯一候选、别名候选、同名或多候选、无候选；歧义在前端合同中必须选学生后才会提交。
   - cancel/AI 失败路径没有 POST records 时零写入；保存失败的请求不产生半成品。
   - 同一 `voiceSessionId` 两次确认保存只返回同一 record；不存在会话、未完成会话、raw transcript 不匹配和不存在学生均返回稳定安全错误。
3. 每个测试在 `finally` 或 hook 中恢复环境变量、关闭 Fastify、关闭/重置内存数据库和删除自己创建的临时目录。不得使用 `process.exit()`、`--test-force-exit`、`unref()`、强制终止连接或未等待的 sleep。
4. 最后比较开始前的 `git status --short` 与 `git diff --name-only`。确认本轮路径只在允许列表中；预存保护路径保持未修改、未暂存、未删除。

## 期望行为

- 一段 Mock 或已完成语音 final transcript 先进入确认流程，绝不直接创建 records。
- 老师在卡片中看到原始转写和可编辑草稿；保存内容以老师最终填写为准。
- 学生姓名精确匹配或别名精确匹配时可预选；任何歧义或未知学生都要求显式选择现有学生。
- 模型 JSON 无效、模型失败、AI 路由失败或保存失败时，原始转写和卡片编辑内容不丢失；失败不会伪造 AI 结果，不会产生半成品记录。
- 取消确认只保留既有 voice session，不创建 record。重复保存只返回第一次确认的同一 record。
- UI、API 响应、日志和测试输出中不包含真实学生信息、真实凭据、Cookie、完整音频、完整 prompt 或模型原始错误。

## 必须覆盖的边界情况

- `voiceSessionId` 不存在、未完成、completed 但 final transcript 为空、客户端 raw transcript 不一致。
- 班级不存在、班级为空、一个班级、多个班级未选择、确认卡打开后试图切换班级。
- 姓名精确命中、别名命中、同名/同句多学生命中、无命中、模型声称不存在的学生。
- 模型返回非 JSON、截断 JSON、未知字段、未知 intent/type、非法日期、空标题/摘要、非有限 confidence；只允许一次修复重试。
- AI 准备失败、保存失败、重复点击保存、响应丢失后重试、唯一索引竞争；首次确认内容不得被第二次 payload 覆盖。
- 取消卡片、组件卸载、上传队列重试完成和流式 final 回调到达时，不得绕过人工保存。
- 既有手动记录、学生编辑、记录编辑和 Phase 2/3 上传仍保持原有合同。

## 明确禁止事项

- 不修改 `.env`、任何 package.json、lockfile、Vite 配置、根 AGENTS、Phase 文档、项目状态文档、`.gitignore`、`nul`、现有未跟踪 gateway 测试或任何保护路径。
- 不新增 npm 依赖、测试框架、浏览器自动化、feature flag、环境变量、真实模型 SDK、真实网络调用或第三方密钥读取。
- 不修改认证语义、Cookie 名称、WebSocket 路径/消息合同、ASR adapter、语音网关、学生/班级 CRUD 或 Phase 5 API。
- 不改变已有 records 字段的语义，不删除数据，不重建表，不写迁移脚本以外的数据库文件，不手动修改开发数据库。
- 不让模型创建学生、自动确定歧义学生、自动保存 records、自动创建 reminders，或把 partial/空/伪造 final transcript 写入 records。
- 不吞掉数据库、模型或网络错误；只把预期错误转换为明确稳定的安全错误。不得记录完整 transcript、prompt、模型原文、Cookie、密钥或真实学生数据。
- 不做无关重构、全文件格式化、变量改名扫尾或注释重写。

## 验证命令

在 `src/` 目录逐条执行。不要串联命令来掩盖失败，也不要加任何强制退出参数。

```powershell
npm --workspace apps/api test
npm run build
npm run lint
npm run test --workspaces
npm --workspace apps/api run scan:secrets
```

在仓库根目录额外执行：

```powershell
git diff --check
git status --short
git diff --name-only
```

手工 UI 验收可在 Mock 模式下运行 `npm run dev`，仅使用虚构班级、学生和固定 transcript。真实火山及 iPhone Safari/PWA 不在本轮验证范围，必须在报告中明确列为未完成风险，不能标记为通过。

## 验收标准

- 本轮 diff 只修改允许路径；所有列出的预存保护路径保持原样、未暂存、未删除。
- 共享运行时校验拒绝不可信模型 JSON；从模型输出到 `ConfirmationDraft` 再到 records 没有未校验直通路径，修复重试严格最多一次。
- Mock 文本 adapter 不发起真实网络请求；服务端给模型的上下文只包含当前 transcript 和当前班级姓名/别名。
- 唯一学生候选只预选不自动保存；歧义、未知、AI 澄清和 AI 失败均须老师手动选择一名已有学生，且保存按钮此前不可用。
- 卡片的保存、取消和失败恢复符合本任务期望；partial transcript 从未进入 records。
- `records.voice_session_id` 迁移兼容新库和旧表，重复保存同一 `voiceSessionId` 只保留一条记录，且首次确认内容不可被后续请求覆盖。
- API 路由集成测试真实通过 production auth、AI 和 records handler；所有测试自然退出。
- 五条工作区验证命令及 `git diff --check` 均成功。报告必须给出每条命令退出码、API 测试自然退出情况、未执行的真实 ASR/真机验收及原因。

## 回滚说明

若任一门槛失败，停止在允许范围内修复，不要通过强制退出、修改测试脚本、删除未跟踪文件或回滚预存工作区内容掩盖问题。

审核后如需功能回退，只以新的受审查提交回退本任务的前端、AI 和 records 行为；保留 Phase 2/3 录音、voice sessions 和已确认 records。`records.voice_session_id` 是只增不删的兼容列，功能回退时允许保留列和索引，禁止为回退重建表或删除历史数据。未保存确认卡不自动写入；其对应原始 transcript 仍遵循既有 voice session 保留行为。

## 实现后必须报告

1. 修改文件及每个文件的必要性；新增 Schema/API 语义和兼容性说明。
2. 各阶段完成情况、固定 Mock transcript 覆盖，以及服务端/前端行为说明。
3. 每条验证命令的退出码、API 测试自然退出证据和未执行验证的原因。
4. 与开始时相比的 `git status --short`，确认保护路径未修改、未暂存、未删除。
5. 未完成风险：真实文本模型质量、真实火山 ASR、iPhone Safari/PWA、跨刷新未保存确认卡恢复均不在本轮验收内。
