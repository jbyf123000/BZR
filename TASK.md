# TASK: Phase 5 UI 合同补洞 + Phase 6 版本化导出

## 角色与任务边界

你现在是实现者。本轮补 Phase 5 已证明的前端合同漏洞，并交付 Phase 6 的第一段可审计能力：版本化全量 JSON 导出（含鉴权、引用一致性和设置页下载）。不要提交、暂存，不要扩大到备份/恢复/试用/真实模型/真实 ASR。

Phase 5 自动化验收收口（`docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md`）保持原状，只允许追加本轮实际命令结果时另写 Phase 6 记录；不要改写 Phase 3/4/5 既有验收结论。

## 精确目标

1. 时间线编辑只向 `PATCH /api/records/:id` 发送白名单字段，编辑成功不再被“未知字段”拒绝。
2. 自定义日期未填完时不自动报错清空时间线；点“应用筛选”才校验。
3. 切换学生或时间范围时清空近况/谈话卡/家校草稿，避免陈旧引用。
4. 引用详情可展示 raw/normalized；提醒创建区明确是否关联当前选中记录。
5. 全量导出带 `schemaVersion` / `generatedAt` / `appVersion`，覆盖 classes、students、records、record_students、reminders、voice_sessions；默认不内嵌音频、不含 `ai_logs`。
6. 未登录不能导出；学生导出对未知 id 返回 404；导出只读、零写入。
7. 设置页可下载全量 JSON。

## 已核对的基线

- `HEAD`：`51623e5`
- Phase 5 功能：`85dad1d`
- 工作区已有未提交 Phase 5 收口 diff，必须保留，不得回退。
- Phase 5 后端 TASK 剩余 evidence 已由现有 `phase5-*.test.ts` 证明，不要重写那些用例。

## 工作区保护（不得改、不得暂存、不得删除）

- `.gitignore`
- `docs/PROJECT_STATUS.md`
- `src/apps/web/vite.config.ts`
- `AGENTS.md`
- `docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md`
- `docs/PHASE_4_INDEPENDENT_REVIEW.md`
- `docs/PHASE_5_AUTOMATED_ACCEPTANCE_RECORD.md`
- `nul`
- `src/apps/api/test/gateway-message-validate.test.ts`

用户已有 Phase 5 收口 diff 只允许追加、禁止回退：

- `src/apps/api/src/modules/records/routes.ts`
- `src/apps/api/test/phase5-record-query.test.ts`
- `src/apps/api/test/phase5-ai-generation.test.ts`
- `src/apps/api/src/modules/reminders/service.ts`
- `src/apps/api/test/phase5-reminders.test.ts`
- `src/apps/api/test/phase5-ai-routes.test.ts`

## 允许修改的路径

### Phase 5 UI

- `src/apps/web/src/features/records/RecordTimeline.tsx`
- `src/apps/web/src/features/query/QueryPanel.tsx`
- `src/apps/web/src/features/reminders/ReminderPanel.tsx`
- `src/apps/web/src/features/reminders/ReminderPanel.css`

### Phase 5 测试仅追加

- `src/apps/api/test/phase5-ai-routes.test.ts`（谈话卡 `reviewPrompt` 断言）
- `src/apps/api/test/phase5-record-query.test.ts`（timeline 365 天 production inject）

### Phase 6 导出

- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `src/apps/api/src/modules/export/service.ts`
- `src/apps/api/src/modules/export/routes.ts`（仅当现有 handler 不够）
- `src/apps/api/test/phase6-export.test.ts`（新增）
- `src/apps/web/src/lib/api.ts`
- `src/apps/web/src/features/settings/SettingsPage.tsx`
- `src/apps/web/src/features/settings/SettingsPage.css`
- `src/.env.example`（仅非敏感 `APP_VERSION`）
- `docs/PHASE_6_EXPORT_ACCEPTANCE_RECORD.md`（新增，只记本轮命令结果）
- `TASK.md`

## 明确排除

- 备份、恢复、校验和、隔离演练、日志脱敏/轮转、HTTPS/安全头、试用清单
- 真实文本模型、Volcano ASR、iPhone/PWA 真机
- 确认卡片 `reminderDrafts`（Phase 4 安全边界保持空数组）
- 数据库表结构、鉴权实现、npm 依赖、`.env`、public API 路由路径变更
- 自动发送、诊断、把生成结果写回 records

## 验证命令

在 `src/` 逐条：

```powershell
npm --workspace apps/api test
npm run build
npm run lint
npm run test --workspaces
npm --workspace apps/api run scan:secrets
```

根目录：

```powershell
git diff --check
git status --short
git diff --name-only
```

## 回滚

只回退本任务允许路径。不得回退用户其他未提交工作或既有 Phase 3/4/5 验收文档。
