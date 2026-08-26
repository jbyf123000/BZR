# Phase 6 导出增量自动化验收记录

- 执行日期：2026-08-26
- 基线提交：`51623e5`
- 本轮仅使用内存 SQLite 与虚构数据；未使用真实学生、真实转写、凭据或外网。
- 本文件只记录本任务实际命令结果。不得把历史绿结果当作本轮证据。

## 本轮范围

Phase 5 UI 合同补洞 + Phase 6 版本化 JSON 导出。不含备份/恢复、日志轮转、HTTPS、真实试用或浏览器人工验收。

## 固定虚构数据集

测试使用“导出学生甲/乙”“目标学生”“无关姓名”等虚构姓名，以及“Phase 6 导出班”“Phase 5 测试班”等虚构班级。记录与提醒 ID 由测试运行时生成。

## 覆盖映射

| 验收目标 | 证据 | 来源 |
|---|---|---|
| 时间线编辑只提交 PATCH 白名单字段 | `RecordTimeline.handleSave` 只传 title/summary/details/involvedPeople/teacherAction/followUp | 本轮 |
| 自定义范围未填完不自动报错 | `RecordTimeline.reload` 在自定义日期不全时直接返回；`applyFilters` 才提示 | 本轮 |
| 切换学生/时间范围清空生成结果 | `QueryPanel` `useEffect` 重置 query/talk/parent/citation | 本轮 |
| 引用详情展示 raw/normalized | `QueryPanel` citation fallback | 本轮 |
| 提醒是否关联选中记录有明确文案 | `ReminderPanel` association hint | 本轮 |
| 谈话卡路由 `reviewPrompt` | `phase5-ai-routes.test.ts` | 本轮追加断言 |
| production timeline 拒绝超过 365 天 | `phase5-record-query.test.ts` | 本轮追加 |
| 7 月夹具不被默认 30 天墙钟窗口误杀 | `phase5-ai-generation.test.ts` / `phase5-record-query.test.ts` 显式 `from`/`to` 或 `preset: 90` | 本轮最小钉死 |
| 全量导出 schemaVersion/generatedAt/appVersion，含 record_students 与 voice_sessions，不含 ai_logs/音频，零写入 | `phase6-export.test.ts` | 本轮新增 |
| 未认证 401；未知学生 404；学生导出不泄露其他学生 | `phase6-export.test.ts` | 本轮新增 |
| 设置页下载全量 JSON | `SettingsPage.tsx` | 本轮；无浏览器验收 |

## 实际验证命令

以下命令均在 `E:\MyProjects\BZR\src` 逐条执行并自然结束；每条退出码均为 `0`。未使用 `--test-force-exit`、`process.exit()` 或修改 package script。

1. `npm --workspace apps/api test` — API **226/226** 通过，0 failed、0 cancelled、0 skipped，Node test runner 自然退出（`duration_ms ≈ 10447`）。相对 Phase 5 收口记录的 222 例，本轮新增 3 条 Phase 6 导出用例 + 1 条 365 天 timeline inject。
2. `npm run build` — shared、api、web 均完成 TypeScript/Vite/PWA 构建，退出码 `0`。
3. `npm run lint` — web、api、shared 的 `tsc --noEmit` 均通过，退出码 `0`。
4. `npm run test --workspaces` — web/shared 现有脚本分别报告 `no tests yet` 后退出 `0`；API **226/226** 通过并自然退出（`duration_ms ≈ 10455`）；workspace 总退出码 `0`。Web/shared 的 0 个测试不计作 UI 人工验收。
5. `npm --workspace apps/api run scan:secrets` — 输出 `✅ 未发现密钥泄露`，退出码 `0`。
6. 仓库根目录 `git diff --check` — 退出码 `0`（仅 CRLF 提示，无 diff 空白错误）。

## 最终工作区路径

`git status --short`（退出码 `0`）：

```
M .gitignore
M TASK.md
M docs/PROJECT_STATUS.md
M src/.env.example
M src/apps/api/src/modules/export/service.ts
M src/apps/api/src/modules/records/routes.ts
M src/apps/api/src/modules/reminders/service.ts
M src/apps/api/test/phase5-ai-generation.test.ts
M src/apps/api/test/phase5-ai-routes.test.ts
M src/apps/api/test/phase5-record-query.test.ts
M src/apps/api/test/phase5-reminders.test.ts
M src/apps/web/src/features/query/QueryPanel.tsx
M src/apps/web/src/features/records/RecordTimeline.tsx
M src/apps/web/src/features/reminders/ReminderPanel.css
M src/apps/web/src/features/reminders/ReminderPanel.tsx
M src/apps/web/src/features/settings/SettingsPage.css
M src/apps/web/src/features/settings/SettingsPage.tsx
M src/apps/web/src/lib/api.ts
M src/apps/web/vite.config.ts
M src/packages/shared/src/schemas/index.ts
M src/packages/shared/src/types/index.ts
?? AGENTS.md
?? docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md
?? docs/PHASE_4_INDEPENDENT_REVIEW.md
?? docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md
?? docs/PHASE_6_EXPORT_ACCEPTANCE_RECORD.md
?? nul
?? src/apps/api/test/gateway-message-validate.test.ts
?? src/apps/api/test/phase6-export.test.ts
```

保护路径（`.gitignore`、`docs/PROJECT_STATUS.md`、`src/apps/web/vite.config.ts`、`AGENTS.md`、Phase 2/3/4/5 验收文档、`nul`、`gateway-message-validate.test.ts`）仍为原样未暂存。全部改动 unstaged，**未提交**。

## 未执行项与残余风险

以下项目本轮明确未执行，不能标记为通过：

- 浏览器人工验收、设置页实际下载点击、时间线编辑/自定义范围/引用滚动的运行时交互。
- SQLite 一致性备份、音频清单/校验和、隔离恢复演练。
- 日志脱敏、轮转、requestId 观测、用户诊断入口。
- HTTPS、安全头、备份目录 ACL、公开面检查。
- 一到两周真实试用及试用问题清单。
- 真实文本模型、真实 Volcano ASR、iPhone Safari/PWA。
- 确认卡片 `reminderDrafts`（Phase 4 安全边界仍强制空数组）。

因此本记录证明的是：Phase 5 前端合同补洞的源码修复、墙钟钉死测试，以及 Mock/内存 SQLite 下的版本化导出 API。不替代备份恢复、试用和人工浏览器验收。
