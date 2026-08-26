# TASK: Phase 6 数据保护（备份、恢复、日志、试用准备）

## 目标

在 `feat/phase6-data-protection` 上交付 Phase 6 可由代码证明的部分：一致性备份、隔离恢复、脱敏可轮转日志、设置页备份状态、运维与试用文档。一到两周真实试用不能由本任务执行，必须明确列为未完成。

已有版本化 JSON 导出（`bc49ccb`）保留，不重写。

## 允许路径

- `TASK.md`
- `src/.env.example`
- `.gitignore`
- `src/apps/api/src/config/index.ts`（仅非敏感 BACKUP_DIR/LOG_DIR/APP_VERSION/BACKUP_MAX_AGE_HOURS）
- `src/apps/api/src/db/index.ts`（导出数据库路径，不改表结构）
- `src/apps/api/src/modules/backup/**`
- `src/apps/api/src/shared/log.ts`
- `src/apps/api/src/shared/security-headers.ts`
- `src/apps/api/src/shared/errors.ts`
- `src/apps/api/src/shared/diagnostics.ts`
- `src/apps/api/src/modules/diagnostics/**`
- `src/apps/api/src/scripts/backup.ts`
- `src/apps/api/src/scripts/restore.ts`
- `src/apps/api/src/scripts/query-logs.ts`
- `src/apps/api/src/server.ts`
- `src/apps/api/src/modules/auth/middleware.ts`（401 后必须 return）
- `src/apps/api/package.json`（backup/restore/query-logs script，不新增依赖）
- `src/apps/api/test/phase6-backup.test.ts`
- `src/apps/api/test/phase6-logging.test.ts`
- `src/apps/api/test/phase6-diagnostics.test.ts`
- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `src/apps/web/src/lib/api.ts`
- `src/apps/web/src/features/settings/SettingsPage.tsx`
- `src/apps/web/src/features/settings/SettingsPage.css`
- `docs/operations/**`
- `docs/trial/**`
- `docs/PROJECT_STATUS.md`
- `docs/PHASE_6_DATA_PROTECTION_RECORD.md`

## 禁止

- 新增 npm 依赖、改 `.env`、改表结构、改现有业务路由合同
- 覆盖原库恢复、把备份目录配成 Web 静态路径
- 日志写密码/Cookie/完整转写/音频/密钥
- 真实试用数据采集、真实学生数据
- 不提交 `nul`、不把本机 Tailscale hostname 写入仓库

## 必须行为

- SQLite 用 `VACUUM INTO`，禁止复制正在写入的裸 db/wal
- 备份失败不得留下可被当成成功的空目录/空 db
- 恢复只写入调用方指定的隔离目录；拒绝目标等于当前 DATABASE_URL
- `--dry-run` 不写目标文件
- 音频清单带 sha256；恢复后校验
- 日志 redact + 按大小轮转
- 安全头：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`X-Request-Id`
- 结构化日志含 `code`、`requestId`、`stage`、`durationMs`；可用 query-logs 按 code/requestId 过滤
- 未捕获异常不把堆栈或敏感字段返回给客户端

## 验证

在 `src/`：

```
npm --workspace apps/api test
npm run build
npm run lint
npm run test --workspaces
npm --workspace apps/api run scan:secrets
```

根目录：`git diff --check`
