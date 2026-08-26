# Phase 5 自动化验收记录

- 执行日期：2026-08-09
- 基线提交：`51623e5`
- Phase 5 功能提交：`85dad1d`（由 `5febfd4` 合并）
- 本轮仅使用 Mock 文本模型、内存 SQLite 和虚构数据；未使用真实学生、真实转写、凭据或外网。
- 本文件记录含审核 remediation 重跑后的最终结果；不得把历史绿结果当作本轮证据。

## 固定虚构数据集

测试使用“目标学生”“其他学生”“无记录学生”“完成隔离甲/乙”“提醒学生甲/乙”等虚构姓名，以及“Phase 5 测试班”“Phase 5 提醒列表班”“Phase 5 已完成隔离班”等虚构班级。记录、提醒、学生 ID 均由测试运行时生成。记录正文中的提示注入样本文本只作为不可信数据库内容验证，不执行任何外部动作。

## 允许修改路径（本任务 / remediation）

- `src/apps/api/src/modules/reminders/service.ts`（仅已完成提醒幂等完成的 status-only 判定）
- `src/apps/api/test/phase5-reminders.test.ts`
- `src/apps/api/test/phase5-ai-routes.test.ts`
- `src/apps/api/test/phase5-ai-generation.test.ts`（既有用户收口，保留）
- `src/apps/api/test/phase5-record-query.test.ts`（既有用户收口，保留）
- `src/apps/api/src/modules/records/routes.ts`（既有用户收口，保留）
- `docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md`

## 覆盖映射

| 验收目标 | 自动化证据 | 来源 |
|---|---|---|
| 时间线 7/30/90、自定义范围、类型、游标、详情绑定、编辑、删除和 tombstone | `src/apps/api/test/phase5-record-query.test.ts` | HEAD + 任务开始时已有工作区收口用例 |
| 受控生成服务、上下文裁剪、引用一致性、隐私、无确认/范围外/删除记录拒绝、失败和零写入 | `src/apps/api/test/phase5-ai-generation.test.ts` | HEAD + 任务开始时已有工作区收口用例 |
| 三个生成 production handler、无数据安全空结果、跨学生/范围外/未确认/已删除选中记录拒绝、三路由鉴权和路由级零写入 | `src/apps/api/test/phase5-ai-routes.test.ts` | 本任务既有补测 |
| 提醒 service 与 production handler 的鉴权、404、完成后状态不可回退、过去时间/关联校验、学生过滤、删除后历史和零写入 | `src/apps/api/test/phase5-reminders.test.ts` | HEAD + 本任务既有补测 |
| 已完成提醒仅精确 `{ status: "completed" }` 可幂等；`status: "completed"` + `content`/`dueAt` 组合 → `400 INVALID_STATUS_TRANSITION` 且 content/dueAt/completedAt 不变 | `reminders/service.ts` + `phase5-reminders.test.ts` production route 用例 | **本轮 remediation 新增** |
| completed 列表 `studentId` 隔离（每名学生各一条已完成提醒夹具） | `phase5-reminders.test.ts` production list 用例 | **本轮 remediation 新增** |
| records PATCH 字段白名单与类型校验 | `src/apps/api/src/modules/records/routes.ts` 与 `phase5-record-query.test.ts` | 任务开始时已有工作区收口改动，本轮未重写 |

## 实际验证命令（remediation 后重跑）

以下命令均在 `E:\MyProjects\BZR\src` 逐条执行，并自然结束；每条退出码均为 `0`。未使用 `--test-force-exit`、`process.exit()`、`unref()`、`terminate()` 或修改 package script。

1. `npm --workspace apps/api test` — API **222/222** 通过，0 failed、0 cancelled、0 skipped，Node test runner 自然退出（`duration_ms ≈ 10486`）。相对 remediation 前 220 例，本轮新增 2 条 production-route 提醒用例。
2. `npm run build` — shared、api、web 均完成 TypeScript/Vite/PWA 构建，退出码 `0`。
3. `npm run lint` — web、api、shared 的 `tsc --noEmit` 均通过，退出码 `0`。
4. `npm run test --workspaces` — web/shared 现有脚本分别报告 `no tests yet` 后退出 `0`；API **222/222** 通过并自然退出（`duration_ms ≈ 10421`）；workspace 总退出码 `0`。Web/shared 的 0 个测试不计作 UI 人工验收。
5. `npm --workspace apps/api run scan:secrets` — 输出 `✅ 未发现密钥泄露`，退出码 `0`。
6. 仓库根目录 `git diff --check` — 退出码 `0`（仅 CRLF 提示，无 diff 空白错误）。

## 本轮 remediation 代码变更

1. `src/apps/api/src/modules/reminders/service.ts`
   - 已完成提醒分支：仅当 `input.status === "completed"` 且 `content`/`dueAt` 均为 `undefined` 时返回幂等成功。
   - 任何同时携带 `content` 或 `dueAt` 的 completed 更新抛出 `INVALID_STATUS_TRANSITION`，不写库。
2. `src/apps/api/test/phase5-reminders.test.ts`
   - 新增 production route：已完成提醒上 `status+content`、`status+dueAt`、`status+content+dueAt` 组合 PATCH → `400` + `INVALID_STATUS_TRANSITION`，并断言 content/dueAt/completedAt/studentId/recordId/status 不变。
   - 新增 production completed list：两名学生各一条已完成提醒，按 `studentId` 严格隔离。

## 工作区保护与最终路径状态

以下命令均在仓库根目录 `E:\MyProjects\BZR` 执行。`git diff --name-only` 仅列出已跟踪且工作区相对 `HEAD` 有 diff 的路径，**不含**未跟踪文件；未跟踪项以同一次的 `git status --short` 为准并对账。

### 任务开始时（实施前基线）

1. `git status --short` — 退出码 `0`：

```
M .gitignore
M TASK.md
M docs/PROJECT_STATUS.md
M src/apps/api/src/modules/records/routes.ts
M src/apps/api/test/phase5-ai-generation.test.ts
M src/apps/api/test/phase5-record-query.test.ts
M src/apps/web/vite.config.ts
?? AGENTS.md
?? docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md
?? docs/PHASE_4_INDEPENDENT_REVIEW.md
?? nul
?? src/apps/api/test/gateway-message-validate.test.ts
```

2. `git diff --name-only` — 退出码 `0`（完整结果，与上表 `M` 行一一对应；未跟踪项不出现在此输出中）：

```
.gitignore
TASK.md
docs/PROJECT_STATUS.md
src/apps/api/src/modules/records/routes.ts
src/apps/api/test/phase5-ai-generation.test.ts
src/apps/api/test/phase5-record-query.test.ts
src/apps/web/vite.config.ts
```

3. `git diff --check` — 退出码 `0`（仅可能有 CRLF 提示，无 diff 空白错误）。

`status` ↔ `diff --name-only` 对账（任务开始）：7 个 `M` 路径与 `git diff --name-only` 7 行完全一致；5 个 `??` 仅出现在 `status`，不在 `diff --name-only`。此时尚无本任务允许的 reminder service / AI route 测试 / reminder 测试 / 本验收记录改动。

### 最终验证时（remediation 与验收记录更新后，本轮实测）

1. `git status --short` — 退出码 `0`：

```
M .gitignore
M TASK.md
M docs/PROJECT_STATUS.md
M src/apps/api/src/modules/records/routes.ts
M src/apps/api/src/modules/reminders/service.ts
M src/apps/api/test/phase5-ai-generation.test.ts
M src/apps/api/test/phase5-ai-routes.test.ts
M src/apps/api/test/phase5-record-query.test.ts
M src/apps/api/test/phase5-reminders.test.ts
M src/apps/web/vite.config.ts
?? AGENTS.md
?? docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md
?? docs/PHASE_4_INDEPENDENT_REVIEW.md
?? docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md
?? nul
?? src/apps/api/test/gateway-message-validate.test.ts
```

2. `git diff --name-only` — 退出码 `0`（完整结果，与上表 `M` 行一一对应）：

```
.gitignore
TASK.md
docs/PROJECT_STATUS.md
src/apps/api/src/modules/records/routes.ts
src/apps/api/src/modules/reminders/service.ts
src/apps/api/test/phase5-ai-generation.test.ts
src/apps/api/test/phase5-ai-routes.test.ts
src/apps/api/test/phase5-record-query.test.ts
src/apps/api/test/phase5-reminders.test.ts
src/apps/web/vite.config.ts
```

3. `git diff --check` — 退出码 `0`（仅 CRLF 提示，无 diff 空白错误）。

`status` ↔ `diff --name-only` 对账（最终）：10 个 `M` 路径与 `git diff --name-only` 10 行完全一致；6 个 `??` 仅出现在 `status`。staged 数为 0（`status` 无暂存区标记，全部为工作区未暂存 `M` / `??`）。

### 开始 vs 最终显式对账

| 类别 | 路径 | 结论 |
|---|---|---|
| 保护/既有基线（tracked `M`） | `.gitignore`、`TASK.md`、`docs/PROJECT_STATUS.md`、`src/apps/api/src/modules/records/routes.ts`、`src/apps/api/test/phase5-ai-generation.test.ts`、`src/apps/api/test/phase5-record-query.test.ts`、`src/apps/web/vite.config.ts` | 任务开始即存在于 `status` 与 `diff --name-only`；最终仍在且仍为 unstaged `M`；**未暂存、未删除**；本任务未把它们当作新改动引入 |
| 保护/既有基线（untracked `??`） | `AGENTS.md`、`docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md`、`docs/PHASE_4_INDEPENDENT_REVIEW.md`、`nul`、`src/apps/api/test/gateway-message-validate.test.ts` | 任务开始即 `??`；最终仍为同一批 `??`；**未暂存、未删除、未纳入本任务 diff** |
| 本任务允许的最终新增/更新 | `src/apps/api/src/modules/reminders/service.ts`（`M`）、`src/apps/api/test/phase5-ai-routes.test.ts`（`M`）、`src/apps/api/test/phase5-reminders.test.ts`（`M`）、`docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md`（`??`） | 仅这四项相对任务开始基线为新增出现；均在允许路径内；仍全部 unstaged，**未提交** |

相对任务开始的 `git diff --name-only` 集合，最终集合仅多出：

- `src/apps/api/src/modules/reminders/service.ts`
- `src/apps/api/test/phase5-ai-routes.test.ts`
- `src/apps/api/test/phase5-reminders.test.ts`

相对任务开始的 `??` 集合，最终仅多出：

- `docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md`

保护路径与既有用户 Phase 5 records/AI/query 收口 diff 均保留原样语义，未回退、未暂存、未删除。全部改动仍为 unstaged；**未提交，尚待独立再审核**。

## 未执行项与残余风险

以下项目本轮明确未执行，不能标记为通过：

- 浏览器人工验收、前端确认卡片交互和实际 PWA UI 流程；仓库未安装浏览器自动化或 React DOM 测试工具。
- 真实文本模型、豆包/外部文本模型 SDK、真实网络调用和真实凭据。
- 真实 Volcano ASR、语音 WebSocket、PCM/AudioWorklet、弱网与断网恢复。
- iPhone Safari/PWA 安装、离线和真机验收。
- Phase 6 数据保护、导出/备份/恢复与真实试用。

因此，本记录证明的是 Mock/内存 SQLite 下的 Phase 5 API 与服务合同；不替代上述人工、真实服务、设备和后续阶段验收。
