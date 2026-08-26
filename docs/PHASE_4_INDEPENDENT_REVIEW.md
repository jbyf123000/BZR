# Phase 4 独立审核记录

> 审核日期：2026-07-31  
> 审核基线：`96b0eb4..06e3cb9`  
> 审核依据：`TASK.md`、`docs/phases/PHASE_4_AI_CONFIRMATION.md` 与实际代码差异  
> 初审结论：`NEEDS_CHANGES`  
> 修复复审结论：`PASS_WITH_NOTES`

## 1. 结论

Phase 4 的主闭环已经具备：Mock 文本整理、候选学生匹配、人工确认卡片、语音记录幂等保存和生产路由集成测试均已落地；现有构建、类型检查、测试和密钥扫描通过。

但审核发现三个合同缺陷和一个验收测试缺口，其中两个会破坏服务端信任边界或导致已完成语音会话从确认流程丢失。因此提交 `06e3cb9` 暂不能视为审核通过，必须修复后重新独立审核。

## 2. 必须修复的问题

### P1：语音保存接口允许未校验 AI 元数据和 reminders 直接入库

相关位置：

- `src/apps/api/src/modules/records/routes.ts:93-94`：将客户端提交的 `aiStructuredJson`、`reminders` 原样传入 service。
- `src/apps/api/src/modules/records/service.ts:268`：直接序列化任意 AI 对象。
- `src/apps/api/src/modules/records/service.ts:280-289`：`source: "voice"` 仍可创建 reminders。

违反：

- `TASK.md:158-160`：语音确认只能保存老师最终字段、原始转写、校验后的 normalized text 和最小结构化元数据；本轮不得创建 reminder。
- `TASK.md:216-217`：不得信任未校验 AI 数据，也不得让语音确认暗中创建 reminders。

隔离浏览器环境通过生产路由复现：

1. 创建 completed Mock voice session。
2. `POST /api/records` 提交任意 `intent`、字符串 `confidence`、额外 `prompt` 字段及一条 reminder。
3. 接口返回 `201`。
4. 返回记录保留了完整未校验对象，并创建一条 reminder。

修复要求：

1. 对 `source: "voice"` 拒绝非空 `reminders`。
2. AI 元数据只接受 `intent: "create_record" | "clarify"` 和有限数字 `confidence`。
3. 拒绝未知字段，不得原样持久化客户端对象。
4. 增加经过 production auth 和 production record handler 的路由回归测试。

### P1：待上传恢复与班级加载竞态，多条完成会话会互相覆盖

相关位置：

- `src/apps/web/src/features/voice/HomePage.tsx:66-75`：每次完成语音都会覆盖唯一的 `pending` 状态。
- `src/apps/web/src/features/voice/HomePage.tsx:109-128`：班级尚未加载时立即设置“请先创建班级”错误。
- `src/apps/web/src/features/voice/HomePage.tsx:151-172`：单班加载后仅更新 `selectedClassId`，不会恢复此前待确认会话。
- `src/apps/web/src/features/voice/HomePage.tsx:195-199`：待上传恢复与班级加载并行启动。

违反：

- `TASK.md:169-175`：单班自动选择后应进入统一确认准备流程；上传队列重试成功必须进入确认卡。
- `TASK.md:196-207`：失败或异步竞态不得丢失原始转写或绕过人工确认。

隔离浏览器环境复现：

1. 内存数据库已有一个虚构班级和一名虚构学生。
2. IndexedDB 同时放入两条待上传录音并刷新页面。
3. 页面最终已经加载出该学生，但确认卡仍错误显示“请先创建班级后再确认写入”。
4. 两条录音分别生成约 4 秒和 5 秒的 Mock final transcript，最终仅保留 5 秒确认卡，4 秒会话被后一次回调覆盖。
5. 待上传列表还可能保留已上传成功的陈旧条目，直到后续刷新。

修复要求：

1. 班级加载状态明确完成后再消费恢复队列。
2. 单班自动选择完成后继续准备已有 completed session。
3. 待确认项使用队列或等价的不可覆盖状态机，确保每个 completed session 都能依次确认或取消。
4. 后台上传成功后同步刷新 `UploadQueue`。
5. 增加多条恢复、班级加载竞态和未保存编辑不被覆盖的前端行为测试。

### P2：严格 Schema 仍接受缺失字段和非法数组元素

相关位置：

- `src/packages/shared/src/schemas/index.ts:258-264`：将 `needsClarification` 和 `clarifyingQuestion` 当作可选字段。
- `src/packages/shared/src/schemas/index.ts:303-325`：仅确认 `reminderDrafts` 是数组，不校验元素，并无条件返回空数组。

违反 `TASK.md:134-135`：缺失必填字段、错误 nullability 和无效数组元素必须被严格拒绝。

实际验证：

- 缺少两个 clarification 字段的模型对象被接受。
- `reminderDrafts: [{ invalid: true }]` 被静默接受并转换为 `[]`。

修复要求：

1. 明确并严格检查全部必填字段。
2. 本轮 `reminderDrafts` 必须是空数组；非空或非法元素应直接拒绝，不能静默丢弃。
3. 增加缺失字段、错误 nullability、非空 reminder 草稿和非法数组元素测试。

### P2：旧 records 表兼容迁移没有得到有效测试

`src/apps/api/test/records.test.ts:213-236` 当前仅：

- 初始化已经包含 `voice_session_id` 的新内存库；
- 再次执行已有索引的 `CREATE UNIQUE INDEX IF NOT EXISTS`。

测试没有构造缺少 `voice_session_id` 的旧表，也没有证明应用初始化会依次执行 `ALTER TABLE` 和部分唯一索引，因此未满足 `TASK.md:136,249` 的兼容迁移验收要求。

修复要求：

1. 创建真实临时旧结构数据库，`records` 表不包含 `voice_session_id`。
2. 通过生产数据库初始化路径执行迁移。
3. 断言旧记录保持不变、新列存在、旧行值为 `NULL`、部分唯一索引存在。
4. 再次初始化并证明迁移可重入。
5. 测试结束后关闭数据库并删除临时目录。

## 3. 已通过验证

| 验证命令或场景 | 结果 |
|---|---|
| `npm --workspace apps/api test` | 退出码 0；175/175；自然退出 |
| `npm run build` | 退出码 0；shared、api、web 构建成功 |
| `npm run lint` | 退出码 0 |
| `npm run test --workspaces` | 退出码 0；API 175/175；web/shared 当前输出 `no tests yet` |
| `npm --workspace apps/api run scan:secrets` | 退出码 0；未发现密钥泄露 |
| `git diff --check` | 退出码 0 |
| 隔离浏览器冒烟 | 确认卡展示、原文展开、取消零写入、人工保存成功；同时复现上述信任边界与恢复竞态问题 |

## 4. 范围与工作区检查

- Phase 4 提交只涉及 `TASK.md` 及任务允许的代码和测试路径。
- 审核没有修改应用代码、测试、配置或现有数据。
- 审核前后工作区状态一致；预存保护路径仍保持原有 4 个修改文件和 4 个未跟踪文件。
- 所有浏览器验收数据均来自隔离内存数据库和虚构班级、学生、录音内容。

## 5. 未执行与阶段外风险

以下项目不属于本轮 Mock Phase 4 审核通过项，未标记为完成：

- 真实文本模型质量与网络错误行为。
- 真实火山 ASR 服务验收。
- iPhone Safari/PWA 真机验收。
- 跨刷新恢复未保存确认卡。

## 6. 重新审核门槛

修复后至少重新执行：

```powershell
cd src
npm --workspace apps/api test
npm run build
npm run lint
npm run test --workspaces
npm --workspace apps/api run scan:secrets
```

在仓库根目录执行：

```powershell
git diff --check
git status --short
git diff --name-only
```

重新审核必须独立确认：

- 语音保存不再接受 reminders 或任意 AI 元数据。
- 多条恢复录音不会覆盖待确认内容。
- 单班加载竞态不会产生错误的“请创建班级”状态。
- 严格 Schema 拒绝缺失字段和非法数组元素。
- 旧数据库迁移测试真实经过生产初始化路径并自然退出。

## 7. 修复复审结果

> 复审日期：2026-07-31  
> 修复方式：`omp/codex-gateway/gpt-5.6-terra`，thinking `high`；主审核者独立检查实际差异并复跑验证  
> 复审结论：`PASS_WITH_NOTES`

四项初审问题均已修复并复验：

- `source: "voice"` 在 records service 边界拒绝非空 reminders，并只接受严格的 `{ intent, confidence }` AI 元数据；生产路由复验返回 `400 VALIDATION_ERROR`，records/reminders 均零写入。
- 首页等待班级加载后再消费恢复队列；两条恢复录音按 4 秒、5 秒顺序展示，取消第一条后第二条继续出现，不再覆盖；后台上传完成后不再显示陈旧待上传项。
- 模型输出缺失 clarification 字段、错误 nullability，以及 ConfirmationDraft 非空 reminder 草稿均被严格拒绝。
- 旧 SQLite records 表通过生产 `getDb()` 路径完成兼容迁移；旧记录保持不变，新列为 `NULL`，部分唯一索引存在，重复初始化成功。

复审验证：

| 验证 | 结果 |
|---|---|
| `npm --workspace apps/api test` | 退出码 0；182/182；自然退出 |
| `npm run build` | 退出码 0 |
| `npm run lint` | 退出码 0 |
| `npm run test --workspaces` | 退出码 0；API 182/182；web/shared 仍无测试 |
| `npm --workspace apps/api run scan:secrets` | 退出码 0；未发现密钥泄露 |
| `git diff --check` | 退出码 0 |
| 隔离浏览器复验 | 单班恢复、多会话顺序确认、取消推进、保存关闭、陈旧队列清理、恶意语音保存零写入均符合预期 |

`PASS_WITH_NOTES` 的 notes：前端 workspace 尚无自动化测试基础设施；真实文本模型、真实火山 ASR 和 iPhone Safari/PWA 仍属于既有阶段外验收项。
