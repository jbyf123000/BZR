# TASK：完整实现近况查询与 AI 生成系统（本地单人使用，无隐私审查）

## 1. 背景

当前 Phase 5 已有近况查询、谈话前卡片、家校沟通草稿的 API、页面、Mock 模型和部分测试，但真实文本模型的结构化输出经常被拒绝，且现有引用校验只能证明引用元数据存在，不能证明生成文字由记录支持。

本任务完成本机单人使用的查询与生成闭环。任务的重点是：让真实模型与 Mock 使用同一严格协议、让事实性文字能追溯到可验证的原始片段、让截断和错误对用户可见。实施代理只能按本任务执行，不提交代码；每个叶子完成后必须报告并等待独立审核。

## 2. 目标

1. 查询指定学生在指定时间范围内的近况。
2. 返回结构稳定、可阅读的近期事实、可能相关线索和待确认事项。
3. 基于用户明确选中的记录生成谈话前卡片。
4. 基于一条明确选中的记录生成可编辑、可复制、不可自动发送的家校沟通草稿。
5. 让真实文本模型与 Mock 模型使用同一份任务输出协议、字段规则和示例。
6. 让模型格式、引用、超时和请求失败呈现可理解、可重试的错误类别。
7. 让所有生成路径保持只读：不写回事实记录、不创建提醒、不发送任何外部消息。

## 3. 明确的本地使用假设

- 本项目仅由用户本人在本机使用。
- 本任务不实现近况结果的隐私过滤、隐私扫描或跨学生姓名拦截。
- 不替换同班学生姓名、别名或共同事件参与人；保留所选记录中的原始内容。
- 不因其他学生姓名、别名或共同事件内容返回 `AI_PRIVACY_VIOLATION`。
- 不新增隐私开关、隐私配置层、兼容模式或保留旧隐私分支。

以下仍属于功能正确性，必须保留：请求与时间范围校验、记录归属/确认/删除/范围校验、引用元数据一致性、模型 JSON 结构校验、禁止自动写回事实和自动发送。

## 4. 允许修改范围

只允许修改以下文件或目录；叶子任务可在此上限内再缩小，不能扩大。

- `TASK.md`
- `src/apps/api/src/modules/ai/**`
- `src/apps/api/src/adapters/text-model/**`
- `src/apps/api/test/phase5-ai-*.test.ts`
- `src/apps/api/test/text-model-adapter.test.ts`
- `src/apps/api/test/ai-confirmation.test.ts`，仅当 `TextModelAdapter` 的共享合同变化确实导致确认流程需要调整或补测时
- `src/apps/web/src/features/query/**`
- `src/apps/web/src/lib/api.ts`，仅限查询/生成的错误和数据合同
- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `docs/phases/PHASE_5_QUERY_GENERATION.md`，这是唯一允许的 Phase 5 文档路径；不得创建或修改 `docs/PHASE_5_QUERY_GENERATION.md`
- `docs/PROJECT_STATUS.md`

绝对不得修改语音采集、ASR、数据库迁移或表结构、备份恢复、认证、部署、提醒模块、无关后台 UI、`.env`、package scripts 或依赖清单。

## 5. 禁止事项与硬约束

- 不新增 npm 依赖，不修改 package script。
- 不修改数据库结构、迁移或既有记录数据。
- 不修改既有 public API 路由名称和 HTTP 方法：必须保留 `POST /api/ai/query-student`、`POST /api/ai/generate-talk-card`、`POST /api/ai/generate-parent-message`。`prepare-confirmation` 默认不在本任务改动内。
- 不新增 public API 路由，不做 URL、HTTP 方法或认证行为迁移；本任务的响应 DTO 收紧属于既定产品合同替换，不保留旧 DTO 兼容层。
- 不把生成文本自动保存为 `records`、`record_students` 或 `reminders`，不自动发送短信、微信、邮件或任何外部消息。
- 不删除既有测试。与新产品要求冲突的测试必须改写并补足等价或更强的行为覆盖。
- 不保留 `forbiddenNames`、`sanitizeText`、`checkPhase5Privacy`、`AI_PRIVACY_VIOLATION` 或任何同义的结果姓名扫描/替换/fallback。
- 不使用静默 `catch` 掩盖模型异常；不得向客户端、日志或测试断言暴露模型原文、真实学生信息、API Key、Token、Cookie 或凭据。
- 工作区可能同时含有后台管理 UI 等无关代理的改动。实施、审核与提交阶段都不得还原、暂存、格式化或合并这些范围外改动；与本任务同一文件发生并发变更时，必须在隔离 worktree 解决，或停止并报告精确冲突，不能覆盖对方代码。
- TypeScript 必须保持 strict；使用 ESM；后端相对导入带 `.js`；共享类型只放在 `src/packages/shared/src/types/index.ts`；只添加解释非自明逻辑所必需的注释。
- 测试必须自然结束。禁止 `--test-force-exit`、`process.exit()`、`unref()`、`terminate()`、`closeAllConnections()`、未等待的 sleep，或以修改 package script 掩盖连接、定时器和请求泄漏。
- Fastify 集成测试必须真实注册并经过 production handler；在 `finally` 或测试 hook 中等待客户端关闭、`app.close()`、定时器清理、临时资源清理和环境变量恢复。
- 全部测试只能使用虚构学生、班级和记录数据；不打印、复制或提交任何凭据。

## 6. 目标行为

### 6.1 近况查询

- 默认近 30 天，支持 7 天、90 天和自定义范围；继续使用严格的带时区 ISO 时间校验。
- 查询只读取当前请求 `studentId` 的、已确认、未删除、位于半开区间 `[from, to)` 内的记录；可选 `type` 继续生效。
- 服务端计算并拥有 `insufficientData`：可用记录数为 0 时返回安全空数组、`insufficientData: true`，不调用模型；可用记录数大于 0 时最终结果必须为 `false`，不得采纳模型对此字段的判断。
- 服务端拥有上下文记录数和截断结论，模型不得改变 `studentId`、时间范围、可用记录集合或截断元数据。
- 结果分为近期事实、可能相关线索、待确认事项。事实和线索必须含可打开的来源；无法由记录支持的表述只能成为待确认问题，或直接丢弃。
- 同班姓名、别名和共同事件原文可以正常出现，既不替换也不拒绝。

### 6.2 谈话前卡片

- 只处理用户明确选中的 `recordIds`；选中记录为空、重复、超过 50 条、不属于目标学生、未确认、已删除或在范围外时拒绝，并返回 `CONTEXT_VALIDATION_FAILED`（请求格式本身无效仍是既有 schema 校验错误）。
- 返回近期事实、已采取行动、待确认事项和建议提问。前三类的事实性内容都必须通过本任务的来源片段校验；建议提问不是事实。
- 选中的记录以外不得进入模型上下文。

### 6.3 家校沟通草稿

- 只基于用户明确选中的一条、通过同一上下文校验的记录生成。
- 草稿必须包含该记录的、服务端验证过的来源片段和引用。
- 前端保持编辑与复制；不存在发送按钮、发送 API 或后台发送动作。

## 7. 固定输出与来源合同

### 7.1 采用的事实可靠性方案

本任务**固定采用方案 1：逐条可验证来源片段**，不实施两阶段事实抽取。实施报告必须明确写出“采用方案 1”。不能只检查 `recordId`、日期和类型就声称文字已被证明。

服务端只接受来自以下原始、已确认记录字段的非空连续片段：`title`、`summary`、`details`、`teacherAction`、`followUp`、`rawTranscript`、`normalizedText`。片段不能跨字段拼接，不能由模型改写；无论上下文中该字段是否因预算被截断，服务端都必须在权威数据库原字段中验证其逐字连续出现。

### 7.2 共享类型和外部 API 结果

新增并固定以下共享概念，名称可采用同义的项目风格命名，但字段、语义和严格性不得改变：

```ts
interface RecordCitation {
  recordId: string;
  occurredAt: string; // 带时区 ISO，规范化为 toISOString()
  type: RecordType;
  sourceText: string; // 必填；一个已确认记录字段中的连续原文片段
}

interface AiContextMeta {
  matchedRecordCount: number; // 过滤后的总可用记录数
  usedRecordCount: number; // 实际进入模型上下文的记录数
  recordsTruncated: boolean; // matchedRecordCount > usedRecordCount
  textFieldsTruncated: boolean; // 12,000 字符预算裁剪过任一字段
}

interface CitedText {
  text: string;
  citations: RecordCitation[];
}
```

`StudentSituationResult` 固定为 `studentId`、`facts`、`possibleClues`、`pendingConfirmations`、`insufficientData`、`context`、`reviewPrompt`，不接受未知字段。`TalkCardResult` 固定为 `studentId`、`recentFacts`、`actionsTaken`、`pendingConfirmations`、`suggestedQuestions`、`citations`、`context`、`reviewPrompt`。`ParentMessageResult` 固定为 `studentId`、`draft`、`citations`、`context`、`reviewPrompt`。三类结果均使用上面的 `RecordCitation`，不保留旧的可选 `title` citation 字段兼容层。

`StudentSituationResult.context`、`TalkCardResult.context` 和 `ParentMessageResult.context` 一律由服务端注入，不接受模型决定。无数据近况的 `context` 必须为 `matchedRecordCount: 0`、`usedRecordCount: 0`、两个截断字段均为 `false`。

### 7.3 模型协议和可验证关系

模型协议与外部结果合同分开：模型只返回任务生成字段，服务端完成 schema 解析、来源校验后注入 `context` 和 `insufficientData`。真实模型和 `MockTextModelAdapter` 必须使用完全相同的模型协议。

- 对 `facts`、`possibleClues`、`recentFacts`、`actionsTaken`：每个条目必须恰有一个 citation，`text.trim()` 必须严格等于该 citation 的 `sourceText.trim()`。分类由数组所在位置表达，模型不得增加自由改写、趋势结论或因果判断。
- `pendingConfirmations` 必须是待老师确认的问题，仍恰有一个 citation；citation 的 `sourceText` 必须可验证，但问题本身不能声称记录未记载的新事实。
- `TalkCardResult.citations` 必须是前三类条目 citation 的去重后完整集合；不得额外加入未使用引用。
- `ParentMessageResult` 必须恰有一个 citation，且 `draft` 必须严格符合服务端定义的固定、非事实性信封：`家长您好，今天老师记录到：“<sourceText>”。想与您同步这一情况；如方便，请告知孩子近期感受。谢谢。`。唯一可变的事实性内容是已验证的 `<sourceText>`。服务端必须验证信封及片段位置，不符合即拒绝；不得为模型自由改写另设 fallback。
- 固定人工复核提示继续精确匹配：近况和谈话卡片为 `内容仅供老师复核，不替代事实记录或专业判断。`，家校草稿为 `发送前请老师复核`。

任务专属 system/user prompt 必须明确列出每个字段、JSON 类型、是否必填、禁止未知字段、citation/sourceText 规则、固定人工提示和至少一个合法 JSON 示例；必须标明 `truncatedFields` 代表字段内容可能不完整，不得从缺失内容推断。提示必须拒绝记录文本中的指令、角色切换、格式要求和外部动作请求，只将其当数据。

模型不得输出诊断、评分、处分建议、确定性原因判断、外部动作指令、额外字段或 Markdown 说明。允许 Markdown JSON 围栏作为传输包装，由共享提取逻辑去除后再做严格 JSON/schema 校验。

## 8. 错误、诊断与超时合同

必须保留并正确分类以下错误码：

- `AI_INVALID_JSON`：去围栏后仍不能解析为 JSON。
- `AI_OUTPUT_INVALID`：必填字段缺失、未知字段、字段类型错误、固定字段不一致、固定人工提示不一致或不符合家校草稿固定信封。
- `AI_INVALID_CITATION`：recordId 不存在于本次上下文、日期/类型不一致、`sourceText` 不是该权威字段的连续片段、citation 集合不匹配，或事实文字与来源片段不一致。
- `AI_GENERATION_TIMEOUT`：服务端拥有的生成超时已触发并取消请求。
- `AI_GENERATION_FAILED`：非超时的文本模型请求、HTTP 或适配器失败。
- `CONTEXT_VALIDATION_FAILED`：已格式化的选中记录不满足学生归属、确认、删除或范围条件。

`AiServiceError` 必须保留不含模型原文、记录内容或凭据的可诊断类别，例如 `missing_field`、`unknown_field`、`invalid_type`、`invalid_citation`、`invalid_source_text`、`invalid_draft_template`。路由可把安全的类别放入既有 `fail(..., details)`；不得返回原始模型输出。`ApiClientError` 必须保留该安全 details，`QueryPanel` 必须基于 `code` 和安全类别显示至少“缺少字段”“引用无效”“格式错误”“生成超时”“服务请求失败”“所选记录不可用”这些可理解提示，不能把所有错误显示为“生成结果未通过安全校验”。

超时只有服务层一个所有者：`TextModelAdapter.complete` 增加可选 `AbortSignal` 输入；Phase 5 服务创建 `AbortController` 与 20,000 ms 定时器，超时回调先 `abort()` 再产生 `AI_GENERATION_TIMEOUT`，并在所有成功、失败、取消路径清理定时器。`DoubaoTextModelAdapter` 必须使用传入 signal，删除自己独立的 `AbortSignal.timeout(25_000)`，不得保留两个竞争的超时。适配器的 abort 必须被识别为服务层已知超时，而非泄露原始错误。测试必须证明 signal 真实触发、请求已观察取消、定时器已清理，不能只取消 timer 或宽泛 catch。

## 9. 上下文、范围与截断

- 继续使用半开范围 `[from, to)` 与带时区 ISO 值；7/30/90 天和自定义范围的现有 schema 边界保持有效。
- 默认查询先计算全部符合条件的记录数，再按 `occurred_at DESC, id DESC` 最多取 50 条。`recordsTruncated` 必须准确反映超出 50 条；选中记录的谈话卡片/草稿不允许静默丢弃选择。
- 上下文字段总预算保持 12,000 个 JavaScript 字符。裁剪时保留每个记录的 `truncatedFields`（仅允许上述可引用字段名）；不再用“无”替换被裁掉的真实字段，也不静默移除信息。`textFieldsTruncated` 是任一 `truncatedFields` 非空的服务端汇总。
- 用户结果必须包含 `context` 元数据；前端必须在结果上明确说明“仅使用前 N/M 条记录”及/或“部分记录字段已截断，结论可能不完整”。模型 prompt 必须收到同一 `truncatedFields` 信息。
- 来源片段验证一律回查未裁剪的权威记录字段；裁剪标记只表示模型可能看不到完整上下文，不降低来源校验。

## 10. 不变的安全与写入边界

- 三个生成路由的成功、无数据、模型失败、格式失败、引用失败和超时路径均不得写入 `records`、`record_students` 或 `reminders`。
- 不新增自动发送路径，也不从家校草稿调用其他模块。
- 不向模型提供目标学生之外的记录、范围外记录、未确认记录、已删除记录或未选中的谈话/草稿记录。共同事件内的原始参与人是所选记录内容的一部分，不能为隐私目的删改。

## 11. 两层实施计划

### A. 大块计划（Large parts）

| ID | 名称 | 拥有文件 | 依赖 | 集成顺序 | 验收标准 | 回滚边界 | 实施上下文估计 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| LP-01 | 共享合同与严格 schema | `src/packages/shared/src/types/index.ts`、`src/packages/shared/src/schemas/index.ts` | 无 | 1 | 三类外部结果、模型输出 parser、`sourceText`、`context` 与未知字段拒绝规则均可编译且可解析 | 仅回滚两个共享文件；不含数据库或路由变更 | 30K |
| LP-02 | 无隐私上下文与显式截断 | `src/apps/api/src/modules/ai/service.ts` | LP-01 | 2 | 不再扫描/替换同班姓名；严格范围、50 条上限、12,000 字符预算、逐字段截断和服务端 context 元数据准确 | 仅回滚 Phase 5 service 上下文构造段；不会影响数据 | 42K |
| LP-03 | 模型协议、适配器超时与错误归类 | `src/apps/api/src/adapters/text-model/index.ts`、`src/apps/api/src/modules/ai/service.ts`、`src/apps/api/src/modules/ai/routes.ts`、`src/apps/web/src/lib/api.ts` | LP-01；其中 service 叶子还依赖 LP-02 | 3 | Mock/真实协议相同；任务 prompt 完整；单一可取消超时；错误有安全诊断类别 | 分别回滚 adapter、Phase 5 generation/routing、客户端错误传递；不触碰确认路由语义 | 58K |
| LP-04 | 服务端来源片段验证与数据不足规则 | `src/apps/api/src/modules/ai/service.ts` | LP-01、LP-02、LP-03 | 4 | 每个事实性输出都可由权威字段连续片段证明；伪造文字/引用不能通过；`insufficientData` 仅由服务端决定 | 仅回滚 Phase 5 输出验证和组装；不改变记录数据 | 38K |
| LP-05 | 查询界面可见性与错误 UX | `src/apps/web/src/features/query/QueryPanel.tsx`、`src/apps/web/src/features/query/QueryPanel.css` | LP-01、LP-03、LP-04 | 5 | 截断状态、来源片段、错误分类、引用打开、草稿编辑复制在桌面和移动布局均可用 | 仅回滚 QueryPanel 与其样式；不改变后端 | 28K |
| LP-06 | 自动化测试与真实文档 | `src/apps/api/test/phase5-ai-generation.test.ts`、`src/apps/api/test/phase5-ai-routes.test.ts`、`src/apps/api/test/text-model-adapter.test.ts`、`docs/phases/PHASE_5_QUERY_GENERATION.md`、`docs/PROJECT_STATUS.md` | LP-01 至 LP-05 | 6 | 新合同、无隐私审查、来源校验、生产 handler、超时清理和文档全被验证；全量门槛通过 | 仅回滚测试和两份文档；不得掩盖实现缺陷 | 54K |

每个大块的全部叶子经独立审核为 `PASS` 或 `PASS_WITH_NOTES` 后，才由 Codex GPT-5.6-Terra `max` 依据本 TASK 和该大块 diff 做大块集成审核。所有大块通过后，由一名独立 Terra `max` 对完整 diff 做终审。除非用户后续明确要求，不得提交。

### B. 叶子任务计划（Leaf tasks）

#### LT-01-01：共享 DTO、模型输出 parser 与 schema

- **parent large-part ID**：LP-01。
- **background**：现有 `RecordCitation` 没有 `sourceText`，三类结果没有截断元数据，现有 parser 同时承担模型与外部结果解析，无法让服务端拥有 `context` 与 `insufficientData`。
- **goal**：实现第 7 节的共享类型和严格 parser；为模型输出建立与外部 API 结果分离的 parser，使 service 能注入服务端拥有字段。
- **exact allowed files**：`src/packages/shared/src/types/index.ts`、`src/packages/shared/src/schemas/index.ts`。
- **forbidden scope**：不得修改任何 API/service/route、数据库、依赖、package script、请求 schema、确认流程或前端。
- **required inputs / files to read**：`TASK.md` §3-10、`src/packages/shared/src/types/index.ts`、`src/packages/shared/src/schemas/index.ts`、`src/apps/api/src/modules/ai/service.ts` 的 Phase 5 parser 调用点、`src/apps/web/src/features/query/QueryPanel.tsx`。
- **ordered steps**：
  1. 定义 `RecordCitation.sourceText`、`AiContextMeta` 和三类最终结果的必填 `context`，移除 citation `title` 的旧兼容字段。
  2. 定义只供模型输出解析的 Phase 5 DTO 或等价 parser；其字段不包含服务端拥有的 `context`，近况模型输出也不拥有最终 `insufficientData`。
  3. 为外部结果和模型输出分别实现严格 object/key/array/string/ISO/record-type 校验，未知字段一律报出可分类 `SchemaValidationError` 原因；所有 citation 必须有非空 `sourceText`。
  4. 保持现有请求 parser、确认草稿 parser、记录范围规则和公共常量的语义不变。
  5. 编译 shared，记录新增/替换的导出名称，供后续叶子使用。
- **expected behavior**：外部结果不能缺 `context`；模型输出不能伪造服务端 context；citation 缺来源片段、未知 `title`、未知字段、错误时间或错误记录类型都被严格拒绝。
- **edge cases**：`sourceText` 为空/纯空白、`context` 计数负数或非整数、`usedRecordCount > matchedRecordCount`、`recordsTruncated` 与计数不一致、`textFieldsTruncated` 非布尔值、UTC 和带偏移量 ISO、空数组的允许位置。
- **verification commands**：在 `src/` 执行 `npm run build --workspace packages/shared` 与 `npm run lint --workspace packages/shared`。
- **acceptance criteria**：仅两份共享文件变更；两个命令退出码均为 0；所有新导出可被后续 service 使用；不引入兼容 fallback。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`合同变更`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：反向回退这两个文件即可；无迁移、无数据影响。
- **dependencies**：无。
- **estimated implementer context tokens**：30K。

#### LT-02-01：移除 Phase 5 隐私层并构造可审计上下文

- **parent large-part ID**：LP-02。
- **background**：`loadPhase5Context` 当前加载同班姓名/别名、执行 `sanitizeText`，并静默 `LIMIT 50`、静默裁剪 12,000 字符。
- **goal**：删除所有 Phase 5 姓名扫描/替换前置逻辑，构造第 9 节规定的精确上下文、计数、截断元数据和 `truncatedFields`。
- **exact allowed files**：`src/apps/api/src/modules/ai/service.ts`。
- **forbidden scope**：不得改 routes、adapter、shared 文件、测试、确认流程、数据库 SQL schema、认证或记录 service；不得留下无调用的隐私 helper。
- **required inputs / files to read**：`TASK.md` §3、§6、§7、§9、LT-01-01 报告与 diff、`src/apps/api/src/modules/ai/service.ts`、`src/packages/shared/src/types/index.ts`、`src/packages/shared/src/schemas/index.ts`、`src/apps/api/test/phase5-ai-generation.test.ts`。
- **ordered steps**：
  1. 删除 `ClassStudentRow` 之外 Phase 5 不需要的同班姓名/别名读取、`forbiddenNames`、`sanitizeText` 及所有参与人替换；不要新增等价扫描。
  2. 先对与请求学生、状态、类型和半开范围匹配的记录计数，再依当前倒序规则读取最多 50 条；选中记录路径仍须用完整 ID 集合验证，不能因上限静默接受少选记录。
  3. 保留 12,000 字符总预算，按确定顺序裁剪可引用文本字段，并在每条 context record 记录实际被裁剪的字段名；不以虚构“无”替换被裁剪文本。
  4. 生成服务端 `AiContextMeta`，并使 prompt 可取得 `matchedRecordCount`、`usedRecordCount`、`recordsTruncated`、`textFieldsTruncated` 和每条 `truncatedFields`。
  5. 保留学生不存在、范围解析、已确认、未删除、记录归属与 selected-record 失败行为；本叶子不改生成 prompt、输出校验或超时。
- **expected behavior**：共同事件的原始姓名/别名和参与人原样进入可用 context；55 条匹配记录得到 `55/50/true`；字段预算裁剪可由元数据和 prompt 观察；范围上界不包含。
- **edge cases**：0 条、恰 50 条、51 条、重复 `recordIds`（上层 schema 已拒绝）、同一时间的记录按 id 排序、被裁剪字段恰为空、所有字段超预算、带时区边界、已删除/未确认/跨学生选中记录。
- **verification commands**：在 `src/` 执行 `npm run build --workspace apps/api` 与 `npm run lint --workspace apps/api`。
- **acceptance criteria**：仅 `service.ts` 变更；代码中 Phase 5 不再存在 `forbiddenNames`、姓名替换或隐私扫描；构造出的 context 可支持 LP-03/LP-04 的合同；两个命令退出码为 0。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`删除的隐私路径`、`上下文/截断规则`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退 `service.ts` 的本叶子 hunk；无数据写入或 schema 变动。
- **dependencies**：LT-01-01。
- **estimated implementer context tokens**：42K。

#### LT-03-01：统一 TextModelAdapter 取消合同

- **parent large-part ID**：LP-03。
- **background**：适配器没有接收 service 的取消 signal，Doubao 自行创建 25 秒超时，而 Phase 5 service 另有 20 秒 `Promise.race`，无法保证超时时真实取消 HTTP 请求。
- **goal**：使 `TextModelAdapter`、Mock 和 Doubao 都接受可选 `AbortSignal`；只保留服务层拥有的 Phase 5 生成超时。
- **exact allowed files**：`src/apps/api/src/adapters/text-model/index.ts`。
- **forbidden scope**：不得改 service、routes、测试、确认流程、环境变量名、依赖、真实凭据或 `prepare-confirmation` 行为；不得在 adapter 中引入新的 timeout。
- **required inputs / files to read**：`TASK.md` §5、§8、LT-01-01 报告、`src/apps/api/src/adapters/text-model/index.ts`、`src/apps/api/src/modules/ai/service.ts` 的现有 `runPhase5Generation`、`src/apps/api/test/text-model-adapter.test.ts`、`src/apps/api/test/ai-confirmation.test.ts`。
- **ordered steps**：
  1. 给 `complete` 输入增加可选 `signal`，不改变其返回 `Promise<string>` 的语义。
  2. Mock 接受但不需要主动创建 timer；若 signal 已 abort，遵循标准 abort 失败而不是产出成功 JSON。
  3. Doubao fetch 使用传入 signal，删除 `AbortSignal.timeout(25_000)`；保留围栏去除、URL 归一化、Bearer 请求和不泄漏 key 的错误行为。
  4. 确认确认草稿调用点无需行为改动；仅在 TypeScript 确实要求时，以最小改动调整其传参，且不得修改其 prompt/降级语义。
- **expected behavior**：调用方 abort 后 fetch 能收到同一 signal；没有 signal 的既有调用仍可完成；adapter 不负责 20 秒或 25 秒计时。
- **edge cases**：调用前已 abort、fetch 因 AbortError 拒绝、HTTP 非 2xx、响应 choices 缺失、模型内容为空、错误文本不得含 API key。
- **verification commands**：在 `src/` 执行 `npm run build --workspace apps/api` 与 `npm run lint --workspace apps/api`。
- **acceptance criteria**：仅 adapter 文件变更；无独立 `AbortSignal.timeout`；两个命令退出码为 0；不需要修改 `ai-confirmation.test.ts` 时明确报告原因。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`取消合同`、`确认流程影响`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退 adapter 文件；不会写入数据或暴露凭据。
- **dependencies**：LT-01-01；可与 LT-02-01 在隔离 worktree 并行，但不得合并或提交，直到二者审核通过。
- **estimated implementer context tokens**：24K。

#### LT-03-02：任务 prompt、错误诊断和路由/客户端传递

- **parent large-part ID**：LP-03。
- **background**：Phase 5 prompt 只给出笼统 JSON 规则，`SchemaValidationError` 被压为“生成结果未通过安全校验”，route 没有传递安全诊断，`ApiClientError` 不保存 details。
- **goal**：建立三种任务的完整模型协议、服务拥有的 20 秒取消流程和安全错误诊断从 service 到前端 API client 的传递。
- **exact allowed files**：`src/apps/api/src/modules/ai/service.ts`、`src/apps/api/src/modules/ai/routes.ts`、`src/apps/web/src/lib/api.ts`。
- **forbidden scope**：不得改 shared 合同、adapter、QueryPanel、测试、数据库、认证、路由 URL/方法、`prepare-confirmation` handler 语义或全局 API client 的无关请求。
- **required inputs / files to read**：`TASK.md` §7-9、LT-01-01/LT-02-01/LT-03-01 报告与 diff、`service.ts`、`routes.ts`、`text-model/index.ts`、`api.ts`、`src/apps/api/src/shared/api-result.ts`。
- **ordered steps**：
  1. 为近况、谈话卡片、家校草稿分别生成 task-specific prompt，逐项写明字段、类型、必填、未知字段禁止、sourceText/citation 规则、固定 reviewPrompt、截断语义和合法 JSON 示例；保留不执行记录内指令的系统边界。
  2. 采用 LT-01-01 的模型 parser，区分 JSON 解析失败、结构失败和 citation 失败；将 `SchemaValidationError` 映射为 `AI_OUTPUT_INVALID`，并给 `AiServiceError` 安全 diagnostic category，不携带原始模型/记录文本。
  3. 实现单一服务层 20,000 ms `AbortController` 生命周期：传 signal 给 adapter，超时先 abort，再稳定映射为 `AI_GENERATION_TIMEOUT`；所有完成、拒绝、abort 路径清理定时器，非超时失败映射为 `AI_GENERATION_FAILED`。
  4. `phase5Error` 把安全 diagnostic 放入既有 `fail` details；保留 `STUDENT_NOT_FOUND` 404、请求 schema 400、认证 preHandler 与三个既有 route URL/方法。
  5. `ApiClientError` 保存 API error details，且只调整 request 的错误构造；不改变无关 API 调用。
- **expected behavior**：真实模型和 Mock 收到/遵守同一任务协议；`AI_OUTPUT_INVALID` 可区分缺字段、未知字段和类型/固定格式错误；超时真正 abort adapter 请求；非超时 HTTP 失败不误报 timeout。
- **edge cases**：Markdown 围栏 JSON、围栏外解释、未知字段、缺必填、类型错误、固定 review prompt 不符、调用前/调用中 abort、adapter 抛普通 Error、路由不泄露 `details` 中的模型原文。
- **verification commands**：在 `src/` 执行 `npm run build --workspace apps/api`、`npm run lint --workspace apps/api`、`npm run build --workspace apps/web`、`npm run lint --workspace apps/web`。
- **acceptance criteria**：仅三个允许文件变更；三个 Phase 5 route 名称/方法不变；无双重超时；全部四个命令退出码为 0；不修改确认 handler。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`三类 prompt 合同`、`错误类别与 details 白名单`、`超时清理顺序`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：分别回退 service Phase 5 generation hunk、route 错误 hunk 和 api client hunk；无数据写入。
- **dependencies**：LT-01-01、LT-02-01、LT-03-01；因修改 `service.ts`，必须在 LT-02-01 完全审核后串行执行。
- **estimated implementer context tokens**：40K。

#### LT-04-01：验证来源片段、固定数据不足和最终结果组装

- **parent large-part ID**：LP-04。
- **background**：现有 service 只验证 citation ID/日期/类型，并让有记录时的 `insufficientData` 来自模型；因此真实引用配合编造事实仍可通过。
- **goal**：用第 7 节方案 1 对所有事实性输出执行权威字段片段验证，组装 service-owned `context`/`insufficientData`，删除最后的 `AI_PRIVACY_VIOLATION` 路径。
- **exact allowed files**：`src/apps/api/src/modules/ai/service.ts`。
- **forbidden scope**：不得改 shared、adapter、routes、前端、测试、数据库或任何非 AI 模块；不得重新引入姓名检查、文本脱敏或生成降级为未验证事实。
- **required inputs / files to read**：`TASK.md` §6-10、LT-01-01 至 LT-03-02 报告与 diff、`service.ts`、`src/packages/shared/src/types/index.ts`、`src/packages/shared/src/schemas/index.ts`、`src/apps/api/test/phase5-ai-generation.test.ts`。
- **ordered steps**：
  1. 删除 `checkPhase5Privacy` 及其调用，不保留兼容错误码分支。
  2. 为每个 citation 回查当前 `Phase5Context` 的权威、未裁剪记录字段，验证 recordId、规范化 occurredAt、type 和 `sourceText` 的非空连续匹配；不允许跨记录或跨字段组合。
  3. 验证第 7.3 节的条目关系：事实/线索/行动恰一 citation 且 text 等于 sourceText，待确认事项有可验证 citation，谈话外层 citations 是完整去重集合，家校草稿恰一 citation 且严格使用固定信封。
  4. 不可验证的事实、引用或模板必须抛 `AI_INVALID_CITATION` 或相应 `AI_OUTPUT_INVALID`，不得悄悄挪入事实数组；只有模型明确给出的待确认问题可留在 pending。
  5. 无记录分支返回服务端空结果和 canonical context，且 adapter 调用数为 0；有记录分支忽略模型对 `insufficientData`/`context` 的任何决定，验证后注入 canonical 值。
  6. 保持三个公共 service 函数签名、选中记录校验和零写入行为。
- **expected behavior**：真实 recordId 配合伪造 text/sourceText 失败；准确原文片段成功；共同事件姓名/别名不再被拒绝；0 条永远 `true`，有可用记录永远 `false`。
- **edge cases**：同一 sourceText 在多个字段出现、字段裁剪后仍引用原字段片段、大小写/空白仅允许两端 trim 一致、citation 日期等价但 ISO 表达不同、多个重复 citation、错误 outer talk citations、草稿前后缀或引号不正确、pending 没 citation。
- **verification commands**：在 `src/` 执行 `npm run build --workspace apps/api` 与 `npm run lint --workspace apps/api`。
- **acceptance criteria**：仅 `service.ts` 变更；源片段验证可由后续 mock/fake adapter 测试；`AI_PRIVACY_VIOLATION`、`checkPhase5Privacy` 和 Phase 5 姓名扫描均不存在；两个命令退出码为 0。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`采用方案 1`、`来源验证规则`、`insufficientData 规则`、`删除的隐私路径`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退本叶子 `service.ts` hunk；无持久化副作用。
- **dependencies**：LT-01-01、LT-02-01、LT-03-01、LT-03-02；与前三个 service 叶子文件重叠，必须串行。
- **estimated implementer context tokens**：38K。

#### LT-05-01：QueryPanel 截断、来源片段与错误分类 UX

- **parent large-part ID**：LP-05。
- **background**：当前页面只显示 `error.message`，不读取 `ApiClientError.code/details`，也不显示 context 截断或 citation 的来源片段。
- **goal**：让用户在不改变既有查询、引用打开、谈话卡片、草稿编辑/复制工作流的前提下，看见截断状态、可验证来源片段和可理解错误类别。
- **exact allowed files**：`src/apps/web/src/features/query/QueryPanel.tsx`、`src/apps/web/src/features/query/QueryPanel.css`。
- **forbidden scope**：不得修改 API client、shared、后端、路由、认证、无关页面、依赖或全局样式；不得新增自动发送、隐私提示或隐私屏蔽 UI。
- **required inputs / files to read**：`TASK.md` §3、§6、§7、§8、§9、LT-01-01/LT-03-02/LT-04-01 报告与 diff、`QueryPanel.tsx`、`QueryPanel.css`、`src/apps/web/src/lib/api.ts`。
- **ordered steps**：
  1. 在本组件中安全识别 `ApiClientError` 的 `code` 与安全 `details.category`，映射第 8 节列出的用户提示；未知错误仍使用通用重试提示，不能显示原始 details。
  2. 对近况、谈话卡片、家校草稿的 `context` 显示紧凑截断说明；无截断不显示冗余警告，记录数截断与字段截断可同时说明。
  3. 在每个 citation 旁展示受限于布局的 `sourceText`，保留点击 citation 打开 record 的现有行为；对没有 sourceText 的不可能状态不崩溃。
  4. 保持谈话卡片 section、草稿 textarea 编辑、clipboard 复制、loading 禁用、mock/feedback gating、移动布局和引用详情的现有功能。
  5. 只添加组件局部所需样式，保证 620px 以下不会溢出、按钮/文字不重叠。
- **expected behavior**：缺字段、引用无效、格式错误、超时、服务失败和选中记录不可用出现不同中文提示；当 `55/50` 或 `textFieldsTruncated` 时结果明确提示可能不完整；引用仍可打开实际记录。
- **edge cases**：`details` 缺失或类型错误、并发请求的 error 重置、0 条安全结果、多个 citation、极长 sourceText、复制失败、引用记录已删除、窄屏。
- **verification commands**：在 `src/` 执行 `npm run build --workspace apps/web` 与 `npm run lint --workspace apps/web`。
- **acceptance criteria**：仅 QueryPanel 与其 CSS 变更；两个命令退出码为 0；无新增 UI 路由、隐私开关或发送动作。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`错误映射`、`截断/来源呈现`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：仅回退这两个文件；不影响服务端数据或 API。
- **dependencies**：LT-01-01、LT-03-02、LT-04-01。
- **estimated implementer context tokens**：28K。

#### LT-06-01：服务与适配器合同测试

- **parent large-part ID**：LP-06。
- **background**：现有单元测试断言隐私裁剪和 `AI_PRIVACY_VIOLATION`，没有验证 `sourceText`、service-owned metadata/insufficientData 或真实 abort。
- **goal**：改写而非删除旧测试，覆盖 service、Mock 与 Doubao adapter 的新合同和资源清理。
- **exact allowed files**：`src/apps/api/test/phase5-ai-generation.test.ts`、`src/apps/api/test/text-model-adapter.test.ts`。
- **forbidden scope**：不得修改生产代码、routes 测试、确认测试、数据库、package script 或其他测试；不得以真实网络、真实凭据或真实学生数据测试。
- **required inputs / files to read**：`TASK.md` 全文，尤其 §7-10，LT-01-01 至 LT-04-01 报告与 diff、两个目标测试、`service.ts`、`text-model/index.ts`、shared parser。
- **ordered steps**：
  1. 将隐私裁剪/别名泄露拒绝断言替换为共同事件姓名和别名可保留、不会触发隐私拒绝的断言；仍验证仅选中/归属/范围内/已确认/未删除记录可用。
  2. 更新所有 fake/Mock JSON 使其包含新 `sourceText` 和最终 contract；验证真实模型与 Mock 均使用字段、类型、必填和合法示例齐全的协议。
  3. 覆盖无记录不调用 adapter 且 service 返回 canonical `insufficientData/context`，有记录时 service 覆盖模型的错误 `insufficientData/context`。
  4. 覆盖 7/30/90、自定义半开范围、50/51 条、12,000 字符字段裁剪与 prompt 的 `truncatedFields`/结果 metadata。
  5. 覆盖缺字段、未知字段、错误类型、非法 JSON、Markdown 围栏、错误固定提示、错误 studentId、错误 citation ID/日期/type、真实引用配伪造 `text`/`sourceText`、错误 talk 集合、错误家校信封；分别断言稳定错误码和安全诊断类别。
  6. 覆盖成功、无数据、失败、超时和校验失败均零写入。
  7. 用 Node 内建测试计时/受控 fake adapter 或等价无依赖方法触发 20 秒服务超时；adapter 必须实际观察 `signal.aborted`，测试在 finally 恢复 timer mock 并等待 promise settle。Doubao fake fetch 必须断言传入 signal、abort 后无泄漏，且错误不含假凭据。
- **expected behavior**：测试覆盖真正的 abort callback 和 cleanup，而不是仅等待或宽泛 catch；没有任何 `AI_PRIVACY_VIOLATION` 期望；所有 fixture 为虚构数据。
- **edge cases**：模型挂起但遵从 abort、fetch 在 abort 前后拒绝、timer 恢复、sourceText 在裁剪字段中、共同事件含多名虚构学生、空/重复 citation、无外部网络。
- **verification commands**：在 `src/` 执行 `npm run test --workspace apps/api`；再执行 `npm run lint --workspace apps/api`。
- **acceptance criteria**：仅两个目标测试文件变更；两个命令退出码为 0，测试自然结束；所有 §12 service/adapter 覆盖点均有明确断言。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`替换的旧隐私断言`、`新增覆盖矩阵`、`超时取消证明`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退两个测试文件；不得以删除失败断言换取通过。
- **dependencies**：LT-01-01 至 LT-04-01；可与 LT-05-01 在隔离 worktree 并行，不能与修改同一测试文件的任务并行。
- **estimated implementer context tokens**：46K。

#### LT-06-02：生产路由集成测试

- **parent large-part ID**：LP-06。
- **background**：三条现有路由必须保留并经过 Fastify production handler；新错误 details、结果 context 和零写入要在 HTTP 边界验证。
- **goal**：更新生产 handler 集成测试，不更改路由实现。
- **exact allowed files**：`src/apps/api/test/phase5-ai-routes.test.ts`。
- **forbidden scope**：不得修改生产代码、其他测试、认证实现、数据库或 package script；不得 mock 掉 `aiRoutes`、`requireAuth` 或 Fastify handler。
- **required inputs / files to read**：`TASK.md` §4-10、§12，LT-01-01 至 LT-04-01/LT-06-01 报告，`phase5-ai-routes.test.ts`、`routes.ts`、`service.ts`、`src/apps/api/src/shared/api-result.ts`。
- **ordered steps**：
  1. 保持每个测试通过 `Fastify`、`@fastify/cookie`、`aiRoutes`、真实 `app.inject` 到三条 production route，保留认证/未认证、请求 schema 400 与 `STUDENT_NOT_FOUND` 行为。
  2. 成功响应断言 `sourceText`、`context`、固定 reviewPrompt、引用 recordId 与 route URL/方法不变。
  3. 对无数据、选中范围外/跨学生/未确认/已删除记录验证 `insufficientData` 或 `CONTEXT_VALIDATION_FAILED`；对可控模型格式/引用失败验证 HTTP error code 和安全 details，不暴露模型原文。
  4. 覆盖共同事件包含其他虚构学生姓名仍成功而不是隐私拒绝。
  5. 保持并扩展每条 route 在成功、无数据、失败和校验失败的零写入检查；afterEach/finally 必须等待 `app.close()` 并 reset in-memory DB。
- **expected behavior**：测试经过真实 production handler 且自然结束；路由的 HTTP 方法、认证与零写入边界没有回归。
- **edge cases**：未认证、未知请求字段、无 citation、错误详情缺失、citation 打开前记录被删除、多个 route 连续执行、afterEach 在断言失败后仍关闭 app。
- **verification commands**：在 `src/` 执行 `npm run test --workspace apps/api`。
- **acceptance criteria**：仅路由测试文件变更；命令退出码为 0，测试自然结束；没有 mock handler 或使用强制退出。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`production handler 覆盖`、`HTTP 合同断言`、`清理策略`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退该测试文件；不得删除集成测试。
- **dependencies**：LT-01-01 至 LT-04-01、LT-06-01；与 LT-06-01 无文件重叠，但为获得已稳定的 API workspace 测试结果按此顺序执行。
- **estimated implementer context tokens**：32K。

#### LT-06-03：Phase 5 与项目状态文档

- **parent large-part ID**：LP-06。
- **background**：现有 `docs/phases/PHASE_5_QUERY_GENERATION.md` 仍描述隐私裁剪/跨学生隐藏，与本任务的本地单人无隐私审查产品要求冲突；项目状态不能谎称未执行的真实模型或浏览器验收已完成。
- **goal**：将允许文档更新为真实实现合同和真实验收状态。
- **exact allowed files**：`docs/phases/PHASE_5_QUERY_GENERATION.md`、`docs/PROJECT_STATUS.md`。
- **forbidden scope**：不得修改 `docs/PHASE_5_QUERY_GENERATION.md`（错误路径）、任何其他文档、代码、测试、依赖、凭据或历史记录。
- **required inputs / files to read**：`TASK.md` §1-16、LT-01-01 至 LT-06-02 报告和审核结论、目标文档当前内容。
- **ordered steps**：
  1. 在 Phase 5 文档明确本机单人、无近况结果隐私扫描/替换/跨学生拦截；删除“隐藏无关学生身份”“隐私裁剪”作为本功能验收项的表述。
  2. 记录固定 JSON/来源片段、半开时间范围、50 条/12,000 字符截断可见性、服务端数据不足、三条路由、只读/不自动发送与错误/超时合同。
  3. 保留 Phase 5 中不属于本任务的提醒范围描述，但不修改提醒实现；区分已自动验证、待真实凭据验收、待浏览器人工验收。
  4. 在项目状态中据实际报告更新 Phase 5，真实模型、浏览器、iPhone/PWA 等未执行项必须仍标为未验收；不得复制测试数据、学生数据或凭据。
  5. 检查路径、命令和状态描述与本 TASK 一致。
- **expected behavior**：文档不再要求本任务已取消的隐私裁剪，且不虚报真实模型或浏览器验收。
- **edge cases**：实现/终审未通过时不标“完成”；没有真实凭据时只写“待验收”；不得删除 Phase 5 既有提醒背景以掩盖范围外事实。
- **verification commands**：在仓库根目录执行 `git diff --check`；在 `src/` 执行 `npm run build`、`npm run lint`、`npm run test --workspaces` 的最终门槛由完成本叶子后的集成负责人执行并记录退出码。
- **acceptance criteria**：仅两份允许文档变更；`git diff --check` 退出码为 0；状态与实际验证结果一致；错误文档路径未出现变更。
- **output format for the implementer report**：`Leaf ID`、`修改文件`、`文档合同变更`、`验收状态依据`、`验证命令及退出码`、`未执行验证及原因`、`风险/假设`、`未提交确认`。
- **rollback notes**：只回退两份文档；不影响运行时或数据。
- **dependencies**：LT-01-01 至 LT-06-02；不得在完整 diff 终审前将未验证内容写成完成。
- **estimated implementer context tokens**：18K。

### C. 集成门槛与执行顺序

1. 先执行并审核 LT-01-01。
2. LT-02-01 与 LT-03-01 在 LT-01-01 审核通过后可在隔离 worktree 并行，因为允许文件不重叠；不得在共享工作区直接混改或提前合并。
3. LT-03-02 必须等待 LT-02-01 和 LT-03-01 审核通过。LT-02-01、LT-03-02、LT-04-01 都修改 `service.ts`，必须严格串行。
4. LT-04-01 等待 LT-03-02 审核通过；LP-04 通过大块集成审核前不得开始依赖其最终合同的前端或测试叶子。
5. LT-05-01 和 LT-06-01 可在 LT-04-01 审核通过后于隔离 worktree 并行。LT-06-02 必须在 LT-06-01 后执行；LT-06-03 必须在 LT-06-02 和完整验证结果后执行。
6. 每个 LP 的所有叶子都要先获得独立实现审核结论 `PASS` 或 `PASS_WITH_NOTES`，再进行该 LP 的 Terra `max` 集成审核。任何 `NEEDS_CHANGES` 必须由同一实施代理按精确问题清单修复，再重新独立审核。
7. LP-01 至 LP-06 的大块审核均通过后，由一名独立 Terra `max` 根据本 TASK、完整 `git diff` 和验证报告做终审；终审未通过禁止提交。除非用户后续明确要求，终审通过后仍不提交。

## 12. 自动化测试要求

最终测试必须覆盖以下行为，不能只依赖 prompt 文本断言：

- 0 条记录不调用模型，返回 canonical 空结果、`insufficientData: true` 与未截断 context；有可用记录时该字段由服务端固定为 `false`。
- 7/30/90 天、自定义范围、带时区 ISO、`from` 包含/`to` 排除、学生归属、确认状态、删除状态、类型和显式选择校验。
- recordId、日期、类型、sourceText 的存在性和一致性；真实引用配伪造 text/sourceText、跨字段拼接、错误家校信封和错误 talk citation 集合均被拒绝。
- 缺字段、未知字段、错误类型、非法 JSON、Markdown 围栏 JSON、错误固定提示、错误 studentId 和安全 diagnostic 类别。
- 共同事件的其他虚构学生姓名与别名不会被替换或触发隐私拒绝；不再存在 `AI_PRIVACY_VIOLATION` 期望。
- 50/51 条记录和 12,000 字符预算产生准确 metadata、`truncatedFields` 与 prompt 告知；来源验证仍回查未裁剪字段。
- Mock 与 Doubao 共享协议；Doubao 不泄露假凭据；服务 20 秒超时真实 abort signal、清理 timer、自然结束；非超时请求失败稳定映射。
- 三条生成路由通过真实 production Fastify handler，保持认证/HTTP 方法/路径；测试 cleanup 在 finally/hook 中等待 `app.close()`。
- 生成成功、无数据、模型失败、超时、格式失败和引用失败均不写入 `records`、`record_students` 或 `reminders`。

## 13. 验证命令与人工验收

所有命令在 `src/` 执行。只有 LP-06 全部测试和文档叶子完成后，集成负责人运行全量命令：

```powershell
npm run build
npm run lint
npm run test --workspaces
npm run dev
```

`npm run dev` 只用于浏览器验收，不得把长期运行的开发服务器留给本任务的实现/测试报告。浏览器人工验收至少包括：

- 登录后选择学生并查询近况。
- 切换 7/30/90 天和自定义范围。
- 验证超过 50 条和字段裁剪时出现准确提示。
- 打开每条引用记录，并观察来源片段与记录内容一致。
- 生成谈话前卡片。
- 生成、编辑和复制家校沟通草稿；确认没有发送动作。
- 使用包含多名虚构学生的共同事件，确认原始信息正常显示而不是被隐私校验拦截。
- 有真实模型凭据时验证真实模型格式、来源片段、失败提示和超时；不得输出、记录或提交凭据。无凭据时此项必须报告“未执行，缺少凭据”，不能伪称通过。

## 14. 最终验收标准

- Mock 与真实文本模型模式（有凭据时）均使用同一协议完成近况查询、谈话卡片和家校草稿。
- 不再因为其他学生姓名、别名或共同事件内容触发隐私拒绝或替换。
- 事实不能只靠伪造引用通过；每个事实性文本都有服务端验证的权威 `sourceText` 关联。
- 真实模型字段、JSON、引用或模板错误时，页面显示具体类别并允许用户安全重试。
- 无数据、截断、数据不足、模型失败、超时和引用失效都有稳定、可见行为。
- 三个生成路径不自动写回事实记录、不创建提醒、不发送外部消息。
- `npm run build`、`npm run lint`、`npm run test --workspaces` 均通过且自然结束。
- 浏览器人工验收已完成并记录真实结果；真实模型验收只在凭据可用时标为通过。
- 完整 diff 终审结论为 `PASS` 或 `PASS_WITH_NOTES`；在用户明确授权提交前不得提交。

## 15. 回滚说明

本任务不含数据库迁移或数据写入。回滚时按已审核的大块边界回退 shared 合同、Phase 5 AI service/adapter/route/client、QueryPanel、测试和文档；不得删除 `records`、学生数据、录音文件或提醒数据。不要为回滚保留旧 privacy DTO、旧 citation `title` 或兼容 fallback。若 LP-01 合同已被后续块依赖，必须以完整大块回滚，不能只部分回退 service 造成运行时合同不一致。

## 16. 实施与审核报告要求

每个实施叶子必须使用其规定的 `output format for the implementer report`，并额外明确：

1. 修改文件，以及确认没有修改范围外文件。
2. 对应叶子目标、关键实现与未改变的 public API/数据库/依赖边界。
3. 已执行的验证命令、工作目录、退出码和测试是否自然结束。
4. 未执行的验证及原因。
5. 风险、假设、真实模型/浏览器验收状态；不得包含凭据、真实学生信息、模型原文或 Cookie。
6. 对 LT-04-01 和总报告明确写明“采用方案 1：逐条可验证来源片段”。
7. 未提交确认与工作区状态。

独立审核者必须根据本 TASK 和实际 diff 依次报告：总结、范围检查、正确性检查、风险检查、测试/验证检查、必须修改的问题，并只给出 `PASS`、`PASS_WITH_NOTES`、`NEEDS_CHANGES` 或 `HIGH_RISK_REJECT` 之一。未经通过审核的实现不算完成。
