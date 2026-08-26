# 备份与恢复

默认写入 `BACKUP_DIR`（示例：`./data/backups`），不要把该目录配成 Web 静态路径。

## 备份

```powershell
cd src
npm run backup --workspace apps/api
npm run backup --workspace apps/api -- --dry-run
npm run backup --workspace apps/api -- --target E:\isolated\backups
```

SQLite 使用 `VACUUM INTO`，同时复制 `AUDIO_STORAGE_DIR` 并写入 `manifest.json`（sha256、表计数）。失败会删除 `.partial` 目录，不会把空文件当成成功。

## 恢复

恢复只允许写入空的隔离目录，禁止指向当前在线数据库。

```powershell
cd src
npm run restore --workspace apps/api -- --source .\data\backups\backup-XXXXXXXXTXXXXXXZ --target E:\isolated\restore --dry-run
npm run restore --workspace apps/api -- --source .\data\backups\backup-XXXXXXXXTXXXXXXZ --target E:\isolated\restore
```

恢复后检查：`integrity_check`、实体计数、音频校验和。核对后再由人工切换应用数据目录。不要在原库上第一次跑恢复。

## 应用内

登录后可在设置页查看最近备份并触发备份。恢复没有 HTTP 接口。

## 查日志

日志是 JSON 行，可用错误码或 requestId 过滤：

```powershell
cd src
npm run query-logs --workspace apps/api -- --code BACKUP_FAILED
npm run query-logs --workspace apps/api -- --request-id req_xxx
```

设置页「最近问题」只显示错误码计数，不含正文。
