# Phase 6 数据保护增量验收记录

- 日期：2026-08-26
- 分支：`feat/phase6-data-protection`
- 基线：`850465c`
- 虚构数据、内存/临时目录 SQLite；无真实学生、无凭据、无外网。

## 本轮交付

- `VACUUM INTO` 一致性备份 + 音频 sha256 清单
- 隔离目录恢复；拒绝写入在线库路径；`--dry-run` 不写文件
- 失败删除 `.partial`，空 db 不算成功
- GET/POST `/api/backup` 需登录；响应不返回文件系统路径
- 日志 redact + 按大小轮转；安全头与 request id
- 设置页备份状态与立即备份
- 运维说明与试用模板

## 验证

在 `E:\MyProjects\BZR\src` 逐条执行，均自然结束、退出码 `0`：

1. `npm --workspace apps/api test` — **234/234**，`duration_ms ≈ 10494`
2. `npm run build` — 0
3. `npm run lint` — 0
4. `npm run test --workspaces` — **234/234**，`duration_ms ≈ 10437`；web/shared `no tests yet`
5. `npm --workspace apps/api run scan:secrets` — `✅ 未发现密钥泄露`

未使用 `--test-force-exit`。

## 未执行、不能标通过

- 一到两周真实试用
- 人工浏览器点设置页备份/导出
- 在生产原库上恢复（规范禁止）
- HTTPS 证书与真实公网部署
- 真实 ASR / 文本模型 / iPhone PWA
